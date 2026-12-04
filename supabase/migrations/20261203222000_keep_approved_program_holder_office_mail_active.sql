-- A holder can sign a pending MOU and receive Office Mail after approval.
-- Keep both provisioning paths consistent; do not backfill or activate old aliases.

create or replace function public.communication_email_program_holder_eligible(
  p_status text, p_approved_at timestamptz, p_suspended_at timestamptz,
  p_terminated_at timestamptz, p_mou_terminated boolean
) returns boolean language sql immutable set search_path = '' as $$
  select lower(coalesce(p_status, '')) in ('active', 'approved')
      or (lower(coalesce(p_status, '')) = 'approved_pending_mou'
          and p_approved_at is not null
          and p_suspended_at is null
          and p_terminated_at is null
          and p_mou_terminated is not true);
$$;

revoke execute on function public.communication_email_program_holder_eligible(text,timestamptz,timestamptz,timestamptz,boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.communication_email_provision_program_holder(p_program_holder_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  holder record;
  member record;
  resolved_mailbox_id uuid;
begin
  select * into holder from public.program_holders where id = p_program_holder_id;
  if not found then return; end if;
  if not public.communication_email_program_holder_eligible(holder.status, holder.approved_at,
            holder.suspended_at, holder.terminated_at, holder.mou_terminated) then
    update public.communication_email_mailboxes
    set active = false, updated_at = now()
    where mailbox_kind = 'program_holder' and program_holder_id = p_program_holder_id;
    delete from public.communication_email_mailbox_members member_row
    using public.communication_email_mailboxes mailbox
    where member_row.mailbox_id = mailbox.id
      and mailbox.mailbox_kind = 'program_holder'
      and mailbox.program_holder_id = p_program_holder_id;
    return;
  end if;

  resolved_mailbox_id := public.communication_email_ensure_mailbox(
    p_kind => 'program_holder',
    p_display_name => coalesce(
      nullif(holder.organization_name, ''), nullif(holder.name, ''),
      nullif(holder.contact_name, ''), 'Program Office'
    ),
    p_program_holder_id => holder.id,
    p_access_level => 'manager'
  );

  delete from public.communication_email_mailbox_members member_row
  where member_row.mailbox_id = resolved_mailbox_id
    and not exists (
      select 1 from public.profiles profile
      where profile.id = member_row.user_id
        and (profile.id = holder.user_id or profile.program_holder_id = holder.id)
        and coalesce(profile.is_active, true)
        and profile.suspended is not true
        and lower(coalesce(profile.status, 'active')) not in ('inactive', 'archived', 'suspended', 'deleted')
        and not public.communication_email_is_test_identity(
          profile.email,
          coalesce(profile.full_name, concat_ws(' ', profile.first_name, profile.last_name))
        )
    );

  for member in
    select id from public.profiles
    where (id = holder.user_id or program_holder_id = holder.id)
      and coalesce(is_active, true)
      and suspended is not true
      and lower(coalesce(status, 'active')) not in ('inactive', 'archived', 'suspended', 'deleted')
      and not public.communication_email_is_test_identity(
        email, coalesce(full_name, concat_ws(' ', first_name, last_name))
      )
  loop
    insert into public.communication_email_mailbox_members (mailbox_id, user_id, access_level)
    values (resolved_mailbox_id, member.id, 'manager')
    on conflict (mailbox_id, user_id) do update set access_level = excluded.access_level;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.communication_email_provision_user(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  profile_row public.profiles%rowtype;
  assigned_roles text[] := array[]::text[];
  holder record;
  partner record;
  department record;
  display_name text;
  lifecycle_eligible boolean := false;
  staff_eligible boolean := false;
  shared_access boolean := false;
begin
  select * into profile_row from public.profiles where id = p_user_id;
  if not found then
    delete from public.communication_email_mailbox_members member
    using public.communication_email_mailboxes mailbox
    where member.mailbox_id = mailbox.id and member.user_id = p_user_id
      and mailbox.mailbox_kind in ('individual', 'department', 'program_holder', 'host_shop');
    update public.communication_email_mailboxes
    set active = false, updated_at = now()
    where mailbox_kind = 'individual' and owner_user_id = p_user_id;
    return;
  end if;

  if nullif(trim(coalesce(profile_row.role, '')), '') is not null then
    assigned_roles := array_append(assigned_roles, lower(trim(replace(profile_row.role, '-', '_'))));
  end if;
  select assigned_roles || coalesce(array_agg(distinct lower(trim(replace(coalesce(role_row.name, assignment.role, ''), '-', '_')))), array[]::text[])
  into assigned_roles
  from public.user_roles assignment
  left join public.roles role_row on role_row.id::text = assignment.role_id::text
  where assignment.user_id = p_user_id
    and (assignment.expires_at is null or assignment.expires_at > now());

  lifecycle_eligible := coalesce(profile_row.is_active, true)
    and lower(coalesce(profile_row.status, 'active')) not in ('inactive', 'archived', 'suspended', 'deleted')
    and not public.communication_email_is_test_identity(
      profile_row.email,
      coalesce(nullif(profile_row.full_name, ''), concat_ws(' ', profile_row.first_name, profile_row.last_name))
    );
  select exists (
    select 1 from unnest(assigned_roles) assigned_role
    where public.communication_email_is_eligible_role(assigned_role)
  ) into staff_eligible;

  delete from public.communication_email_mailbox_members member
  using public.communication_email_mailboxes mailbox
  where member.mailbox_id = mailbox.id and member.user_id = p_user_id
    and mailbox.mailbox_kind = 'program_holder'
    and (
      not lifecycle_eligible
      or profile_row.suspended is true
      or not exists (
        select 1 from public.program_holders program_holder
        where program_holder.id = mailbox.program_holder_id
          and public.communication_email_program_holder_eligible(program_holder.status, program_holder.approved_at,
            program_holder.suspended_at, program_holder.terminated_at, program_holder.mou_terminated)
          and (program_holder.user_id = p_user_id or profile_row.program_holder_id = program_holder.id)
      )
    );

  delete from public.communication_email_mailbox_members member
  using public.communication_email_mailboxes mailbox
  where member.mailbox_id = mailbox.id and member.user_id = p_user_id
    and mailbox.mailbox_kind = 'host_shop'
    and (
      not lifecycle_eligible
      or not exists (
        select 1 from public.partners partner_row
        where partner_row.id = mailbox.partner_id
          and coalesce(partner_row.is_active, true)
          and lower(coalesce(partner_row.status, '')) = 'active'
          and lower(coalesce(partner_row.approval_status, '')) = 'approved'
          and (
            exists (select 1 from public.partner_users pu where pu.partner_id = partner_row.id and pu.user_id = p_user_id and coalesce(pu.status, 'active') = 'active')
            or exists (
              select 1 from public.shop_staff staff
              join public.shops shop on shop.id = staff.shop_id
              where staff.user_id = p_user_id and staff.active and shop.active and shop.partner_id = partner_row.id
            )
            or exists (select 1 from public.shops shop where shop.partner_id = partner_row.id and shop.owner_id = p_user_id and shop.active)
          )
      )
    );

  if lifecycle_eligible and staff_eligible then
    display_name := coalesce(
      nullif(trim(profile_row.full_name), ''),
      nullif(trim(concat_ws(' ', profile_row.first_name, profile_row.last_name)), ''),
      split_part(coalesce(profile_row.email, 'team.member'), '@', 1),
      'Elevate Team Member'
    );
    perform public.communication_email_ensure_mailbox(
      p_kind => 'individual', p_display_name => display_name,
      p_owner_user_id => p_user_id, p_member_user_id => p_user_id,
      p_tenant_id => profile_row.tenant_id, p_access_level => 'owner'
    );
  else
    delete from public.communication_email_mailbox_members member
    using public.communication_email_mailboxes mailbox
    where member.mailbox_id = mailbox.id and member.user_id = p_user_id
      and mailbox.mailbox_kind = 'individual';
    update public.communication_email_mailboxes
    set active = false, updated_at = now()
    where mailbox_kind = 'individual' and owner_user_id = p_user_id;
  end if;

  if lifecycle_eligible then
    for holder in
      select distinct program_holder.id,
        coalesce(nullif(program_holder.organization_name, ''), nullif(program_holder.name, ''), nullif(program_holder.contact_name, ''), 'Program Office') as display_name
      from public.program_holders program_holder
      where profile_row.suspended is not true
        and public.communication_email_program_holder_eligible(program_holder.status, program_holder.approved_at,
            program_holder.suspended_at, program_holder.terminated_at, program_holder.mou_terminated)
        and (program_holder.user_id = p_user_id or program_holder.id = profile_row.program_holder_id)
    loop
      perform public.communication_email_ensure_mailbox(
        p_kind => 'program_holder', p_display_name => holder.display_name,
        p_program_holder_id => holder.id, p_member_user_id => p_user_id,
        p_tenant_id => profile_row.tenant_id, p_access_level => 'manager'
      );
    end loop;

    for partner in
      select distinct partner_row.id, coalesce(nullif(partner_row.name, ''), 'Host Shop') as display_name
      from public.partners partner_row
      where coalesce(partner_row.is_active, true)
        and lower(coalesce(partner_row.status, '')) = 'active'
        and lower(coalesce(partner_row.approval_status, '')) = 'approved'
        and (
          exists (select 1 from public.partner_users pu where pu.partner_id = partner_row.id and pu.user_id = p_user_id and coalesce(pu.status, 'active') = 'active')
          or exists (
            select 1 from public.shop_staff staff
            join public.shops shop on shop.id = staff.shop_id
            where staff.user_id = p_user_id and staff.active and shop.active and shop.partner_id = partner_row.id
          )
          or exists (select 1 from public.shops shop where shop.partner_id = partner_row.id and shop.owner_id = p_user_id and shop.active)
        )
    loop
      perform public.communication_email_ensure_mailbox(
        p_kind => 'host_shop', p_display_name => partner.display_name,
        p_partner_id => partner.id, p_member_user_id => p_user_id,
        p_tenant_id => profile_row.tenant_id, p_access_level => 'manager'
      );
    end loop;
  end if;

  select lifecycle_eligible and exists (
    select 1 from unnest(assigned_roles) assigned_role
    where assigned_role = any(array[
      'super_admin', 'admin', 'org_admin', 'staff', 'employee',
      'support', 'case_manager', 'counselor', 'advisor'
    ]::text[])
  ) into shared_access;
  if shared_access then
    for department in
      select id from public.communication_email_mailboxes
      where mailbox_kind = 'department' and active
    loop
      insert into public.communication_email_mailbox_members (mailbox_id, user_id, access_level)
      values (department.id, p_user_id, 'manager')
      on conflict (mailbox_id, user_id) do update set access_level = excluded.access_level;
    end loop;
  else
    delete from public.communication_email_mailbox_members member
    using public.communication_email_mailboxes mailbox
    where member.mailbox_id = mailbox.id and member.user_id = p_user_id
      and mailbox.mailbox_kind = 'department';
  end if;
end;
$function$;

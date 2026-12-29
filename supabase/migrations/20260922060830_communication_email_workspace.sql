-- 20260922060830_communication_email_workspace: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Branded Elevate email workspace for staff, program holders, host shops,
-- and shared departments. Students deliberately receive no mailbox.

create table if not exists public.communication_email_mailboxes (
  id uuid primary key default gen_random_uuid(),
  address text not null,
  display_name text not null,
  mailbox_kind text not null check (mailbox_kind in ('individual', 'program_holder', 'host_shop', 'department')),
  tenant_id uuid null references public.tenants(id) on delete set null,
  owner_user_id uuid null references auth.users(id) on delete cascade,
  program_holder_id uuid null references public.program_holders(id) on delete cascade,
  partner_id uuid null references public.partners(id) on delete cascade,
  active boolean not null default true,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint communication_email_mailboxes_lowercase_address check (address = lower(address)),
  constraint communication_email_mailboxes_owner_shape check (
    (mailbox_kind = 'individual' and owner_user_id is not null and program_holder_id is null and partner_id is null)
    or (mailbox_kind = 'program_holder' and owner_user_id is null and program_holder_id is not null and partner_id is null)
    or (mailbox_kind = 'host_shop' and owner_user_id is null and program_holder_id is null and partner_id is not null)
    or (mailbox_kind = 'department' and owner_user_id is null and program_holder_id is null and partner_id is null)
  )
);

create unique index if not exists communication_email_mailboxes_address_key
  on public.communication_email_mailboxes (lower(address));
create unique index if not exists communication_email_mailboxes_individual_owner_key
  on public.communication_email_mailboxes (owner_user_id)
  where mailbox_kind = 'individual';
create unique index if not exists communication_email_mailboxes_program_holder_key
  on public.communication_email_mailboxes (program_holder_id)
  where mailbox_kind = 'program_holder';
create unique index if not exists communication_email_mailboxes_partner_key
  on public.communication_email_mailboxes (partner_id)
  where mailbox_kind = 'host_shop';

create table if not exists public.communication_email_mailbox_members (
  mailbox_id uuid not null references public.communication_email_mailboxes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  access_level text not null default 'member' check (access_level in ('owner', 'manager', 'member')),
  created_at timestamptz not null default now(),
  primary key (mailbox_id, user_id)
);

create table if not exists public.communication_email_threads (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null references public.communication_email_mailboxes(id) on delete cascade,
  subject text not null default '(no subject)',
  normalized_subject text not null default '(no subject)',
  last_message_at timestamptz not null default now(),
  message_count integer not null default 0 check (message_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.communication_email_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.communication_email_threads(id) on delete cascade,
  mailbox_id uuid not null references public.communication_email_mailboxes(id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'received', 'failed')),
  provider_message_id text null,
  inbound_event_id text null,
  sender_email text not null,
  sender_name text null,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  bcc_addresses text[] not null default '{}',
  reply_to text null,
  subject text not null default '(no subject)',
  text_body text not null default '',
  html_body text null,
  sent_by_user_id uuid null references auth.users(id) on delete set null,
  error_message text null,
  sent_at timestamptz null,
  received_at timestamptz null,
  created_at timestamptz not null default now()
);

create unique index if not exists communication_email_messages_inbound_event_key
  on public.communication_email_messages (inbound_event_id)
  where inbound_event_id is not null;
create index if not exists communication_email_messages_thread_idx
  on public.communication_email_messages (thread_id, created_at);
create index if not exists communication_email_messages_mailbox_idx
  on public.communication_email_messages (mailbox_id, created_at desc);
create index if not exists communication_email_threads_mailbox_idx
  on public.communication_email_threads (mailbox_id, last_message_at desc);

create table if not exists public.communication_email_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.communication_email_messages(id) on delete cascade,
  mailbox_id uuid not null references public.communication_email_mailboxes(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes >= 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now()
);

create table if not exists public.communication_email_thread_reads (
  thread_id uuid not null references public.communication_email_threads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'communication-email-attachments',
  'communication-email-attachments',
  false,
  10485760,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg',
    'image/png',
    'image/webp',
    'text/csv',
    'text/plain'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

insert into public.communication_email_mailboxes (address, display_name, mailbox_kind)
values
  ('info@elevateforhumanity.org', 'Elevate Information', 'department'),
  ('support@elevateforhumanity.org', 'Elevate Support', 'department'),
  ('admissions@elevateforhumanity.org', 'Elevate Admissions', 'department'),
  ('enrollment@elevateforhumanity.org', 'Elevate Enrollment', 'department'),
  ('contact@elevateforhumanity.org', 'Elevate Contact', 'department')
on conflict do nothing;

insert into public.communication_email_mailbox_members (mailbox_id, user_id, access_level)
select mailbox.id, profile.id, 'manager'
from public.communication_email_mailboxes mailbox
cross join public.profiles profile
where mailbox.mailbox_kind = 'department'
  and lower(coalesce(profile.role, '')) in (
    'admin', 'super_admin', 'org_admin', 'staff', 'employee', 'support', 'case_manager'
  )
on conflict (mailbox_id, user_id) do update set access_level = excluded.access_level;

-- Mailbox provisioning is intentionally database-driven. Existing eligible
-- accounts are backfilled below, and the triggers keep every future account in
-- sync even when it is created outside one particular application route.
create or replace function public.communication_email_is_eligible_role(role_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(trim(coalesce(role_name, ''))) = any(array[
    'super_admin', 'admin', 'org_admin', 'staff', 'instructor',
    'case_manager', 'advisor', 'employee', 'support', 'program_holder',
    'provider', 'provider_admin', 'host_shop', 'host_shop_admin'
  ]::text[])
$$;

create or replace function public.communication_email_slug(display_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(
      trim(both '.' from substring(
        regexp_replace(
          regexp_replace(
            replace(replace(lower(coalesce(display_name, '')), '''', ''), '’', ''),
            '&', ' and ', 'g'
          ),
          '[^a-z0-9]+', '.', 'g'
        )
        from 1 for 54
      )),
      ''
    ),
    'mailbox'
  )
$$;

create or replace function public.communication_email_ensure_mailbox(
  p_kind text,
  p_display_name text,
  p_owner_user_id uuid default null,
  p_program_holder_id uuid default null,
  p_partner_id uuid default null,
  p_member_user_id uuid default null,
  p_tenant_id uuid default null,
  p_access_level text default 'owner'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  resolved_mailbox_id uuid;
  base_local text := public.communication_email_slug(p_display_name);
  candidate_address text;
  suffix integer := 1;
begin
  select mailbox.id into resolved_mailbox_id
  from public.communication_email_mailboxes mailbox
  where (p_kind = 'individual' and mailbox.mailbox_kind = p_kind and mailbox.owner_user_id = p_owner_user_id)
     or (p_kind = 'program_holder' and mailbox.mailbox_kind = p_kind and mailbox.program_holder_id = p_program_holder_id)
     or (p_kind = 'host_shop' and mailbox.mailbox_kind = p_kind and mailbox.partner_id = p_partner_id)
  limit 1;

  while resolved_mailbox_id is null and suffix <= 500 loop
    candidate_address := base_local || case when suffix = 1 then '' else '-' || suffix::text end || '@elevateforhumanity.org';
    insert into public.communication_email_mailboxes (
      address, display_name, mailbox_kind, tenant_id, owner_user_id,
      program_holder_id, partner_id, created_by
    )
    values (
      candidate_address,
      left(regexp_replace(coalesce(nullif(trim(p_display_name), ''), 'Elevate Mailbox'), '[<>\r\n"]', '', 'g'), 120),
      p_kind,
      p_tenant_id,
      p_owner_user_id,
      p_program_holder_id,
      p_partner_id,
      p_member_user_id
    )
    on conflict do nothing
    returning id into resolved_mailbox_id;

    if resolved_mailbox_id is null then
      select mailbox.id into resolved_mailbox_id
      from public.communication_email_mailboxes mailbox
      where (p_kind = 'individual' and mailbox.mailbox_kind = p_kind and mailbox.owner_user_id = p_owner_user_id)
         or (p_kind = 'program_holder' and mailbox.mailbox_kind = p_kind and mailbox.program_holder_id = p_program_holder_id)
         or (p_kind = 'host_shop' and mailbox.mailbox_kind = p_kind and mailbox.partner_id = p_partner_id)
      limit 1;
    end if;
    suffix := suffix + 1;
  end loop;

  if resolved_mailbox_id is null then
    raise exception 'Unable to allocate a unique Elevate email address';
  end if;

  update public.communication_email_mailboxes
  set display_name = left(regexp_replace(coalesce(nullif(trim(p_display_name), ''), 'Elevate Mailbox'), '[<>\r\n"]', '', 'g'), 120),
      tenant_id = coalesce(p_tenant_id, tenant_id),
      active = true,
      updated_at = now()
  where id = resolved_mailbox_id;

  if p_member_user_id is not null then
    insert into public.communication_email_mailbox_members (mailbox_id, user_id, access_level)
    values (resolved_mailbox_id, p_member_user_id, p_access_level)
    on conflict (mailbox_id, user_id)
    do update set access_level = excluded.access_level;
  end if;

  return resolved_mailbox_id;
end;
$$;

create or replace function public.communication_email_provision_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_row public.profiles%rowtype;
  assigned_roles text[] := array[]::text[];
  holder record;
  partner record;
  department record;
  display_name text;
  eligible boolean;
  shared_access boolean;
begin
  select * into profile_row from public.profiles where id = p_user_id;
  if not found then return; end if;

  if nullif(trim(coalesce(profile_row.role, '')), '') is not null then
    assigned_roles := array_append(assigned_roles, lower(trim(profile_row.role)));
  end if;

  select assigned_roles || coalesce(array_agg(distinct lower(role_row.name)), array[]::text[])
  into assigned_roles
  from public.user_roles assignment
  join public.roles role_row on role_row.id::text = assignment.role_id::text
  where assignment.user_id = p_user_id;

  if exists (select 1 from public.program_holders where user_id = p_user_id)
     or profile_row.program_holder_id is not null then
    assigned_roles := array_append(assigned_roles, 'program_holder');
  end if;
  if exists (
    select 1 from public.partner_users
    where user_id = p_user_id and coalesce(status, 'active') = 'active'
  ) or exists (
    select 1 from public.shop_staff where user_id = p_user_id and active = true
  ) then
    assigned_roles := array_append(assigned_roles, 'host_shop');
  end if;

  select exists (
    select 1 from unnest(assigned_roles) assigned_role
    where public.communication_email_is_eligible_role(assigned_role)
  ) into eligible;

  -- Remove access that no longer has a live program-holder or Host Shop link.
  delete from public.communication_email_mailbox_members member
  using public.communication_email_mailboxes mailbox
  where member.mailbox_id = mailbox.id
    and member.user_id = p_user_id
    and mailbox.mailbox_kind = 'program_holder'
    and not exists (
      select 1 from public.program_holders program_holder
      where program_holder.id = mailbox.program_holder_id
        and (program_holder.user_id = p_user_id or profile_row.program_holder_id = program_holder.id)
    );

  delete from public.communication_email_mailbox_members member
  using public.communication_email_mailboxes mailbox
  where member.mailbox_id = mailbox.id
    and member.user_id = p_user_id
    and mailbox.mailbox_kind = 'host_shop'
    and not exists (
      select 1 from public.partner_users partner_user
      where partner_user.user_id = p_user_id
        and partner_user.partner_id = mailbox.partner_id
        and coalesce(partner_user.status, 'active') = 'active'
    )
    and not exists (
      select 1
      from public.shop_staff staff
      join public.shops shop on shop.id = staff.shop_id
      where staff.user_id = p_user_id
        and staff.active = true
        and shop.active = true
        and shop.partner_id = mailbox.partner_id
    );

  if not eligible then
    delete from public.communication_email_mailbox_members member
    using public.communication_email_mailboxes mailbox
    where member.mailbox_id = mailbox.id
      and member.user_id = p_user_id
      and mailbox.mailbox_kind in ('individual', 'department');
    update public.communication_email_mailboxes
    set active = false, updated_at = now()
    where mailbox_kind = 'individual' and owner_user_id = p_user_id;
    return;
  end if;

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

  for holder in
    select distinct program_holder.id,
      coalesce(nullif(program_holder.organization_name, ''), nullif(program_holder.name, ''),
        nullif(program_holder.contact_name, ''), 'Program Office') as display_name
    from public.program_holders program_holder
    where program_holder.user_id = p_user_id
       or program_holder.id = profile_row.program_holder_id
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
    where exists (
      select 1 from public.partner_users partner_user
      where partner_user.partner_id = partner_row.id
        and partner_user.user_id = p_user_id
        and coalesce(partner_user.status, 'active') = 'active'
    ) or exists (
      select 1 from public.shop_staff staff
      join public.shops shop on shop.id = staff.shop_id
      where staff.user_id = p_user_id and staff.active = true and shop.active = true
        and shop.partner_id = partner_row.id
    )
  loop
    perform public.communication_email_ensure_mailbox(
      p_kind => 'host_shop', p_display_name => partner.display_name,
      p_partner_id => partner.id, p_member_user_id => p_user_id,
      p_tenant_id => profile_row.tenant_id, p_access_level => 'manager'
    );
  end loop;

  select exists (
    select 1 from unnest(assigned_roles) assigned_role
    where assigned_role = any(array[
      'super_admin', 'admin', 'org_admin', 'staff', 'employee', 'support', 'case_manager'
    ]::text[])
  ) into shared_access;

  if shared_access then
    for department in
      select id from public.communication_email_mailboxes
      where mailbox_kind = 'department' and active = true
    loop
      insert into public.communication_email_mailbox_members (mailbox_id, user_id, access_level)
      values (department.id, p_user_id, 'manager')
      on conflict (mailbox_id, user_id) do update set access_level = excluded.access_level;
    end loop;
  else
    delete from public.communication_email_mailbox_members member
    using public.communication_email_mailboxes mailbox
    where member.mailbox_id = mailbox.id
      and member.user_id = p_user_id
      and mailbox.mailbox_kind = 'department';
  end if;
end;
$$;

create or replace function public.communication_email_provision_all()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_row record;
  holder record;
  partner record;
begin
  for profile_row in select id from public.profiles loop
    perform public.communication_email_provision_user(profile_row.id);
  end loop;

  -- Create organization mailboxes even if their owner has not signed in yet.
  for holder in
    select id, user_id,
      coalesce(nullif(organization_name, ''), nullif(name, ''), nullif(contact_name, ''), 'Program Office') as display_name
    from public.program_holders
  loop
    perform public.communication_email_ensure_mailbox(
      p_kind => 'program_holder', p_display_name => holder.display_name,
      p_program_holder_id => holder.id, p_member_user_id => holder.user_id,
      p_access_level => 'manager'
    );
  end loop;

  for partner in
    select distinct partner_row.id, partner_row.name,
      coalesce(
        (select shop.owner_id from public.shops shop
         where shop.partner_id = partner_row.id and shop.active = true
         order by shop.created_at limit 1),
        (select partner_user.user_id from public.partner_users partner_user
         where partner_user.partner_id = partner_row.id
           and coalesce(partner_user.status, 'active') = 'active'
         order by partner_user.created_at limit 1)
      ) as owner_id
    from public.partners partner_row
    where exists (
      select 1 from public.shops shop
      where shop.partner_id = partner_row.id and shop.active = true
    ) or exists (
      select 1 from public.partner_users partner_user
      where partner_user.partner_id = partner_row.id
        and coalesce(partner_user.status, 'active') = 'active'
    )
  loop
    perform public.communication_email_ensure_mailbox(
      p_kind => 'host_shop', p_display_name => coalesce(nullif(partner.name, ''), 'Host Shop'),
      p_partner_id => partner.id, p_member_user_id => partner.owner_id,
      p_access_level => 'manager'
    );
  end loop;

  return jsonb_build_object(
    'mailboxes', (select count(*) from public.communication_email_mailboxes),
    'memberships', (select count(*) from public.communication_email_mailbox_members)
  );
end;
$$;

create or replace function public.communication_email_sync_user_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_user_id uuid;
begin
  if tg_table_name = 'profiles' then
    affected_user_id := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    affected_user_id := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  end if;
  perform public.communication_email_provision_user(affected_user_id);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.communication_email_sync_program_holder_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  holder_name text;
begin
  if tg_op = 'DELETE' then
    if old.user_id is not null then perform public.communication_email_provision_user(old.user_id); end if;
    return old;
  end if;
  holder_name := coalesce(nullif(new.organization_name, ''), nullif(new.name, ''), nullif(new.contact_name, ''), 'Program Office');
  perform public.communication_email_ensure_mailbox(
    p_kind => 'program_holder', p_display_name => holder_name,
    p_program_holder_id => new.id, p_member_user_id => new.user_id,
    p_access_level => 'manager'
  );
  if new.user_id is not null then perform public.communication_email_provision_user(new.user_id); end if;
  if tg_op = 'UPDATE' and old.user_id is not null and old.user_id is distinct from new.user_id then
    perform public.communication_email_provision_user(old.user_id);
  end if;
  return new;
end;
$$;

create or replace function public.communication_email_sync_partner_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  related_user record;
begin
  if tg_op <> 'DELETE' then
    if exists (select 1 from public.shops where partner_id = new.id and active = true)
       or exists (select 1 from public.partner_users where partner_id = new.id and coalesce(status, 'active') = 'active') then
      perform public.communication_email_ensure_mailbox(
        p_kind => 'host_shop', p_display_name => coalesce(nullif(new.name, ''), 'Host Shop'),
        p_partner_id => new.id, p_access_level => 'manager'
      );
    end if;
    for related_user in
      select user_id from public.partner_users
      where partner_id = new.id and coalesce(status, 'active') = 'active'
    loop
      perform public.communication_email_provision_user(related_user.user_id);
    end loop;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.communication_email_sync_shop_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  partner_name text;
begin
  if tg_op <> 'DELETE' and new.partner_id is not null and new.active = true then
    select name into partner_name from public.partners where id = new.partner_id;
    perform public.communication_email_ensure_mailbox(
      p_kind => 'host_shop', p_display_name => coalesce(nullif(partner_name, ''), nullif(new.name, ''), 'Host Shop'),
      p_partner_id => new.partner_id, p_member_user_id => new.owner_id,
      p_tenant_id => new.tenant_id, p_access_level => 'manager'
    );
    if new.owner_id is not null then perform public.communication_email_provision_user(new.owner_id); end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.owner_id is not null then
    perform public.communication_email_provision_user(old.owner_id);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists communication_email_profiles_sync on public.profiles;
create trigger communication_email_profiles_sync
after insert or update of role, full_name, first_name, last_name, email, tenant_id, program_holder_id
on public.profiles for each row execute function public.communication_email_sync_user_trigger();

drop trigger if exists communication_email_user_roles_sync on public.user_roles;
create trigger communication_email_user_roles_sync
after insert or update or delete on public.user_roles
for each row execute function public.communication_email_sync_user_trigger();

drop trigger if exists communication_email_program_holders_sync on public.program_holders;
create trigger communication_email_program_holders_sync
after insert or update or delete on public.program_holders
for each row execute function public.communication_email_sync_program_holder_trigger();

drop trigger if exists communication_email_partner_users_sync on public.partner_users;
create trigger communication_email_partner_users_sync
after insert or update or delete on public.partner_users
for each row execute function public.communication_email_sync_user_trigger();

drop trigger if exists communication_email_shop_staff_sync on public.shop_staff;
create trigger communication_email_shop_staff_sync
after insert or update or delete on public.shop_staff
for each row execute function public.communication_email_sync_user_trigger();

drop trigger if exists communication_email_partners_sync on public.partners;
create trigger communication_email_partners_sync
after insert or update of name on public.partners
for each row execute function public.communication_email_sync_partner_trigger();

drop trigger if exists communication_email_shops_sync on public.shops;
create trigger communication_email_shops_sync
after insert or update or delete on public.shops
for each row execute function public.communication_email_sync_shop_trigger();

do $$
begin
  perform public.communication_email_provision_all();
end;
$$;

revoke all on function public.communication_email_is_eligible_role(text) from public;
revoke all on function public.communication_email_slug(text) from public;
revoke all on function public.communication_email_ensure_mailbox(text, text, uuid, uuid, uuid, uuid, uuid, text) from public;
revoke all on function public.communication_email_provision_user(uuid) from public;
revoke all on function public.communication_email_provision_all() from public;

alter table public.communication_email_mailboxes enable row level security;
alter table public.communication_email_mailbox_members enable row level security;
alter table public.communication_email_threads enable row level security;
alter table public.communication_email_messages enable row level security;
alter table public.communication_email_attachments enable row level security;
alter table public.communication_email_thread_reads enable row level security;

drop policy if exists "members read email mailboxes" on public.communication_email_mailboxes;
create policy "members read email mailboxes"
  on public.communication_email_mailboxes for select to authenticated
  using (
    exists (
      select 1 from public.communication_email_mailbox_members member
      where member.mailbox_id = communication_email_mailboxes.id
        and member.user_id = (select auth.uid())
    )
  );

drop policy if exists "members read own mailbox memberships" on public.communication_email_mailbox_members;
create policy "members read own mailbox memberships"
  on public.communication_email_mailbox_members for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "members read email threads" on public.communication_email_threads;
create policy "members read email threads"
  on public.communication_email_threads for select to authenticated
  using (
    exists (
      select 1 from public.communication_email_mailbox_members member
      where member.mailbox_id = communication_email_threads.mailbox_id
        and member.user_id = (select auth.uid())
    )
  );

drop policy if exists "members read email messages" on public.communication_email_messages;
create policy "members read email messages"
  on public.communication_email_messages for select to authenticated
  using (
    exists (
      select 1 from public.communication_email_mailbox_members member
      where member.mailbox_id = communication_email_messages.mailbox_id
        and member.user_id = (select auth.uid())
    )
  );

drop policy if exists "members read email attachments" on public.communication_email_attachments;
create policy "members read email attachments"
  on public.communication_email_attachments for select to authenticated
  using (
    exists (
      select 1 from public.communication_email_mailbox_members member
      where member.mailbox_id = communication_email_attachments.mailbox_id
        and member.user_id = (select auth.uid())
    )
  );

drop policy if exists "users manage own email read state" on public.communication_email_thread_reads;
create policy "users manage own email read state"
  on public.communication_email_thread_reads for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.communication_email_threads thread
      join public.communication_email_mailbox_members member on member.mailbox_id = thread.mailbox_id
      where thread.id = communication_email_thread_reads.thread_id
        and member.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.communication_email_threads thread
      join public.communication_email_mailbox_members member on member.mailbox_id = thread.mailbox_id
      where thread.id = communication_email_thread_reads.thread_id
        and member.user_id = (select auth.uid())
    )
  );

revoke all on public.communication_email_mailboxes from anon, authenticated;
revoke all on public.communication_email_mailbox_members from anon, authenticated;
revoke all on public.communication_email_threads from anon, authenticated;
revoke all on public.communication_email_messages from anon, authenticated;
revoke all on public.communication_email_attachments from anon, authenticated;
revoke all on public.communication_email_thread_reads from anon, authenticated;

grant select on public.communication_email_mailboxes to authenticated;
grant select on public.communication_email_mailbox_members to authenticated;
grant select on public.communication_email_threads to authenticated;
grant select on public.communication_email_messages to authenticated;
grant select on public.communication_email_attachments to authenticated;
grant select, insert, update, delete on public.communication_email_thread_reads to authenticated;

comment on table public.communication_email_mailboxes is
  'Elevate email identities for eligible staff, program holders, host shops, and shared departments. Students are intentionally excluded.';
comment on table public.communication_email_messages is
  'Inbound and outbound internet email displayed in the branded Communications Hub.';

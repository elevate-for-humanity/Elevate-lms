-- 20260806182016_consolidate_tenant_provisioning: record of the migration applied to production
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

-- One atomic tenant/workspace provisioner for trials and administrator-created
-- tenants. Public wrappers enforce either the signed-in owner or service role.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.create_tenant_workspace(
  p_name text,
  p_slug text,
  p_owner_user_id uuid,
  p_owner_email text,
  p_plan_name text,
  p_license_status text,
  p_period_end timestamptz,
  p_is_trial boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid;
  v_organization_id uuid;
begin
  if length(trim(coalesce(p_name, ''))) < 2 or length(p_name) > 160 then
    raise exception 'Organization name must be between 2 and 160 characters';
  end if;
  if p_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' or length(p_slug) > 80 then
    raise exception 'Invalid organization slug';
  end if;
  if p_license_status not in ('trialing', 'active', 'inactive') then
    raise exception 'Invalid initial license status';
  end if;

  insert into public.tenants (
    name,
    slug,
    status,
    active,
    license_status,
    license_expires_at,
    type
  ) values (
    trim(p_name),
    p_slug,
    'active',
    true,
    p_license_status,
    p_period_end,
    'customer'
  )
  returning id into v_tenant_id;

  insert into public.organizations (
    slug,
    name,
    type,
    status,
    contact_email,
    onboarding_started_at,
    org_type,
    is_active,
    tenant_id,
    trial_ends_at,
    is_trial
  ) values (
    p_slug,
    trim(p_name),
    'training_provider',
    'active',
    p_owner_email,
    now(),
    'training_partner',
    true,
    v_tenant_id,
    case when p_is_trial then p_period_end else null end,
    p_is_trial
  )
  returning id into v_organization_id;

  if p_owner_user_id is not null then
    insert into public.tenant_memberships (tenant_id, user_id, role)
    values (v_tenant_id, p_owner_user_id, 'owner');

    insert into public.organization_users (
      organization_id,
      user_id,
      role,
      status
    ) values (
      v_organization_id,
      p_owner_user_id,
      'org_owner',
      'active'
    );
  end if;

  insert into public.tenant_licenses (
    tenant_id,
    plan_name,
    status,
    seats_limit,
    features,
    current_period_start,
    current_period_end
  ) values (
    v_tenant_id,
    coalesce(nullif(p_plan_name, ''), 'starter'),
    p_license_status,
    25,
    jsonb_build_object(
      'full_platform', true,
      'website_builder', true,
      'course_builder', true,
      'assistants', true,
      'salesforce', true,
      'lms', true,
      'max_employers', 5,
      'max_apprentices', 25
    ),
    now(),
    p_period_end
  );

  return jsonb_build_object(
    'tenant_id', v_tenant_id,
    'organization_id', v_organization_id,
    'slug', p_slug,
    'status', p_license_status,
    'period_end', p_period_end
  );
end;
$$;

revoke all on function private.create_tenant_workspace(
  text, text, uuid, text, text, text, timestamptz, boolean
) from public, anon, authenticated;

create or replace function public.provision_tenant_trial(
  p_name text,
  p_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_existing jsonb;
  v_trial_end timestamptz := now() + interval '14 days';
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select u.email into v_email from auth.users u where u.id = v_user_id;

  select jsonb_build_object(
    'tenant_id', t.id,
    'organization_id', o.id,
    'slug', t.slug,
    'status', tl.status,
    'period_end', tl.current_period_end,
    'existing', true
  )
  into v_existing
  from public.tenant_memberships tm
  join public.tenants t on t.id = tm.tenant_id
  join public.tenant_licenses tl on tl.tenant_id = t.id
  left join public.organizations o on o.tenant_id = t.id
  where tm.user_id = v_user_id
    and tm.role = 'owner'
    and tl.status = 'trialing'
    and tl.current_period_end > now()
  order by tl.created_at desc
  limit 1;

  if v_existing is not null then
    return v_existing;
  end if;

  return private.create_tenant_workspace(
    p_name,
    p_slug,
    v_user_id,
    v_email,
    'starter',
    'trialing',
    v_trial_end,
    true
  );
end;
$$;

revoke all on function public.provision_tenant_trial(text, text)
  from public, anon;
grant execute on function public.provision_tenant_trial(text, text)
  to authenticated;

create or replace function public.admin_provision_tenant(
  p_name text,
  p_slug text,
  p_owner_user_id uuid default null,
  p_plan_name text default 'starter'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  if p_owner_user_id is not null then
    select u.email into v_email from auth.users u where u.id = p_owner_user_id;
    if v_email is null then raise exception 'Owner account not found'; end if;
  end if;

  return private.create_tenant_workspace(
    p_name,
    p_slug,
    p_owner_user_id,
    v_email,
    p_plan_name,
    'active',
    null,
    false
  );
end;
$$;

revoke all on function public.admin_provision_tenant(text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_provision_tenant(text, text, uuid, text)
  to service_role;

comment on function public.provision_tenant_trial(text, text) is
  'Creates one authenticated owner tenant, organization, memberships, and 14-day entitlement atomically.';

-- 20260806181612_reconcile_subscription_contracts: record of the migration applied to production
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

-- Reconcile the subscription tables used by the runtime without deleting
-- existing license or billing history.

-- tenant_licenses is the canonical SaaS tenant entitlement. The deployed
-- table uses plan_name/status rather than the obsolete plan/active columns.
alter table public.tenant_licenses
  drop constraint if exists tenant_licenses_status_check;

alter table public.tenant_licenses
  add constraint tenant_licenses_status_check
  check (status in ('trialing', 'active', 'inactive', 'past_due', 'canceled'));

create unique index if not exists tenant_licenses_stripe_subscription_uidx
  on public.tenant_licenses (stripe_subscription_id)
  where stripe_subscription_id is not null;

create or replace function public.upsert_license_from_stripe(
  p_tenant_id uuid,
  p_stripe_customer_id text,
  p_stripe_subscription_id text,
  p_stripe_price_id text,
  p_status text,
  p_plan_name text,
  p_current_period_start timestamptz default null,
  p_current_period_end timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  if p_status not in ('trialing', 'active', 'inactive', 'past_due', 'canceled') then
    raise exception 'Unsupported tenant license status: %', p_status;
  end if;

  insert into public.tenant_licenses (
    tenant_id,
    stripe_customer_id,
    stripe_subscription_id,
    stripe_price_id,
    plan_name,
    status,
    current_period_start,
    current_period_end,
    updated_at
  ) values (
    p_tenant_id,
    p_stripe_customer_id,
    p_stripe_subscription_id,
    p_stripe_price_id,
    coalesce(nullif(p_plan_name, ''), 'starter'),
    p_status,
    p_current_period_start,
    p_current_period_end,
    now()
  )
  on conflict (tenant_id) do update set
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_subscription_id = excluded.stripe_subscription_id,
    stripe_price_id = excluded.stripe_price_id,
    plan_name = excluded.plan_name,
    status = excluded.status,
    current_period_start = coalesce(
      excluded.current_period_start,
      public.tenant_licenses.current_period_start
    ),
    current_period_end = coalesce(
      excluded.current_period_end,
      public.tenant_licenses.current_period_end
    ),
    updated_at = now();
end;
$$;

revoke all on function public.upsert_license_from_stripe(
  uuid, text, text, text, text, text, timestamptz, timestamptz
) from public, anon, authenticated;
grant execute on function public.upsert_license_from_stripe(
  uuid, text, text, text, text, text, timestamptz, timestamptz
) to service_role;

-- store_subscriptions is a separate, user-owned storefront add-on contract.
-- The live table is empty and only has placeholder fields, so add the real
-- Stripe contract in place while keeping old columns until all environments
-- have been verified.
alter table public.store_subscriptions
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_price_id text,
  add column if not exists store_product_id uuid references public.store_products(id),
  add column if not exists cancel_at_period_end boolean default false,
  add column if not exists current_period_start timestamptz,
  add column if not exists current_period_end timestamptz,
  add column if not exists canceled_at timestamptz,
  add column if not exists ended_at timestamptz,
  add column if not exists trial_start timestamptz,
  add column if not exists trial_end timestamptz,
  add column if not exists metadata jsonb default '{}'::jsonb;

create unique index if not exists store_subscriptions_stripe_subscription_uidx
  on public.store_subscriptions (stripe_subscription_id)
  where stripe_subscription_id is not null;
create index if not exists store_subscriptions_user_status_idx
  on public.store_subscriptions (user_id, status);

alter table public.store_subscriptions enable row level security;

drop policy if exists store_subscriptions_select_own on public.store_subscriptions;
create policy store_subscriptions_select_own
  on public.store_subscriptions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.upsert_store_subscription(
  p_user_id uuid,
  p_stripe_subscription_id text,
  p_stripe_customer_id text,
  p_stripe_price_id text,
  p_status text,
  p_cancel_at_period_end boolean,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_canceled_at timestamptz default null,
  p_ended_at timestamptz default null,
  p_trial_start timestamptz default null,
  p_trial_end timestamptz default null,
  p_metadata jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription_id uuid;
  v_product_id uuid;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  if p_status not in (
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  ) then
    raise exception 'Unsupported store subscription status: %', p_status;
  end if;

  select sp.store_product_id
  into v_product_id
  from public.store_prices sp
  where sp.stripe_price_id = p_stripe_price_id
    and sp.is_active = true
  limit 1;

  if v_product_id is null then
    raise exception 'Active store price not found';
  end if;

  insert into public.store_subscriptions (
    user_id,
    stripe_subscription_id,
    stripe_customer_id,
    stripe_price_id,
    store_product_id,
    status,
    cancel_at_period_end,
    current_period_start,
    current_period_end,
    canceled_at,
    ended_at,
    trial_start,
    trial_end,
    metadata,
    updated_at
  ) values (
    p_user_id,
    p_stripe_subscription_id,
    p_stripe_customer_id,
    p_stripe_price_id,
    v_product_id,
    p_status,
    p_cancel_at_period_end,
    p_current_period_start,
    p_current_period_end,
    p_canceled_at,
    p_ended_at,
    p_trial_start,
    p_trial_end,
    coalesce(p_metadata, '{}'::jsonb),
    now()
  )
  on conflict (stripe_subscription_id) where stripe_subscription_id is not null
  do update set
    user_id = excluded.user_id,
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_price_id = excluded.stripe_price_id,
    store_product_id = excluded.store_product_id,
    status = excluded.status,
    cancel_at_period_end = excluded.cancel_at_period_end,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    canceled_at = excluded.canceled_at,
    ended_at = excluded.ended_at,
    trial_start = excluded.trial_start,
    trial_end = excluded.trial_end,
    metadata = excluded.metadata,
    updated_at = now()
  returning id into v_subscription_id;

  return jsonb_build_object(
    'success', true,
    'subscription_id', v_subscription_id
  );
end;
$$;

revoke all on function public.upsert_store_subscription(
  uuid, text, text, text, text, boolean, timestamptz, timestamptz,
  timestamptz, timestamptz, timestamptz, timestamptz, jsonb
) from public, anon, authenticated;
grant execute on function public.upsert_store_subscription(
  uuid, text, text, text, text, boolean, timestamptz, timestamptz,
  timestamptz, timestamptz, timestamptz, timestamptz, jsonb
) to service_role;

comment on table public.tenant_licenses is
  'Canonical SaaS tenant entitlement and Stripe subscription state.';
comment on table public.store_subscriptions is
  'User-owned storefront add-on subscriptions; separate from SaaS tenant licenses.';
comment on table public.organization_subscriptions is
  'Organization billing contract for organization-scoped products; not a tenant license alias.';
comment on table public.subscription_plans is
  'Canonical SaaS plan catalog; not the storefront pricing view.';
comment on view public.store_subscription_pricing is
  'Read-only storefront product/price catalog; never rename over subscription_plans.';

-- user_access is the separate individual Student/Career subscription state.
-- It is not a tenant subscription and must be keyed by the authenticated user.
create unique index if not exists user_access_user_uidx
  on public.user_access (user_id)
  where user_id is not null;

alter table public.user_access enable row level security;
drop policy if exists user_access_select_own on public.user_access;
create policy user_access_select_own
  on public.user_access
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

comment on table public.user_access is
  'Individual Student/Career subscription access; separate from tenant and storefront subscriptions.';

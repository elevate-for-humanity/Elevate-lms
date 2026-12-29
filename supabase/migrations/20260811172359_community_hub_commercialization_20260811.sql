-- 20260811172359_community_hub_commercialization_20260811: record of the migration applied to production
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

insert into public.saas_addon_catalog (code, name, monthly_price, feature_codes, active, sort_order)
values (
  'community-hub',
  'Community Hub',
  39.00,
  array['community','community_groups','community_events','community_gamification','community_memberships']::text[],
  true,
  28
)
on conflict (code) do update set
  name = excluded.name,
  monthly_price = excluded.monthly_price,
  feature_codes = excluded.feature_codes,
  active = excluded.active,
  sort_order = excluded.sort_order;

create table if not exists public.community_membership_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  name text not null,
  slug text not null,
  description text,
  access_level text not null default 'basic' check (access_level in ('free','basic','premium','vip','cohort')),
  amount_cents integer not null default 0 check (amount_cents >= 0),
  currency text not null default 'usd',
  billing_interval text check (billing_interval is null or billing_interval in ('month','year')),
  stripe_offer_id uuid references public.tenant_offers(id) on delete set null,
  entitlements jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(tenant_id, slug)
);

create table if not exists public.community_member_access (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  member_id uuid references public.community_members(id) on delete cascade,
  user_id uuid,
  plan_id uuid references public.community_membership_plans(id) on delete set null,
  status text not null default 'active' check (status in ('trialing','active','past_due','paused','canceled','expired')),
  stripe_subscription_id text,
  started_at timestamptz not null default now(),
  current_period_end timestamptz,
  canceled_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.community_events add column if not exists tenant_id uuid;
alter table public.community_events add column if not exists created_by uuid;
alter table public.community_events add column if not exists access_level text not null default 'free';
alter table public.community_groups add column if not exists access_level text not null default 'free';
alter table public.community_posts add column if not exists access_level text not null default 'free';

create index if not exists community_membership_plans_tenant_idx on public.community_membership_plans(tenant_id, active, created_at desc);
create index if not exists community_member_access_tenant_idx on public.community_member_access(tenant_id, status, created_at desc);
create index if not exists community_member_access_user_idx on public.community_member_access(user_id, tenant_id);
create index if not exists community_events_tenant_idx on public.community_events(tenant_id, start_date);

alter table public.community_membership_plans enable row level security;
alter table public.community_member_access enable row level security;

drop policy if exists "service role community membership plans" on public.community_membership_plans;
create policy "service role community membership plans" on public.community_membership_plans
  for all to service_role using (true) with check (true);
drop policy if exists "service role community member access" on public.community_member_access;
create policy "service role community member access" on public.community_member_access
  for all to service_role using (true) with check (true);

comment on table public.community_membership_plans is 'Tenant-owned free and paid community access tiers.';
comment on table public.community_member_access is 'Member entitlement state for tenant community plans; Stripe remains billing source of truth.';

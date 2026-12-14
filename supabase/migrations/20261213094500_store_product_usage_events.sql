-- Per-user store product usage events (2026-12-13)
--
-- The purchase -> access -> USE -> SAVE verification chain had no
-- per-user usage instrumentation for SaaS plans, add-ons and store
-- products: user_app_subscriptions / organization_subscriptions record
-- that access EXISTS, and platform_usage_events meters infrastructure
-- (GPU) per tenant, but nothing records that a specific buyer accessed,
-- used, or saved work in a specific product. Payers with zero usage were
-- therefore invisible.
--
-- This table is that ledger. The store records 'access' events at the
-- grant points it owns (subscription fulfillment, store-order entitlement
-- grants). 'use' and 'save' events are recorded by product surfaces via
-- lib/store/usage-tracking.ts as they adopt it. Service-role writes;
-- buyers never read it directly.

create table if not exists public.store_product_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  organization_id uuid,
  product_key text not null,
  event_type text not null check (event_type in ('access', 'use', 'save')),
  source text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists store_product_usage_events_user_product_idx
  on public.store_product_usage_events (user_id, product_key, created_at desc);

create index if not exists store_product_usage_events_product_type_idx
  on public.store_product_usage_events (product_key, event_type, created_at desc);

alter table public.store_product_usage_events enable row level security;

revoke all on table public.store_product_usage_events from public, anon, authenticated;

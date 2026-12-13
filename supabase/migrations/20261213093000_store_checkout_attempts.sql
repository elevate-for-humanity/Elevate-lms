-- Store checkout attempt tracking (2026-12-13)
--
-- Checkout attempts on the plans surface left no record anywhere: the
-- platform-checkout route validated auth, plan readiness, tenant setup and
-- billing authority before any billing_invoices row existed, so a Subscribe
-- click that was blocked or failed at the provider produced nothing
-- observable — the "dead button" blind spot found in the Dec 13 store walk.
-- (Cart and implementation-package checkouts already record an order row
-- with a checkout_attempt_id at attempt start; plan checkouts did not.)
--
-- This table is the attempt ledger for checkout starts: one row per
-- attempt, created when checkout begins and updated with its terminal
-- outcome (invoice created / blocked / failed + non-sensitive reason), so
-- started-but-never-finished checkouts are countable and diagnosable.
-- Service-role access only; buyers never read it directly.

create table if not exists public.store_checkout_attempts (
  id uuid primary key default gen_random_uuid(),
  checkout_attempt_id uuid not null unique,
  surface text not null,
  user_id uuid,
  organization_id uuid,
  selection jsonb not null default '{}'::jsonb,
  status text not null default 'started',
  failure_reason text,
  provider_invoice_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists store_checkout_attempts_surface_status_idx
  on public.store_checkout_attempts (surface, status, created_at desc);

alter table public.store_checkout_attempts enable row level security;

revoke all on table public.store_checkout_attempts from public, anon, authenticated;

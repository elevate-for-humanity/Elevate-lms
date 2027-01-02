-- 20260911065002_billing_migration_authorizations: record of the migration applied to production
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

create table if not exists public.billing_migration_authorizations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  billing_schedule_id uuid references public.billing_schedules(id) on delete set null,
  legacy_stripe_subscription_id text,
  customer_name text not null,
  customer_email text not null,
  product_name text not null,
  amount_cents bigint not null check (amount_cents > 0),
  cadence text not null check (cadence in ('weekly','monthly','quarterly','annual')),
  status text not null default 'requested' check (status in ('requested','submitted','approved','rejected','superseded')),
  document_path text,
  document_name text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_stripe_subscription_id)
);
create index if not exists billing_migration_authorizations_user_status_idx on public.billing_migration_authorizations (user_id, status, created_at desc);
alter table public.billing_migration_authorizations enable row level security;
drop policy if exists "learners read own billing migration authorizations" on public.billing_migration_authorizations;
create policy "learners read own billing migration authorizations" on public.billing_migration_authorizations for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.billing_migration_authorizations from anon, authenticated;
comment on table public.billing_migration_authorizations is 'Student authorization evidence required before replacing a recurring Stripe subscription with a QuickBooks invoice schedule.';

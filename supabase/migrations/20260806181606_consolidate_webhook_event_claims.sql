-- 20260806181606_consolidate_webhook_event_claims: record of the migration applied to production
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

-- Canonical transport-level idempotency ledger for all webhook providers.
-- Product-specific audit tables remain separate because they hold fulfillment data.

create table if not exists public.webhook_events_processed (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text not null,
  status text not null default 'processing',
  payment_reference text,
  enrollment_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error_message text
);

alter table public.webhook_events_processed
  add column if not exists provider text,
  add column if not exists event_id text,
  add column if not exists event_type text,
  add column if not exists status text default 'processing',
  add column if not exists metadata jsonb default '{}'::jsonb,
  add column if not exists received_at timestamptz default now(),
  add column if not exists processed_at timestamptz,
  add column if not exists error_message text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.webhook_events_processed'::regclass
      and contype = 'u'
      and conname = 'webhook_events_processed_provider_event_id_key'
  ) then
    alter table public.webhook_events_processed
      add constraint webhook_events_processed_provider_event_id_key
      unique (provider, event_id);
  end if;
end
$$;

-- Remove redundant indexes after the unique constraint is confirmed. The
-- constraint-backed index above is the canonical provider/event lookup.
drop index if exists public.idx_webhook_events_provider_event;
drop index if exists public.idx_wep_provider_event;
drop index if exists public.webhook_events_provider_event_id_idx;

alter table public.webhook_events_processed enable row level security;
revoke all on public.webhook_events_processed from anon, authenticated;
grant select, insert, update, delete on public.webhook_events_processed to service_role;

comment on table public.webhook_events_processed is
  'Canonical provider event claim ledger. Prevents duplicate webhook fulfillment across compatibility URLs.';

comment on table public.stripe_webhook_events is
  'Stripe payment-domain audit records. Not the transport claim ledger; enrollment RPCs may write here.';

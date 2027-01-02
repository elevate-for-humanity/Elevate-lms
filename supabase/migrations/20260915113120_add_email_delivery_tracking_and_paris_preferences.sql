-- 20260915113120_add_email_delivery_tracking_and_paris_preferences: record of the migration applied to production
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

alter table public.notification_preferences
  add column if not exists email_delivery_updates boolean not null default true,
  add column if not exists sms_delivery_updates boolean not null default false,
  add column if not exists paris_orientation_completed_at timestamptz;

create table if not exists public.email_delivery_events (
  id uuid primary key default gen_random_uuid(),
  email_log_id uuid not null references public.email_logs(id) on delete cascade,
  provider text not null,
  provider_event_id text,
  provider_message_id text,
  event_type text not null,
  occurred_at timestamptz not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists email_delivery_events_provider_event_id_key
  on public.email_delivery_events(provider_event_id)
  where provider_event_id is not null;

create index if not exists email_delivery_events_email_log_id_occurred_at_idx
  on public.email_delivery_events(email_log_id, occurred_at desc);

alter table public.email_delivery_events enable row level security;

revoke all on table public.email_delivery_events from anon, authenticated;

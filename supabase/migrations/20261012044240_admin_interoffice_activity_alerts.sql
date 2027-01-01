-- 20261012044240_admin_interoffice_activity_alerts: record of the migration applied to production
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

-- Durable SMS claims for Admin activity alerts. Dashboard and inbox notices are
-- saved independently, so unavailable messaging never blocks a login or clock-in.
create table public.interoffice_sms_outbox (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  recipient_profile_id uuid not null references public.profiles(id),
  phone text not null,
  message text not null,
  status text not null default 'pending' check (status in ('pending','processing','accepted','review_required')),
  provider_message_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.interoffice_sms_outbox enable row level security;
revoke all on public.interoffice_sms_outbox from anon, authenticated;
grant all on public.interoffice_sms_outbox to service_role;
create index interoffice_sms_pending_idx on public.interoffice_sms_outbox(created_at) where status='pending';

-- 20261010103241_phone_message_delivery_evidence: record of the migration applied to production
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
--
-- Reconciliation (2026-12-28): production's ledger holds this version as
-- the applied record; the same body also exists in this directory under
-- 20261010071559, a local-only file whose version appears in neither the
-- production nor the QA ledger. So the directory replayed in version
-- order declared this table twice. Without deleting either file, this
-- record's re-declarations now carry idempotence guards (IF NOT EXISTS /
-- DROP POLICY IF EXISTS). Every object definition below is unchanged.

-- Phone notifications are independent attempts. Provider acceptance is distinct
-- from recipient delivery; ambiguous attempts require review rather than retries.
create table if not exists public.phone_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.phone_callback_tasks(id),
  recipient_profile_id uuid not null references public.profiles(id),
  message_kind text not null check (message_kind in ('paris','voicemail')),
  channel text not null check (channel in ('email','sms','push')),
  status text not null default 'processing' check (status in ('processing','accepted','review_required','skipped')),
  provider_message_id text,
  accepted_device_count integer check (accepted_device_count >= 0),
  outcome_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique(task_id,recipient_profile_id,message_kind,channel)
);
create index if not exists phone_notification_recipient_idx on public.phone_notification_deliveries(recipient_profile_id,started_at desc);
alter table public.phone_notification_deliveries enable row level security;
revoke all on public.phone_notification_deliveries from anon, authenticated;
grant select on public.phone_notification_deliveries to authenticated;
grant all on public.phone_notification_deliveries to service_role;
drop policy if exists "recipient reads own phone notification evidence" on public.phone_notification_deliveries;
create policy "recipient reads own phone notification evidence" on public.phone_notification_deliveries
  for select to authenticated using (recipient_profile_id = (select auth.uid()));
comment on table public.phone_notification_deliveries is
  'At most one automatic attempt per task/recipient/kind/channel. accepted means provider accepted, not delivered. Never requeue ambiguous attempts without reconciliation.';

-- Keep recordings and recipient assignments under server control. Row ownership
-- alone must not let an authenticated client replace a recording URL or assignee.
revoke update on public.phone_callback_tasks,public.voicemails from anon,authenticated;
grant update(status,read_at) on public.phone_callback_tasks to authenticated;
grant update(status,is_read) on public.voicemails to authenticated;

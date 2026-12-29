-- 20260810063834_harden_host_shop_application_fee_contract: record of the migration applied to production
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

alter table public.host_shop_applications
  add column if not exists application_fee_status text not null default 'not_required',
  add column if not exists application_fee_amount_cents integer,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists application_fee_paid_at timestamptz;

alter table public.host_shop_applications
  add constraint host_shop_applications_fee_status_check
  check (application_fee_status = any (array['not_required'::text,'pending'::text,'paid'::text,'refunded'::text,'failed'::text]));

create unique index if not exists host_shop_applications_stripe_session_uidx
  on public.host_shop_applications(stripe_session_id)
  where stripe_session_id is not null;

create unique index if not exists host_shop_applications_payment_intent_uidx
  on public.host_shop_applications(stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

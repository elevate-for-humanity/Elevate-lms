-- 20260912152007_provider_neutral_contractor_payouts: record of the migration applied to production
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

-- Provider-neutral contractor payouts. Legacy Stripe fields remain nullable
-- only for historical reconciliation; all new writes use provider_* fields.
ALTER TABLE public.program_holder_payouts
  ADD COLUMN IF NOT EXISTS payout_provider text,
  ADD COLUMN IF NOT EXISTS provider_recipient_id text,
  ADD COLUMN IF NOT EXISTS paypal_recipient_email text,
  ADD COLUMN IF NOT EXISTS instant_payouts_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_provider_sync_at timestamptz;

ALTER TABLE public.program_holder_payouts
  DROP CONSTRAINT IF EXISTS program_holder_payouts_payout_provider_check;
ALTER TABLE public.program_holder_payouts
  ADD CONSTRAINT program_holder_payouts_payout_provider_check
  CHECK (payout_provider IS NULL OR payout_provider IN ('paypal', 'branch'));

CREATE INDEX IF NOT EXISTS idx_program_holder_payouts_provider_recipient
  ON public.program_holder_payouts (payout_provider, provider_recipient_id)
  WHERE provider_recipient_id IS NOT NULL;

ALTER TABLE public.program_holder_payout_transactions
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_transfer_id text,
  ADD COLUMN IF NOT EXISTS provider_status text;

ALTER TABLE public.program_holder_payout_transactions
  DROP CONSTRAINT IF EXISTS program_holder_payout_transactions_provider_check;
ALTER TABLE public.program_holder_payout_transactions
  ADD CONSTRAINT program_holder_payout_transactions_provider_check
  CHECK (provider IS NULL OR provider IN ('paypal', 'branch'));

ALTER TABLE public.program_holder_payout_transactions
  DROP CONSTRAINT IF EXISTS program_holder_payout_transactions_quickbooks_status_check;
ALTER TABLE public.program_holder_payout_transactions
  ADD CONSTRAINT program_holder_payout_transactions_quickbooks_status_check
  CHECK (quickbooks_status IN ('pending', 'processing', 'synced', 'failed'));

CREATE UNIQUE INDEX IF NOT EXISTS program_holder_payout_transactions_provider_transfer_key
  ON public.program_holder_payout_transactions (provider, provider_transfer_id)
  WHERE provider_transfer_id IS NOT NULL;

COMMENT ON COLUMN public.program_holder_payouts.provider_recipient_id IS
  'Provider recipient reference; never a raw bank or card number.';

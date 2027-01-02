-- 20260903204112_program_holder_stripe_connect_v2: record of the migration applied to production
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

ALTER TABLE public.program_holder_payouts
  ADD COLUMN IF NOT EXISTS transfers_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payout_destination_type text,
  ADD COLUMN IF NOT EXISTS quickbooks_sync_status text NOT NULL DEFAULT 'not_ready',
  ADD COLUMN IF NOT EXISTS last_stripe_sync_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS program_holder_payouts_user_id_key ON public.program_holder_payouts(user_id);
ALTER TABLE public.program_holder_payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_read_program_holder_payouts ON public.program_holder_payouts;
DROP POLICY IF EXISTS "Users can view own payouts" ON public.program_holder_payouts;
CREATE POLICY program_holder_payouts_select_own ON public.program_holder_payouts FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON TABLE public.program_holder_payouts FROM anon;
GRANT SELECT ON TABLE public.program_holder_payouts TO authenticated;
GRANT ALL ON TABLE public.program_holder_payouts TO service_role;
COMMENT ON COLUMN public.program_holder_payouts.stripe_account_id IS 'Stripe Accounts v2 recipient ID. Full payout credentials remain at Stripe.';

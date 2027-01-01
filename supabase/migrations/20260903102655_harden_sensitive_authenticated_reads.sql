-- 20260903102655_harden_sensitive_authenticated_reads: record of the migration applied to production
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

DROP POLICY IF EXISTS "auth_read_bank_accounts" ON public.bank_accounts;
DROP POLICY IF EXISTS "auth_read_application_submissions" ON public.application_submissions;
DROP POLICY IF EXISTS "auth_read_apprenticeship_intake" ON public.apprenticeship_intake;
DROP POLICY IF EXISTS "auth_read_affiliate_payouts" ON public.affiliate_payouts;

CREATE POLICY "affiliate_payouts_select_own"
ON public.affiliate_payouts
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- 20261009150619_enchanted_hearts_contact_privacy: record of the migration applied to production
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

CREATE POLICY enchanted_hearts_no_raw_applicant_access ON public.program_holder_students AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT EXISTS (SELECT 1 FROM public.program_holders ph WHERE ph.user_id = (SELECT auth.uid()) AND concat_ws(' ', ph.organization_name, ph.name) ILIKE '%enchanted hearts%'));

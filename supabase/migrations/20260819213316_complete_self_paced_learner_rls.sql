-- 20260819213316_complete_self_paced_learner_rls: record of the migration applied to production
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

BEGIN;

DROP POLICY IF EXISTS flashcard_progress_own_insert ON public.flashcard_progress;
CREATE POLICY flashcard_progress_own_insert ON public.flashcard_progress
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS flashcard_progress_own_update ON public.flashcard_progress;
CREATE POLICY flashcard_progress_own_update ON public.flashcard_progress
FOR UPDATE TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS readiness_reports_own_insert ON public.readiness_reports;
CREATE POLICY readiness_reports_own_insert ON public.readiness_reports
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid());

COMMIT;

-- 20260818012627_optimize_interaction_progress: record of the migration applied to production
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

-- Keep learner progress authorization efficient at production scale.

CREATE INDEX IF NOT EXISTS interaction_progress_course_idx
  ON public.interaction_progress (course_id);

DROP POLICY IF EXISTS interaction_progress_admin_select ON public.interaction_progress;

DROP POLICY IF EXISTS interaction_progress_owner_select ON public.interaction_progress;
CREATE POLICY interaction_progress_owner_select
  ON public.interaction_progress
  FOR SELECT TO authenticated
  USING (
    learner_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS interaction_progress_owner_insert ON public.interaction_progress;
CREATE POLICY interaction_progress_owner_insert
  ON public.interaction_progress
  FOR INSERT TO authenticated
  WITH CHECK (learner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS interaction_progress_owner_update ON public.interaction_progress;
CREATE POLICY interaction_progress_owner_update
  ON public.interaction_progress
  FOR UPDATE TO authenticated
  USING (learner_id = (SELECT auth.uid()))
  WITH CHECK (learner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS interaction_progress_owner_delete ON public.interaction_progress;
CREATE POLICY interaction_progress_owner_delete
  ON public.interaction_progress
  FOR DELETE TO authenticated
  USING (learner_id = (SELECT auth.uid()));

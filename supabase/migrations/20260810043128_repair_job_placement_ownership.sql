-- 20260810043128_repair_job_placement_ownership: record of the migration applied to production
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

DROP POLICY IF EXISTS "Allow authenticated insert" ON public.job_placements;
DROP POLICY IF EXISTS "Allow authenticated read" ON public.job_placements;
DROP POLICY IF EXISTS auth_read_job_placements ON public.job_placements;
DROP POLICY IF EXISTS employer_own_job_placements_select ON public.job_placements;
DROP POLICY IF EXISTS employer_own_job_placements_insert ON public.job_placements;
DROP POLICY IF EXISTS employer_own_job_placements_update ON public.job_placements;

CREATE POLICY employer_own_job_placements_select
ON public.job_placements FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.employers e
    WHERE e.id = job_placements.employer_id
      AND e.owner_user_id = auth.uid()
  )
);

CREATE POLICY employer_own_job_placements_insert
ON public.job_placements FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.employers e
    WHERE e.id = job_placements.employer_id
      AND e.owner_user_id = auth.uid()
  )
);

CREATE POLICY employer_own_job_placements_update
ON public.job_placements FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.employers e
    WHERE e.id = job_placements.employer_id
      AND e.owner_user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.employers e
    WHERE e.id = job_placements.employer_id
      AND e.owner_user_id = auth.uid()
  )
);

GRANT SELECT, INSERT, UPDATE ON TABLE public.job_placements TO authenticated;

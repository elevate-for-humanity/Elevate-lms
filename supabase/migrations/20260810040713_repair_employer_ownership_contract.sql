-- 20260810040713_repair_employer_ownership_contract: record of the migration applied to production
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

-- Employers: authenticated users may only access their own employer record; admins retain existing bypass policies.
DROP POLICY IF EXISTS auth_read_employers ON public.employers;
DROP POLICY IF EXISTS employer_public_policy ON public.employers;
DROP POLICY IF EXISTS employer_own_record_select ON public.employers;
DROP POLICY IF EXISTS employer_own_record_insert ON public.employers;
DROP POLICY IF EXISTS employer_own_record_update ON public.employers;
CREATE POLICY employer_own_record_select ON public.employers FOR SELECT TO authenticated USING (owner_user_id = auth.uid());
CREATE POLICY employer_own_record_insert ON public.employers FOR INSERT TO authenticated WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY employer_own_record_update ON public.employers FOR UPDATE TO authenticated USING (owner_user_id = auth.uid()) WITH CHECK (owner_user_id = auth.uid());
GRANT SELECT, INSERT, UPDATE ON TABLE public.employers TO authenticated;

-- Job postings: employer_id stores public.employers.id, not auth.users.id.
DROP POLICY IF EXISTS employer_own_postings ON public.job_postings;
CREATE POLICY employer_own_postings ON public.job_postings FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.employers e WHERE e.id = job_postings.employer_id AND e.owner_user_id = auth.uid()))
WITH CHECK (EXISTS (SELECT 1 FROM public.employers e WHERE e.id = job_postings.employer_id AND e.owner_user_id = auth.uid()));

-- Job applications: employers see applications for postings owned by their employer record.
DROP POLICY IF EXISTS employer_see_own_job_apps ON public.job_applications;
CREATE POLICY employer_see_own_job_apps ON public.job_applications FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM public.job_postings jp
  JOIN public.employers e ON e.id = jp.employer_id
  WHERE jp.id = job_applications.job_posting_id
    AND e.owner_user_id = auth.uid()
));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.job_applications TO authenticated;

-- Employer-owned apprenticeship workspaces use employers.id as employer_id.
DROP POLICY IF EXISTS apprenticeship_public_policy ON public.apprenticeships;
DROP POLICY IF EXISTS auth_read_apprenticeships ON public.apprenticeships;
DROP POLICY IF EXISTS employer_own_apprenticeships_select ON public.apprenticeships;
DROP POLICY IF EXISTS employer_own_apprenticeships_insert ON public.apprenticeships;
DROP POLICY IF EXISTS employer_own_apprenticeships_update ON public.apprenticeships;
DROP POLICY IF EXISTS employer_own_apprenticeships_delete ON public.apprenticeships;
CREATE POLICY employer_own_apprenticeships_select ON public.apprenticeships FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.employers e WHERE e.id = apprenticeships.employer_id AND e.owner_user_id = auth.uid())
);
CREATE POLICY employer_own_apprenticeships_insert ON public.apprenticeships FOR INSERT TO authenticated WITH CHECK (
  EXISTS (SELECT 1 FROM public.employers e WHERE e.id = apprenticeships.employer_id AND e.owner_user_id = auth.uid())
);
CREATE POLICY employer_own_apprenticeships_update ON public.apprenticeships FOR UPDATE TO authenticated USING (
  EXISTS (SELECT 1 FROM public.employers e WHERE e.id = apprenticeships.employer_id AND e.owner_user_id = auth.uid())
) WITH CHECK (
  EXISTS (SELECT 1 FROM public.employers e WHERE e.id = apprenticeships.employer_id AND e.owner_user_id = auth.uid())
);
CREATE POLICY employer_own_apprenticeships_delete ON public.apprenticeships FOR DELETE TO authenticated USING (
  EXISTS (SELECT 1 FROM public.employers e WHERE e.id = apprenticeships.employer_id AND e.owner_user_id = auth.uid())
);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.apprenticeships TO authenticated;

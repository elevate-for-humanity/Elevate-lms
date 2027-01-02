-- 20260806220809_unify_application_enrollment_contracts: record of the migration applied to production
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

-- Unify the live applicant -> enrollment boundary without deleting legacy data.
-- Canonical contracts:
--   applications        applicant intake and admissions state
--   program_enrollments approved/funded learner access
--   digital_binders     one learner-owned compliance binder
-- student_enrollments remains read-only for legacy compatibility.

-- ---------------------------------------------------------------------------
-- Digital binder provisioning
-- ---------------------------------------------------------------------------

-- One master binder per authenticated learner. Existing production contains no
-- duplicate binder users, so this also makes provisioning idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS digital_binders_user_id_unique
  ON public.digital_binders (user_id);

CREATE OR REPLACE FUNCTION public.ensure_application_digital_binder()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.digital_binders (user_id, title, status)
  VALUES (NEW.user_id, 'Student Digital Binder', 'active')
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_application_digital_binder()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ensure_application_digital_binder ON public.applications;
CREATE TRIGGER trg_ensure_application_digital_binder
AFTER INSERT OR UPDATE OF user_id ON public.applications
FOR EACH ROW
WHEN (NEW.user_id IS NOT NULL)
EXECUTE FUNCTION public.ensure_application_digital_binder();

-- Backfill only applications linked to a real Auth user. Original application
-- and enrollment records are untouched.
INSERT INTO public.digital_binders (user_id, title, status)
SELECT DISTINCT a.user_id, 'Student Digital Binder', 'active'
FROM public.applications a
JOIN auth.users u ON u.id = a.user_id
WHERE a.user_id IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Application telemetry tables are service-side only
-- ---------------------------------------------------------------------------

ALTER TABLE public.application_access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_submission_rates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.application_access_logs FROM anon, authenticated;
REVOKE ALL ON TABLE public.application_submission_rates FROM anon, authenticated;
GRANT ALL ON TABLE public.application_access_logs TO service_role;
GRANT ALL ON TABLE public.application_submission_rates TO service_role;

DROP POLICY IF EXISTS application_access_logs_service_role
  ON public.application_access_logs;
CREATE POLICY application_access_logs_service_role
  ON public.application_access_logs
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS application_submission_rates_service_role
  ON public.application_submission_rates;
CREATE POLICY application_submission_rates_service_role
  ON public.application_submission_rates
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Canonical enrollment permissions
-- ---------------------------------------------------------------------------

ALTER TABLE public.program_enrollments ENABLE ROW LEVEL SECURITY;

-- Remove overlapping/public policies. Service routes perform all writes;
-- learners receive owner-scoped read access only.
DROP POLICY IF EXISTS "Admins can manage program enrollments" ON public.program_enrollments;
DROP POLICY IF EXISTS "Students can update own program enrollments" ON public.program_enrollments;
DROP POLICY IF EXISTS "System can insert program enrollments" ON public.program_enrollments;
DROP POLICY IF EXISTS "Users can view own program enrollments" ON public.program_enrollments;
DROP POLICY IF EXISTS "Users view own enrollments" ON public.program_enrollments;
DROP POLICY IF EXISTS admin_bypass_delete ON public.program_enrollments;
DROP POLICY IF EXISTS admin_bypass_insert ON public.program_enrollments;
DROP POLICY IF EXISTS admin_bypass_select ON public.program_enrollments;
DROP POLICY IF EXISTS admin_bypass_update ON public.program_enrollments;
DROP POLICY IF EXISTS admins_insert_program_enrollments ON public.program_enrollments;
DROP POLICY IF EXISTS admins_update_program_enrollments ON public.program_enrollments;
DROP POLICY IF EXISTS service_role_all_program_enrollments ON public.program_enrollments;
DROP POLICY IF EXISTS service_role_enrollments_all ON public.program_enrollments;
DROP POLICY IF EXISTS students_read_own_enrollments ON public.program_enrollments;

CREATE POLICY program_enrollments_owner_read
  ON public.program_enrollments
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = COALESCE(user_id, student_id));

CREATE POLICY program_enrollments_staff_read
  ON public.program_enrollments
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.role IN ('admin', 'super_admin', 'staff', 'instructor')
  ));

CREATE POLICY program_enrollments_admin_write
  ON public.program_enrollments
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.role IN ('admin', 'super_admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.role IN ('admin', 'super_admin')
  ));

CREATE POLICY program_enrollments_service_role
  ON public.program_enrollments
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- Legacy table: preserve its one production row, but remove anonymous/full
-- access and prevent new application code from creating a second truth source.
ALTER TABLE public.student_enrollments ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE policy_record record;
BEGIN
  FOR policy_record IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_enrollments'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.student_enrollments', policy_record.policyname);
  END LOOP;
END;
$$;

REVOKE ALL ON TABLE public.student_enrollments FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.student_enrollments FROM authenticated;
GRANT SELECT ON TABLE public.student_enrollments TO authenticated;
GRANT ALL ON TABLE public.student_enrollments TO service_role;

CREATE POLICY student_enrollments_legacy_owner_read
  ON public.student_enrollments
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = student_id);

CREATE POLICY student_enrollments_legacy_staff_read
  ON public.student_enrollments
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.role IN ('admin', 'super_admin', 'staff', 'instructor')
  ));

CREATE POLICY student_enrollments_legacy_service_role
  ON public.student_enrollments
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

COMMENT ON TABLE public.student_enrollments IS
  'Legacy apprenticeship enrollment records; read-only compatibility. New enrollment writes use public.program_enrollments.';

-- ---------------------------------------------------------------------------
-- Application/enrollment function hardening
-- ---------------------------------------------------------------------------

ALTER FUNCTION public.enforce_application_flow() SET search_path = pg_catalog, public;
ALTER FUNCTION public.normalize_application_contact() SET search_path = pg_catalog, public;
ALTER FUNCTION public.enrollment_grants_lms_access(text, timestamptz) SET search_path = pg_catalog, public;
ALTER FUNCTION public.trg_check_enrollment_approval() SET search_path = pg_catalog, public;

-- Trigger functions are never client RPCs.
REVOKE EXECUTE ON FUNCTION public.enforce_application_flow() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.normalize_application_contact() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trg_check_enrollment_approval() FROM PUBLIC, anon, authenticated;

-- Remove exact duplicate indexes/constraints while preserving uniqueness.
DROP INDEX IF EXISTS public.digital_binders_user_idx;
DROP INDEX IF EXISTS public.digital_binders_enrollment_idx;
DROP INDEX IF EXISTS public.idx_program_enrollments_user_id;
DROP INDEX IF EXISTS public.program_enrollments_state_idx;

-- Two redundant unique constraints cover the same legacy Stripe column.
ALTER TABLE public.student_enrollments
  DROP CONSTRAINT IF EXISTS student_enrollments_stripe_checkout_session_id_unique;
DROP INDEX IF EXISTS public.idx_student_enrollments_student_id;

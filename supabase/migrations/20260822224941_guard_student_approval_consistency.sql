-- 20260822224941_guard_student_approval_consistency: record of the migration applied to production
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

UPDATE public.applications a
SET status = 'under_review', updated_at = now()
WHERE a.type = 'student'
  AND a.status = 'approved'
  AND COALESCE(a.funding_verified, false) = false
  AND COALESCE(a.has_workone_approval, false) = false
  AND NOT EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    WHERE pe.program_id = a.program_id
      AND COALESCE(pe.user_id, pe.student_id) = a.user_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.stripe_sessions_staging ss
    WHERE ss.application_id::text = a.id::text
      AND ss.payment_status = 'paid'
  );

CREATE OR REPLACE FUNCTION public.guard_student_application_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF NEW.type = 'student' AND NEW.status = 'approved' THEN
    IF NEW.user_id IS NULL OR NEW.program_id IS NULL THEN
      RAISE EXCEPTION 'STUDENT_APPROVAL_REQUIRES_IDENTITY_AND_PROGRAM' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.program_enrollments pe
      WHERE pe.program_id = NEW.program_id
        AND COALESCE(pe.user_id, pe.student_id) = NEW.user_id
        AND COALESCE(pe.enrollment_state, pe.status) IN ('active', 'completed')
    ) THEN
      RAISE EXCEPTION 'STUDENT_APPROVAL_REQUIRES_ACTIVE_ENROLLMENT' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_student_application_approval() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_student_application_approval() TO service_role;
DROP TRIGGER IF EXISTS trg_guard_student_application_approval ON public.applications;
CREATE TRIGGER trg_guard_student_application_approval
BEFORE INSERT OR UPDATE OF status, user_id, program_id, type
ON public.applications
FOR EACH ROW
EXECUTE FUNCTION public.guard_student_application_approval();

-- One historical student application can have a program_enrollment row that is
-- not active (for example payment_required) while the application itself says
-- approved. The approval guard now prevents recurrence. Move any such unfunded
-- historical rows back to the canonical review state without granting access.

-- Replay guard (2027-01-02): this repair UPDATE reads
-- public.stripe_sessions_staging, which the Dec-31 Stripe eradication
-- dropped from production, so it fails with 42P01 against the
-- production-shaped database (the repair itself was already performed
-- in the direct-apply era; the applied twin 20260822225040 carries
-- the same change). The UPDATE now runs only when the staging table
-- is present; where it is (a fresh replay at this file's position),
-- it executes unchanged.
DO $$
BEGIN
  IF to_regclass('public.stripe_sessions_staging') IS NOT NULL THEN
    EXECUTE $upd$
    UPDATE public.applications a
    SET
      status = 'under_review',
      updated_at = now()
    WHERE a.type = 'student'
      AND a.status = 'approved'
      AND COALESCE(a.funding_verified, false) = false
      AND COALESCE(a.has_workone_approval, false) = false
      AND NOT EXISTS (
        SELECT 1
        FROM public.program_enrollments pe
        WHERE pe.program_id = a.program_id
          AND COALESCE(pe.user_id, pe.student_id) = a.user_id
          AND COALESCE(pe.enrollment_state, pe.status) IN ('active', 'completed')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.stripe_sessions_staging ss
        WHERE ss.application_id::text = a.id::text
          AND ss.payment_status = 'paid'
      )
    $upd$;
  END IF;
END $$;

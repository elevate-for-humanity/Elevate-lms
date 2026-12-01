-- QA ONLY: elevate-lms-qa / isdgjcdabhxxozarmxta.
-- Apply atomically through the Supabase control plane. This preserves the QA
-- enrollment contract, while binding browser checks to their authenticated user.
-- Production has its own educator/module/pacing wrappers; never replace them
-- with this isolated QA implementation. No application records are changed.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

DO $qa_identity$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA lesson access security requires the isolated QA identity';
  END IF;
  IF (SELECT array_agg(project_ref ORDER BY project_ref)
      FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'QA lesson access security refused outside the isolated project';
  END IF;
END;
$qa_identity$;

CREATE OR REPLACE FUNCTION public.can_access_lesson(p_user_id uuid, p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  -- Browser callers can inspect only their own eligibility. Server-side
  -- service-role checks retain their explicit target, and table RLS still runs.
  SELECT CASE WHEN current_user = 'service_role'
    OR p_user_id = (SELECT auth.uid()) THEN EXISTS (
    SELECT 1
    FROM public.course_lessons l
    JOIN public.courses c ON c.id = l.course_id
    JOIN public.program_enrollments pe
      ON (pe.course_id = l.course_id OR pe.program_id = c.program_id)
    WHERE l.id = p_lesson_id
      AND l.is_published
      AND COALESCE(pe.user_id, pe.student_id) = p_user_id
      AND lower(COALESCE(pe.status, '')) IN ('active','enrolled','in_progress','confirmed')
      AND lower(COALESCE(pe.payment_status, '')) IN ('paid','paid_in_full')
      AND pe.approved_at IS NOT NULL
      AND pe.approved_by IS NOT NULL
      AND pe.access_granted_at IS NOT NULL
      AND lower(COALESCE(pe.access_status, '')) IN ('active','granted')
      AND pe.revoked_at IS NULL
      AND pe.cancelled_at IS NULL
      AND pe.suspended_at IS NULL
      AND pe.refunded_at IS NULL
  ) ELSE false END;
$function$;
REVOKE ALL ON FUNCTION public.can_access_lesson(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_access_lesson(uuid,uuid) TO authenticated,service_role;

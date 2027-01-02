-- Unify the certificate store: reroute the program-completion trigger
-- writer onto public.certificates.
--
-- Root cause of the Admin "0 certificates issued" split-brain:
-- public.certificates is the store the canonical issuer
-- (lib/certificates/issue-certificate) writes and the LMS My Certificates
-- page reads — every certificate ever issued lives there. This function
-- (fired by lesson_progress / checkpoint_scores triggers) wrote to the
-- parallel public.program_completion_certificates table instead, so a
-- completion produced a certificate Admin counted but the student never
-- saw, while the certificates students actually hold were invisible to
-- Admin. (Live proof, 2026-12-30: one QA-fixture completion produced two
-- canonical certificates in public.certificates and a third, duplicate
-- program certificate in program_completion_certificates.)
--
-- The replacement keeps the same eligibility gate, idempotency and
-- boolean result, but issues into public.certificates (program scope:
-- course_id NULL), resolving the learner's program enrollment for the
-- NOT NULL enrollment_id, numbering the certificate with the canonical
-- EFH- format (unique final segment, so the public /verify/<token> path
-- resolves it exactly like every other row in the store), and carrying
-- the checkpoint evidence in issuance_snapshot / metadata. Checkpoint
-- counts now cover both lesson sources (the previous body counted only
-- curriculum_lessons, reporting 0/0 for course-based programs). An
-- exception guard ensures certificate issuance can never break the
-- lesson-progress write that triggered it.
CREATE OR REPLACE FUNCTION public.issue_program_completion_certificate_if_eligible(p_user_id uuid, p_program_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_existing_id        uuid;
  v_cert_id            uuid;
  v_certificate_number text;
  v_enrollment_id      uuid;
  v_student_name       text;
  v_program_name       text;
  v_checkpoints_passed integer;
  v_total_checkpoints  integer;
BEGIN
  IF NOT public.is_program_completion_eligible(p_user_id, p_program_id) THEN
    RETURN false;
  END IF;

  -- Idempotency: one program-scope certificate per (user, program) in the
  -- canonical store.
  SELECT id INTO v_existing_id
  FROM public.certificates
  WHERE user_id = p_user_id AND program_id = p_program_id AND course_id IS NULL
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN true;
  END IF;

  SELECT id INTO v_enrollment_id
  FROM public.program_enrollments
  WHERE user_id = p_user_id AND program_id = p_program_id
  ORDER BY (status = 'completed') DESC, created_at DESC
  LIMIT 1;

  IF v_enrollment_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT full_name INTO v_student_name FROM public.profiles WHERE id = p_user_id;
  SELECT COALESCE(title, name) INTO v_program_name FROM public.programs WHERE id = p_program_id;

  SELECT COUNT(*) FILTER (WHERE passed), COUNT(*)
  INTO v_checkpoints_passed, v_total_checkpoints
  FROM (
    SELECT cs.passed
    FROM public.curriculum_lessons cl
    JOIN public.checkpoint_scores cs
      ON cs.lesson_id = cl.id AND cs.user_id = p_user_id
    WHERE cl.program_id = p_program_id
      AND cl.step_type::text IN ('checkpoint', 'exam')
    UNION ALL
    SELECT cs.passed
    FROM public.course_lessons col
    JOIN public.courses c ON c.id = col.course_id
    JOIN public.checkpoint_scores cs
      ON cs.lesson_id = col.id AND cs.user_id = p_user_id
    WHERE c.program_id = p_program_id
      AND col.lesson_type::text IN ('checkpoint', 'exam')
  ) counts;

  v_certificate_number :=
    'EFH-' ||
    UPPER(TO_CHAR(NOW(), 'YYYYMMDD')) || '-' ||
    UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.certificates (
    user_id, student_id, enrollment_id, program_id,
    certificate_number, certificate_type, status,
    student_name, program_name,
    completion_date, issued_at, verification_url,
    issuance_snapshot, metadata
  ) VALUES (
    p_user_id, p_user_id, v_enrollment_id, p_program_id,
    v_certificate_number, 'PROGRAM_COMPLETION', 'active',
    v_student_name, v_program_name,
    CURRENT_DATE, NOW(),
    'https://www.elevateforhumanity.org/verify/' ||
      LOWER(SPLIT_PART(v_certificate_number, '-', 3)),
    jsonb_build_object(
      'checkpoint_count', COALESCE(v_total_checkpoints, 0),
      'checkpoints_passed', COALESCE(v_checkpoints_passed, 0),
      'program_id', p_program_id,
      'user_id', p_user_id,
      'issued_at', NOW()
    ),
    jsonb_build_object(
      'issued_via', 'program_completion_trigger',
      'completion_criteria', jsonb_build_object(
        'all_lessons_completed', true,
        'checkpoints_passed', COALESCE(v_checkpoints_passed, 0),
        'checkpoint_count', COALESCE(v_total_checkpoints, 0)
      )
    )
  )
  RETURNING id INTO v_cert_id;

  RETURN v_cert_id IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$function$;

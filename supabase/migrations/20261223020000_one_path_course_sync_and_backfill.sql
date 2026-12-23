-- One-path course guarantee (Dec 23, 2026).
--
-- Root cause of the Austin Sparks / completer lockout family: the
-- program→course mirror only ran while an enrollment's state was
-- exactly 'active'. A student whose enrollment moved straight to
-- 'completed' (or was completed before the mirror ever ran) never
-- received the course_enrollments rows the dashboard, player, and
-- Resume Learning resolve from — Austin Sparks held a certificate and
-- ZERO course enrollments. The mirror now runs for 'completed' too
-- (idempotent: NOT EXISTS + ON CONFLICT DO NOTHING), and the backfill
-- below repairs every admitted/completed enrollment that is missing
-- its mirrored courses, in the trigger's exact shape.
--
-- The backfill only adds rows for courses that are published + active
-- in lms_courses and linked to the student's program through
-- program_courses, so it can never point a student at an archived,
-- draft, or unlinked course.

CREATE OR REPLACE FUNCTION public.sync_active_program_enrollment_courses()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.user_id IS NULL OR NEW.program_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.enrollment_state, NEW.status) NOT IN ('active', 'completed') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.course_enrollments (
    student_id, course_id, status, progress, created_at, updated_at
  )
  SELECT NEW.user_id, c.id, 'active', '0', now(), now()
  FROM public.program_courses pc
  JOIN public.lms_courses c ON c.id = pc.course_id
  WHERE pc.program_id = NEW.program_id
    AND c.is_active = true
    AND c.status = 'published'
    AND NOT EXISTS (
      SELECT 1 FROM public.course_enrollments ce
      WHERE ce.student_id = NEW.user_id AND ce.course_id = c.id
    )
  ON CONFLICT (student_id, course_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

-- Idempotent backfill: mirror the program's live courses for every
-- active/completed program enrollment that is missing them.
INSERT INTO public.course_enrollments (
  student_id, course_id, status, progress, created_at, updated_at
)
SELECT pe.user_id, c.id, 'active', '0', now(), now()
FROM public.program_enrollments pe
JOIN public.program_courses pc ON pc.program_id = pe.program_id
JOIN public.lms_courses c ON c.id = pc.course_id
WHERE pe.user_id IS NOT NULL
  AND pe.program_id IS NOT NULL
  AND coalesce(pe.enrollment_state, pe.status) IN ('active', 'completed')
  AND pe.revoked_at IS NULL
  AND pe.cancelled_at IS NULL
  AND pe.suspended_at IS NULL
  AND pe.refunded_at IS NULL
  AND c.is_active = true
  AND c.status = 'published'
  AND NOT EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = pe.user_id AND ce.course_id = c.id
  )
ON CONFLICT (student_id, course_id) DO NOTHING;

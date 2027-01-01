-- Wrong-deny sweep, fix D4 (Dec 29, 2026): rpc_private
-- .course_pacing_start is canonical-first, but its canonical branch
-- (branch 1) matches public.program_enrollments on the DIRECT
-- course_id only - no program indirection. A learner whose canonical
-- enrollment reaches a paced course only indirectly - a program-only
-- row (course_id NULL), the course carrying the enrollment's
-- program_id, or a program_courses link - matches neither branch 1
-- nor the legacy fallback (branch 2's NOT EXISTS guard passes for
-- her, but she usually holds no legacy row), so the function returns
-- NULL, get_my_course_pacing raises COURSE_ENROLLMENT_REQUIRED, and
-- the paced-lesson policies deny her own course. Rebecca Sebree was
-- the live example: NULL for the Prestige Barber Course until her
-- enrollment was reshaped to name the course directly.
--
-- This migration restates the function from the TRUE live body -
-- Rio's verbatim pg_get_functiondef re-read of production on
-- Dec 29, 2026 (run twice, agreed). The earlier Q2 readback text of
-- this function was stale (it keyed branch 1 on the course's
-- program_id) and is NOT used anywhere here. Branch 1 and branch 2
-- below are token-identical to the live body; the only change is
-- the inserted branch 1b between them, which applies branch 1's own
-- rules - the same accepted status set, revoked_at IS NULL, the
-- same start-date chain, the same ORDER BY updated_at DESC LIMIT 1 -
-- to canonical rows that do NOT name the course directly
-- (course_id IS DISTINCT FROM p_course) whose program_id equals the
-- course's own program_id or is linked to the course through
-- program_courses.
--
-- Additive in effect: the coalesce order is unchanged for everyone
-- the function already serves - branch 1 still wins first, and
-- branch 2 still serves legacy-only learners - so already-served
-- pairs return the identical value (newly ineligible: zero, and no
-- start date changes). Rio's production census (Dec 29, 2026,
-- replicating both bodies over live data): of 182 indirect-only
-- candidate (learner, course) pairs, exactly 27 gain a pacing start
-- from branch 1b - 13 on the EPA Section 608 Technician
-- Certification course, 3 on the Prestige Barber Course, 3 on HVAC
-- Technician, Crystal Simms on 3 courses, Kimberly Pritchett, Alta
-- Jennings, Corienne Meid on 2 courses, and Dahja Poindexter.
-- Revoked and cancelled canonical enrollments stay NULL in every
-- branch.

CREATE OR REPLACE FUNCTION rpc_private.course_pacing_start(
  p_user uuid,
  p_course uuid
) RETURNS timestamp with time zone
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT CASE WHEN e.status IN ('active','enrolled','in_progress','confirmed','completed') AND e.revoked_at IS NULL
             THEN coalesce(e.training_start_date::timestamp AT TIME ZONE 'America/Indiana/Indianapolis', e.student_start_date, e.start_date, e.started_at, e.access_granted_at, e.enrolled_at, e.created_at) END
       FROM public.program_enrollments e
      WHERE (e.user_id = p_user OR e.student_id = p_user) AND e.course_id = p_course
      ORDER BY e.updated_at DESC LIMIT 1),
    (SELECT CASE WHEN e.status IN ('active','enrolled','in_progress','confirmed','completed') AND e.revoked_at IS NULL
             THEN coalesce(e.training_start_date::timestamp AT TIME ZONE 'America/Indiana/Indianapolis', e.student_start_date, e.start_date, e.started_at, e.access_granted_at, e.enrolled_at, e.created_at) END
       FROM public.program_enrollments e
      WHERE (e.user_id = p_user OR e.student_id = p_user)
        AND e.course_id IS DISTINCT FROM p_course
        AND (e.program_id = (SELECT c.program_id FROM public.courses c WHERE c.id = p_course)
             OR EXISTS (SELECT 1 FROM public.program_courses pc
                         WHERE pc.program_id = e.program_id AND pc.course_id = p_course))
      ORDER BY e.updated_at DESC LIMIT 1),
    (SELECT e.created_at FROM public.course_enrollments e
      WHERE e.student_id = p_user AND e.course_id = p_course
        AND e.status IN ('active','enrolled','in_progress','confirmed','completed') AND e.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.program_enrollments pe
                         WHERE pe.course_id = p_course AND (pe.user_id = p_user OR pe.student_id = p_user))
      ORDER BY e.created_at DESC LIMIT 1))
$$;

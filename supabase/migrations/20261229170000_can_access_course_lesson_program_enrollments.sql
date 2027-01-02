-- Repair 77bf21b0-d3d4-4b00-90df-4befb1940e7a (Dec 29, 2026): align the
-- learner-video RLS gate with the canonical enrollment resolution.
--
-- Root cause: private.can_access_course_lesson — the gate inside every
-- learner_video_progress and learner_video_notes policy — consulted only
-- the legacy enrollment tables (public.course_access and
-- public.course_enrollments). It never consulted
-- public.program_enrollments, the canonical table the rest of the
-- platform resolves enrollment from (lib/enrollment/resolve-course-
-- enrollment.ts, the video-playback-events route, the lesson completion
-- route, the watch-evidence rollup). A learner whose only enrollment is
-- a program_enrollments row failed the gate on the FIRST save to a new
-- lesson: the RLS INSERT policy's WITH CHECK denied the upsert,
-- PostgREST returned the error to the player, and the learner saw
-- "Playback progress could not be saved." Confirmed in production on
-- Dec 29, 2026 (Reese Ewing, Indiana Cosmetology License — Complete
-- Lesson Build, Lesson 5: zero course_access rows, no course_enrollments
-- row for the course, one active program_enrollments row; playback
-- events recorded normally while every durable save was denied).
--
-- This redefinition is ADDITIVE. The lesson-pair existence check, the
-- auth.uid() requirement, and both legacy branches are carried over
-- unchanged from the production body read back verbatim on Dec 29, 2026
-- (which matches supabase/migrations/20260827000001 modulo aliases).
-- The new third branch mirrors resolveCourseEnrollment: the learner is
-- matched by user_id OR student_id, revoked_at must be NULL, and the
-- course is matched directly by course_id or indirectly through the
-- enrollment's program (courses.program_id or a program_courses link).
-- The status set is the platform's accepted set — the same set the
-- video-playback-events route enforces on the resolver's result
-- (active / enrolled / in_progress / completed / confirmed) — so a
-- cancelled or revoked program enrollment still fails the gate. The
-- policies themselves are not touched.

CREATE OR REPLACE FUNCTION private.can_access_course_lesson(
  p_course_id uuid,
  p_lesson_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.course_lessons cl
      WHERE cl.id = p_lesson_id
        AND cl.course_id = p_course_id
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.course_access ca
        WHERE ca.user_id = auth.uid()
          AND ca.course_id = p_course_id
          AND (ca.expires_at IS NULL OR ca.expires_at > now())
      )
      OR EXISTS (
        SELECT 1
        FROM public.course_enrollments ce
        WHERE ce.student_id = auth.uid()
          AND ce.course_id = p_course_id
          AND lower(COALESCE(ce.status, 'active')) NOT IN ('cancelled', 'canceled', 'refunded', 'withdrawn')
      )
      OR EXISTS (
        SELECT 1
        FROM public.program_enrollments pe
        WHERE (pe.user_id = auth.uid() OR pe.student_id = auth.uid())
          AND pe.revoked_at IS NULL
          AND lower(COALESCE(pe.status, 'active')) IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
          AND (
            pe.course_id = p_course_id
            OR pe.program_id IN (
              SELECT c.program_id
              FROM public.courses c
              WHERE c.id = p_course_id
                AND c.program_id IS NOT NULL
            )
            OR pe.program_id IN (
              SELECT pc.program_id
              FROM public.program_courses pc
              WHERE pc.course_id = p_course_id
            )
          )
      )
    );
$$;

REVOKE ALL ON FUNCTION private.can_access_course_lesson(uuid, uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_course_lesson(uuid, uuid) TO authenticated;

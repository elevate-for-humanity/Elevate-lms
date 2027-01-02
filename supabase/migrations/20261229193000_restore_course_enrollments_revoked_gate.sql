-- Correction to 20261229170000 (Dec 29, 2026): restore the revoked_at
-- predicate the Reese gate fix dropped from the legacy branch.
--
-- Migration 20261229170000 re-created private.can_access_course_lesson
-- to add the canonical program_enrollments branch, and was verified as
-- additive against a TRANSCRIPTION of the production body. The
-- transcription — which matches the repo's founding definition
-- (20260827000001 / 20260827182044) — omitted a predicate production
-- actually carries: the pre-fix production body, read back verbatim
-- from pg_get_functiondef on Dec 29, 2026, requires
-- ce.revoked_at IS NULL in the course_enrollments branch, and renders
-- the caller as (select auth.uid()) throughout the legacy parts.
-- Production had drifted from the repo text, so the shipped migration
-- silently widened the legacy branch: a REVOKED course_enrollments row
-- with a non-cancelled status satisfies the gate under 20261229170000,
-- where production before the fix denied it.
--
-- This migration restores the legacy text exactly: the
-- course_enrollments branch regains ce.revoked_at IS NULL, and the
-- legacy parts regain the (select auth.uid()) form. The canonical
-- program_enrollments branch added by 20261229170000 is carried over
-- unchanged — it is correct as shipped. Net effect versus the pre-fix
-- production gate: eligibility grows ONLY by the canonical branch, as
-- authorized. The policies themselves are not touched.

CREATE OR REPLACE FUNCTION private.can_access_course_lesson(
  p_course_id uuid,
  p_lesson_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (select auth.uid()) IS NOT NULL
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
        WHERE ca.user_id = (select auth.uid())
          AND ca.course_id = p_course_id
          AND (ca.expires_at IS NULL OR ca.expires_at > now())
      )
      OR EXISTS (
        SELECT 1
        FROM public.course_enrollments ce
        WHERE ce.student_id = (select auth.uid())
          AND ce.course_id = p_course_id
          AND ce.revoked_at IS NULL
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

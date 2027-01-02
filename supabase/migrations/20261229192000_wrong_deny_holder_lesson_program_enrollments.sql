-- Wrong-deny sweep, fix D3 (Dec 29, 2026): the RESTRICTIVE policy
-- holder_lesson_enrollment_required on public.course_lessons decides
-- whether a program_holder may read a course's lessons. Its first two
-- branches serve assigned educators and program holders linked to the
-- lesson's program; its third branch passes every NON-holder. A
-- program_holder who is none of those must show an enrollment - and
-- that enrollment branch reads the legacy course_enrollments table
-- alone, never the canonical program_enrollments table. A
-- program_holder enrolled only through program_enrollments - the
-- platform's canonical enrollment - is therefore denied reads of
-- lessons in their own course.
--
-- The ALTER POLICY below carries the production expression over
-- unchanged - the educator, holder-program, NOT-holder, and legacy
-- enrollment branches are character-identical to the production text
-- recorded in
-- 20261228160500_record_course_lessons_production_definition.sql and
-- confirmed by Rio's Dec 29, 2026 production readback of pg_policies -
-- and appends ONE canonical OR-branch beside the legacy enrollment
-- branch, mirroring the platform resolver
-- (lib/enrollment/resolve-course-enrollment.ts) and instance #1
-- (20261229170000): program_enrollments matched by user_id OR
-- student_id, revoked_at IS NULL, the accepted status set
-- (active/enrolled/in_progress/completed/confirmed), the course
-- matched directly by course_id or indirectly through the
-- enrollment's program (courses.program_id or a program_courses link).
--
-- Additive only: eligibility after this migration is exactly the old
-- eligibility OR the canonical branch, so no user who could read
-- before loses access (newly ineligible: zero by construction) - in
-- particular every non-holder's pass through the NOT-holder branch is
-- untouched - and program_holders with no enrollment anywhere, and
-- revoked or cancelled-status canonical enrollments, are still
-- denied.

ALTER POLICY holder_lesson_enrollment_required ON public.course_lessons
USING (
  (
    rpc_private.assigned_educator_lesson_read(id)
    OR rpc_private.holder_program_lesson_read(id)
    OR (NOT (EXISTS (
      SELECT 1 FROM profiles
      WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))
    )))
    OR (EXISTS (
      SELECT 1 FROM course_enrollments e
      WHERE ((e.student_id = (SELECT auth.uid() AS uid))
        AND (e.course_id = course_lessons.course_id)
        AND (e.status = ANY (ARRAY['active'::text, 'enrolled'::text, 'in_progress'::text, 'completed'::text])))
    ))
    OR (EXISTS (
      SELECT 1 FROM public.program_enrollments pe
      WHERE ((pe.user_id = (SELECT auth.uid() AS uid) OR pe.student_id = (SELECT auth.uid() AS uid))
        AND pe.revoked_at IS NULL
        AND lower(COALESCE(pe.status, 'active')) IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
        AND (
          pe.course_id = course_lessons.course_id
          OR pe.program_id IN (
            SELECT c.program_id FROM public.courses c
            WHERE c.id = course_lessons.course_id AND c.program_id IS NOT NULL
          )
          OR pe.program_id IN (
            SELECT pc.program_id FROM public.program_courses pc
            WHERE pc.course_id = course_lessons.course_id
          )
        ))
    ))
  )
);

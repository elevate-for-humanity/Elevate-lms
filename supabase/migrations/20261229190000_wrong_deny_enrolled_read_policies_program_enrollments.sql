-- Wrong-deny sweep, fix D1 (Dec 29, 2026): the four enrolled-read RLS
-- policies below decided learner read access from the legacy
-- course_enrollments table alone, never consulting the canonical
-- program_enrollments table. A learner enrolled only through
-- program_enrollments - the platform's canonical enrollment - was
-- denied reads of their own course's flashcards, practice activities,
-- course module settings, and lesson learning objects. Confirmed live
-- examples (production reads, Dec 29, 2026): Reese Ewing (Indiana
-- Cosmetology License course) and Rebecca Sebree (Prestige Barber
-- Course), both canonical-only for those courses.
--
-- Each ALTER POLICY carries the production expression over unchanged -
-- the admin branch and the legacy course_enrollments branch are
-- character-identical to the production text recorded in
-- 20260819212904_harden_nha_self_paced_rls.sql (flashcards,
-- practice_activities, course_module_settings) and
-- 20260915095848_first_class_learning_objects.sql (lesson learning
-- objects, whose legacy branch deliberately has NO status filter and
-- keeps it) - and appends ONE canonical OR-branch mirroring the
-- platform resolver (lib/enrollment/resolve-course-enrollment.ts) and
-- instance #1 (20261229170000): program_enrollments matched by
-- user_id OR student_id, revoked_at IS NULL, the accepted status set
-- (active/enrolled/in_progress/completed/confirmed), the course
-- matched directly by course_id or indirectly through the enrollment's
-- program (courses.program_id or a program_courses link).
--
-- Additive only: eligibility after this migration is exactly the old
-- eligibility OR the canonical branch, so no learner who could read
-- before loses access (newly ineligible: zero by construction), and
-- learners with no enrollment anywhere, and revoked or
-- cancelled-status canonical enrollments, are still denied.

ALTER POLICY flashcards_enrolled_read ON public.flashcards
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = flashcards.course_id
      AND ce.status = 'active'
  )
  OR EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    WHERE (pe.user_id = auth.uid() OR pe.student_id = auth.uid())
      AND pe.revoked_at IS NULL
      AND lower(COALESCE(pe.status, 'active')) IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
      AND (
        pe.course_id = flashcards.course_id
        OR pe.program_id IN (
          SELECT c.program_id FROM public.courses c
          WHERE c.id = flashcards.course_id AND c.program_id IS NOT NULL
        )
        OR pe.program_id IN (
          SELECT pc.program_id FROM public.program_courses pc
          WHERE pc.course_id = flashcards.course_id
        )
      )
  )
);

ALTER POLICY practice_activities_enrolled_read ON public.practice_activities
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = practice_activities.course_id
      AND ce.status = 'active'
  )
  OR EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    WHERE (pe.user_id = auth.uid() OR pe.student_id = auth.uid())
      AND pe.revoked_at IS NULL
      AND lower(COALESCE(pe.status, 'active')) IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
      AND (
        pe.course_id = practice_activities.course_id
        OR pe.program_id IN (
          SELECT c.program_id FROM public.courses c
          WHERE c.id = practice_activities.course_id AND c.program_id IS NOT NULL
        )
        OR pe.program_id IN (
          SELECT pc.program_id FROM public.program_courses pc
          WHERE pc.course_id = practice_activities.course_id
        )
      )
  )
);

ALTER POLICY course_module_settings_enrolled_read ON public.course_module_settings
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = course_module_settings.course_id
      AND ce.status = 'active'
  )
  OR EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    WHERE (pe.user_id = auth.uid() OR pe.student_id = auth.uid())
      AND pe.revoked_at IS NULL
      AND lower(COALESCE(pe.status, 'active')) IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
      AND (
        pe.course_id = course_module_settings.course_id
        OR pe.program_id IN (
          SELECT c.program_id FROM public.courses c
          WHERE c.id = course_module_settings.course_id AND c.program_id IS NOT NULL
        )
        OR pe.program_id IN (
          SELECT pc.program_id FROM public.program_courses pc
          WHERE pc.course_id = course_module_settings.course_id
        )
      )
  )
);

ALTER POLICY "Enrolled learners can read lesson learning objects" ON public.lesson_learning_objects
USING (
  exists (
    select 1 from public.course_enrollments e
    where e.course_id = lesson_learning_objects.course_id and e.student_id = (select auth.uid())
  )
  or exists (
    select 1 from public.program_enrollments pe
    where (pe.user_id = (select auth.uid()) or pe.student_id = (select auth.uid()))
      and pe.revoked_at is null
      and lower(coalesce(pe.status, 'active')) in ('active', 'enrolled', 'in_progress', 'completed', 'confirmed')
      and (
        pe.course_id = lesson_learning_objects.course_id
        or pe.program_id in (
          select c.program_id from public.courses c
          where c.id = lesson_learning_objects.course_id and c.program_id is not null
        )
        or pe.program_id in (
          select pc.program_id from public.program_courses pc
          where pc.course_id = lesson_learning_objects.course_id
        )
      )
  )
);

-- Wrong-deny correction: restate the four D1 enrolled-read policies from the
-- VERBATIM production expressions (Rio's production readback Q3, Dec 29, 2026,
-- pg_policies, each query run twice, agreed).
--
-- Why this exists: migration 20261229190000 authored the legacy branch of
-- these four policies from the ledger-reconstruction file 20260819212904,
-- which spells the admin check public.is_admin() and calls auth.uid()
-- unwrapped. Production's stored expressions (Q3) spell the admin check
-- rpc_private.is_admin() and wrap the uid call as ( SELECT auth.uid() AS uid ).
-- This migration re-states the four policies so the legacy branch is
-- token-identical to production's pre-fix expression; the canonical
-- program_enrollments branch is unchanged from 20261229190000. The change
-- remains additive-only: legacy text preserved, canonical branch OR-ed in,
-- newly-ineligible zero by construction. If 20261229190000 has not yet been
-- applied anywhere, both migrations apply in version order and this one is
-- the final word; if it has, this corrects the spelling to production's.

alter policy flashcards_enrolled_read on public.flashcards
  using (
    (rpc_private.is_admin() OR (EXISTS ( SELECT 1
       FROM course_enrollments ce
      WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = flashcards.course_id) AND (ce.status = 'active'::text)))))
    OR (EXISTS ( SELECT 1
       FROM public.program_enrollments pe
      WHERE ((pe.user_id = auth.uid() OR pe.student_id = auth.uid()) AND pe.revoked_at IS NULL AND pe.status IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed') AND ((pe.course_id = flashcards.course_id) OR (pe.course_id IS NULL AND ((pe.program_id = ( SELECT c.program_id FROM public.courses c WHERE c.id = flashcards.course_id)) OR (EXISTS ( SELECT 1 FROM public.program_courses pc WHERE pc.program_id = pe.program_id AND pc.course_id = flashcards.course_id))))))))
  );

alter policy practice_activities_enrolled_read on public.practice_activities
  using (
    (rpc_private.is_admin() OR (EXISTS ( SELECT 1
       FROM course_enrollments ce
      WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = practice_activities.course_id) AND (ce.status = 'active'::text)))))
    OR (EXISTS ( SELECT 1
       FROM public.program_enrollments pe
      WHERE ((pe.user_id = auth.uid() OR pe.student_id = auth.uid()) AND pe.revoked_at IS NULL AND pe.status IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed') AND ((pe.course_id = practice_activities.course_id) OR (pe.course_id IS NULL AND ((pe.program_id = ( SELECT c.program_id FROM public.courses c WHERE c.id = practice_activities.course_id)) OR (EXISTS ( SELECT 1 FROM public.program_courses pc WHERE pc.program_id = pe.program_id AND pc.course_id = practice_activities.course_id))))))))
  );

alter policy course_module_settings_enrolled_read on public.course_module_settings
  using (
    (rpc_private.is_admin() OR (EXISTS ( SELECT 1
       FROM course_enrollments ce
      WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = course_module_settings.course_id) AND (ce.status = 'active'::text)))))
    OR (EXISTS ( SELECT 1
       FROM public.program_enrollments pe
      WHERE ((pe.user_id = auth.uid() OR pe.student_id = auth.uid()) AND pe.revoked_at IS NULL AND pe.status IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed') AND ((pe.course_id = course_module_settings.course_id) OR (pe.course_id IS NULL AND ((pe.program_id = ( SELECT c.program_id FROM public.courses c WHERE c.id = course_module_settings.course_id)) OR (EXISTS ( SELECT 1 FROM public.program_courses pc WHERE pc.program_id = pe.program_id AND pc.course_id = course_module_settings.course_id))))))))
  );

alter policy "Enrolled learners can read lesson learning objects" on public.lesson_learning_objects
  using (
    (EXISTS ( SELECT 1
       FROM course_enrollments e
      WHERE ((e.course_id = lesson_learning_objects.course_id) AND (e.student_id = ( SELECT auth.uid() AS uid)))))
    OR (EXISTS ( SELECT 1
       FROM public.program_enrollments pe
      WHERE ((pe.user_id = auth.uid() OR pe.student_id = auth.uid()) AND pe.revoked_at IS NULL AND pe.status IN ('active', 'enrolled', 'in_progress', 'completed', 'confirmed') AND ((pe.course_id = lesson_learning_objects.course_id) OR (pe.course_id IS NULL AND ((pe.program_id = ( SELECT c.program_id FROM public.courses c WHERE c.id = lesson_learning_objects.course_id)) OR (EXISTS ( SELECT 1 FROM public.program_courses pc WHERE pc.program_id = pe.program_id AND pc.course_id = lesson_learning_objects.course_id))))))))
  );

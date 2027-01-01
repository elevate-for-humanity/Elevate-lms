-- 20260819212904_harden_nha_self_paced_rls: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

BEGIN;

DROP POLICY IF EXISTS "Admins can manage flashcards" ON public.flashcards;
DROP POLICY IF EXISTS "Admins can manage practice activities" ON public.practice_activities;

DROP POLICY IF EXISTS flashcards_enrolled_read ON public.flashcards;
CREATE POLICY flashcards_enrolled_read ON public.flashcards
FOR SELECT TO authenticated
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = flashcards.course_id
      AND ce.status = 'active'
  )
);

DROP POLICY IF EXISTS flashcards_admin_all ON public.flashcards;
CREATE POLICY flashcards_admin_all ON public.flashcards
FOR ALL TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS practice_activities_enrolled_read ON public.practice_activities;
CREATE POLICY practice_activities_enrolled_read ON public.practice_activities
FOR SELECT TO authenticated
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = practice_activities.course_id
      AND ce.status = 'active'
  )
);

DROP POLICY IF EXISTS practice_activities_admin_all ON public.practice_activities;
CREATE POLICY practice_activities_admin_all ON public.practice_activities
FOR ALL TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS focused_reviews_own_select ON public.focused_reviews;
DROP POLICY IF EXISTS focused_reviews_own_insert ON public.focused_reviews;
DROP POLICY IF EXISTS focused_reviews_own_update ON public.focused_reviews;
CREATE POLICY focused_reviews_own_select ON public.focused_reviews
FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY focused_reviews_own_insert ON public.focused_reviews
FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY focused_reviews_own_update ON public.focused_reviews
FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.is_admin())
WITH CHECK (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS readiness_reports_admin_all ON public.readiness_reports;
CREATE POLICY readiness_reports_admin_all ON public.readiness_reports
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS course_module_settings_enrolled_read ON public.course_module_settings;
CREATE POLICY course_module_settings_enrolled_read ON public.course_module_settings
FOR SELECT TO authenticated
USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.course_enrollments ce
    WHERE ce.student_id = auth.uid()
      AND ce.course_id = course_module_settings.course_id
      AND ce.status = 'active'
  )
);
DROP POLICY IF EXISTS course_module_settings_admin_all ON public.course_module_settings;
CREATE POLICY course_module_settings_admin_all ON public.course_module_settings
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

COMMIT;

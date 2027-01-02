-- 20261031171249_holder_course_assignment_permissions: record of the migration applied to production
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

-- Holders may read/remove their own assignment, never repoint it to another
-- course, holder, or replacement syllabus. Platform admins retain management.
ALTER POLICY "holder own courses" ON public.program_holder_courses WITH CHECK (false);
-- A permissive organization/published policy must not let a holder fetch every
-- lesson body in a master course. Actual enrolled learning remains available.
CREATE POLICY holder_lesson_enrollment_required ON public.course_lessons
  AS RESTRICTIVE FOR SELECT TO authenticated USING (
    NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=(SELECT auth.uid()) AND role='program_holder')
    OR EXISTS (SELECT 1 FROM public.course_enrollments e WHERE e.student_id=(SELECT auth.uid())
      AND e.course_id=course_lessons.course_id AND e.status IN ('active','enrolled','in_progress','completed'))
  );

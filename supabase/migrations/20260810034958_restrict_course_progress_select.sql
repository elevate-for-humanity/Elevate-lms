-- 20260810034958_restrict_course_progress_select: record of the migration applied to production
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

DROP POLICY IF EXISTS "Allow authenticated read" ON public.course_progress;

DROP POLICY IF EXISTS "Assigned instructors can view course progress" ON public.course_progress;
CREATE POLICY "Assigned instructors can view course progress"
ON public.course_progress
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.instructor_assignments ia
    WHERE ia.instructor_id = auth.uid()
      AND ia.course_id = course_progress.course_id
      AND ia.active = true
  )
);

DROP POLICY IF EXISTS "Admins can view course progress" ON public.course_progress;
CREATE POLICY "Admins can view course progress"
ON public.course_progress
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'super_admin', 'staff')
  )
);

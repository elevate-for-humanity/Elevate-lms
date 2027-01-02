-- 20260822224013_harden_enrollment_apprenticeship_rls: record of the migration applied to production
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

-- Enforce tenant-aware authority on enrollment, apprenticeship, attendance,
-- and placement records while preserving owner/partner workflows.

-- program_enrollments -------------------------------------------------------
UPDATE public.program_enrollments pe
SET
  tenant_id = COALESCE(pe.tenant_id, p.tenant_id),
  organization_id = COALESCE(pe.organization_id, p.organization_id)
FROM public.profiles p
WHERE p.id = COALESCE(pe.user_id, pe.student_id)
  AND (pe.tenant_id IS NULL OR pe.organization_id IS NULL);

UPDATE public.program_enrollments pe
SET
  tenant_id = COALESCE(pe.tenant_id, pr.tenant_id),
  organization_id = COALESCE(pe.organization_id, pr.organization_id)
FROM public.programs pr
WHERE pr.id = pe.program_id
  AND (pe.tenant_id IS NULL OR pe.organization_id IS NULL);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.program_enrollments WHERE tenant_id IS NULL) THEN
    RAISE EXCEPTION 'Refusing tenant RLS cutover: program_enrollments still contains rows without tenant_id';
  END IF;
END
$$;

DROP POLICY IF EXISTS program_enrollments_admin_write ON public.program_enrollments;
DROP POLICY IF EXISTS program_enrollments_staff_read ON public.program_enrollments;
CREATE POLICY program_enrollments_admin_write ON public.program_enrollments
FOR ALL TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);
CREATE POLICY program_enrollments_staff_read ON public.program_enrollments
FOR SELECT TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (
    tenant_id = rpc_private.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = ANY (ARRAY['admin'::text,'staff'::text,'instructor'::text])
    )
  )
);

DROP POLICY IF EXISTS "Admins can manage placements" ON public.apprentice_placements;
DROP POLICY IF EXISTS "Admins can view all placements" ON public.apprentice_placements;
DROP POLICY IF EXISTS admin_bypass_select ON public.apprentice_placements;
DROP POLICY IF EXISTS admin_bypass_insert ON public.apprentice_placements;
DROP POLICY IF EXISTS admin_bypass_update ON public.apprentice_placements;
DROP POLICY IF EXISTS admin_bypass_delete ON public.apprentice_placements;
DROP POLICY IF EXISTS apprentice_placements_tenant_select ON public.apprentice_placements;
DROP POLICY IF EXISTS apprentice_placements_tenant_insert ON public.apprentice_placements;
DROP POLICY IF EXISTS apprentice_placements_tenant_update ON public.apprentice_placements;

DROP POLICY IF EXISTS admin_bypass_select ON public.attendance_hours;
DROP POLICY IF EXISTS admin_bypass_insert ON public.attendance_hours;
DROP POLICY IF EXISTS admin_bypass_update ON public.attendance_hours;
DROP POLICY IF EXISTS admin_bypass_delete ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_tenant_select ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_tenant_insert ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_tenant_update ON public.attendance_hours;
DROP POLICY IF EXISTS hours_admin_delete ON public.attendance_hours;
DROP POLICY IF EXISTS hours_admin_update ON public.attendance_hours;
DROP POLICY IF EXISTS hours_instructor_insert ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_user_read ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_staff_select ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_staff_insert ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_staff_update ON public.attendance_hours;
DROP POLICY IF EXISTS attendance_hours_admin_delete ON public.attendance_hours;

CREATE POLICY attendance_hours_user_read ON public.attendance_hours
FOR SELECT TO authenticated
USING (user_id = auth.uid());

CREATE POLICY attendance_hours_staff_select ON public.attendance_hours
FOR SELECT TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (
    tenant_id = rpc_private.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = ANY (ARRAY['admin'::text,'staff'::text,'instructor'::text])
    )
  )
);

CREATE POLICY attendance_hours_staff_insert ON public.attendance_hours
FOR INSERT TO authenticated
WITH CHECK (
  rpc_private.is_super_admin()
  OR (
    tenant_id = rpc_private.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = ANY (ARRAY['admin'::text,'staff'::text,'instructor'::text])
    )
  )
);

CREATE POLICY attendance_hours_staff_update ON public.attendance_hours
FOR UPDATE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (
    tenant_id = rpc_private.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = ANY (ARRAY['admin'::text,'staff'::text,'instructor'::text])
    )
  )
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (
    tenant_id = rpc_private.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = ANY (ARRAY['admin'::text,'staff'::text,'instructor'::text])
    )
  )
);

CREATE POLICY attendance_hours_admin_delete ON public.attendance_hours
FOR DELETE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

DROP POLICY IF EXISTS "Users can view own job placements" ON public.job_placements;
DROP POLICY IF EXISTS admin_all ON public.job_placements;
DROP POLICY IF EXISTS admin_bypass_select ON public.job_placements;
DROP POLICY IF EXISTS admin_bypass_insert ON public.job_placements;
DROP POLICY IF EXISTS admin_bypass_update ON public.job_placements;
DROP POLICY IF EXISTS admin_bypass_delete ON public.job_placements;
DROP POLICY IF EXISTS job_placements_select ON public.job_placements;
DROP POLICY IF EXISTS job_placements_insert ON public.job_placements;
DROP POLICY IF EXISTS job_placements_update ON public.job_placements;
DROP POLICY IF EXISTS job_placements_admin_all ON public.job_placements;
CREATE POLICY job_placements_admin_all ON public.job_placements
FOR ALL TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

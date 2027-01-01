-- 20260822224606_harden_course_enrollment_authority: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.set_program_enrollment_tenant_context()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_profile_tenant uuid;
  v_program_tenant uuid;
BEGIN
  IF COALESCE(NEW.user_id, NEW.student_id) IS NOT NULL THEN
    SELECT p.tenant_id INTO v_profile_tenant
    FROM public.profiles p
    WHERE p.id = COALESCE(NEW.user_id, NEW.student_id)
    LIMIT 1;
  END IF;
  IF NEW.program_id IS NOT NULL THEN
    SELECT p.tenant_id INTO v_program_tenant
    FROM public.programs p
    WHERE p.id = NEW.program_id
    LIMIT 1;
  END IF;
  NEW.tenant_id := COALESCE(NEW.tenant_id, v_profile_tenant, v_program_tenant);
  IF NEW.tenant_id IS NULL THEN
    RAISE EXCEPTION 'PROGRAM_ENROLLMENT_TENANT_REQUIRED: cannot resolve tenant ownership' USING ERRCODE = '23502';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_program_enrollment_tenant_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_program_enrollment_tenant_context() TO service_role;
DROP TRIGGER IF EXISTS trg_set_program_enrollment_tenant_context ON public.program_enrollments;
CREATE TRIGGER trg_set_program_enrollment_tenant_context
BEFORE INSERT OR UPDATE OF user_id, student_id, program_id, tenant_id
ON public.program_enrollments
FOR EACH ROW EXECUTE FUNCTION public.set_program_enrollment_tenant_context();
DROP POLICY IF EXISTS admin_all ON public.course_enrollments;
DROP POLICY IF EXISTS user_own ON public.course_enrollments;
DROP POLICY IF EXISTS course_enrollments_admin_all ON public.course_enrollments;
DROP POLICY IF EXISTS course_enrollments_staff_read ON public.course_enrollments;
DROP POLICY IF EXISTS course_enrollments_user_read_own ON public.course_enrollments;
DROP POLICY IF EXISTS require_privileged_aal2 ON public.course_enrollments;
CREATE POLICY course_enrollments_user_read_own ON public.course_enrollments FOR SELECT TO authenticated USING (student_id = auth.uid());
CREATE POLICY course_enrollments_admin_all ON public.course_enrollments FOR ALL TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = course_enrollments.student_id AND subject.tenant_id = rpc_private.get_current_tenant_id()))) WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = course_enrollments.student_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
CREATE POLICY course_enrollments_staff_read ON public.course_enrollments FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.profiles caller JOIN public.profiles subject ON subject.id = course_enrollments.student_id WHERE caller.id = auth.uid() AND caller.role = 'staff' AND caller.tenant_id = rpc_private.get_current_tenant_id() AND subject.tenant_id = rpc_private.get_current_tenant_id()));
CREATE POLICY require_privileged_aal2 ON public.course_enrollments AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied())) WITH CHECK ((SELECT security_private.privileged_session_mfa_satisfied()));

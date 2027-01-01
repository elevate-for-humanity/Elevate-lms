-- 20260822225632_harden_scorm_rls: record of the migration applied to production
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

DROP POLICY IF EXISTS auth_read_scorm_enrollments ON public.scorm_enrollments;
DROP POLICY IF EXISTS admin_bypass_select ON public.scorm_enrollments;
DROP POLICY IF EXISTS admin_bypass_insert ON public.scorm_enrollments;
DROP POLICY IF EXISTS admin_bypass_update ON public.scorm_enrollments;
DROP POLICY IF EXISTS admin_bypass_delete ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_admin ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_view ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_insert ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_update ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_owner_select ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_owner_insert ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_owner_update ON public.scorm_enrollments;
DROP POLICY IF EXISTS scorm_enrollments_admin_all ON public.scorm_enrollments;
DROP POLICY IF EXISTS require_privileged_aal2 ON public.scorm_enrollments;
CREATE POLICY scorm_enrollments_owner_select ON public.scorm_enrollments FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY scorm_enrollments_owner_insert ON public.scorm_enrollments FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY scorm_enrollments_owner_update ON public.scorm_enrollments FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY scorm_enrollments_admin_all ON public.scorm_enrollments FOR ALL TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id=scorm_enrollments.user_id AND subject.tenant_id=rpc_private.get_current_tenant_id()))) WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id=scorm_enrollments.user_id AND subject.tenant_id=rpc_private.get_current_tenant_id())));
CREATE POLICY require_privileged_aal2 ON public.scorm_enrollments AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied())) WITH CHECK ((SELECT security_private.privileged_session_mfa_satisfied()));
DROP POLICY IF EXISTS auth_read_scorm_tracking ON public.scorm_tracking;
DROP POLICY IF EXISTS admin_bypass_select ON public.scorm_tracking;
DROP POLICY IF EXISTS admin_bypass_insert ON public.scorm_tracking;
DROP POLICY IF EXISTS admin_bypass_update ON public.scorm_tracking;
DROP POLICY IF EXISTS admin_bypass_delete ON public.scorm_tracking;
DROP POLICY IF EXISTS admins_only ON public.scorm_tracking;
DROP POLICY IF EXISTS scorm_tracking_owner_select ON public.scorm_tracking;
DROP POLICY IF EXISTS scorm_tracking_owner_insert ON public.scorm_tracking;
DROP POLICY IF EXISTS scorm_tracking_admin_all ON public.scorm_tracking;
DROP POLICY IF EXISTS require_privileged_aal2 ON public.scorm_tracking;
CREATE POLICY scorm_tracking_owner_select ON public.scorm_tracking FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.scorm_enrollments se WHERE se.id=scorm_tracking.scorm_enrollment_id AND se.user_id=auth.uid()));
CREATE POLICY scorm_tracking_owner_insert ON public.scorm_tracking FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.scorm_enrollments se WHERE se.id=scorm_tracking.scorm_enrollment_id AND se.user_id=auth.uid()));
CREATE POLICY scorm_tracking_admin_all ON public.scorm_tracking FOR ALL TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.scorm_enrollments se JOIN public.profiles subject ON subject.id=se.user_id WHERE se.id=scorm_tracking.scorm_enrollment_id AND subject.tenant_id=rpc_private.get_current_tenant_id()))) WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.scorm_enrollments se JOIN public.profiles subject ON subject.id=se.user_id WHERE se.id=scorm_tracking.scorm_enrollment_id AND subject.tenant_id=rpc_private.get_current_tenant_id())));
CREATE POLICY require_privileged_aal2 ON public.scorm_tracking AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied())) WITH CHECK ((SELECT security_private.privileged_session_mfa_satisfied()));

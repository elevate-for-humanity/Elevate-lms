-- 20260812141015_security_hardening_rpc_storage_rls_20260812: record of the migration applied to production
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

-- Elevate for Humanity Supabase production hardening
-- Non-destructive: no table/bucket/data deletion and no migration-history rewriting.

-- 1) Remove anonymous execution from privileged/mutating SECURITY DEFINER RPCs.
REVOKE EXECUTE ON FUNCTION public.advance_enrollment_state(uuid,text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.approve_barber_practical(uuid,uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_ai_memory() FROM anon;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_idempotency_keys() FROM anon;
REVOKE EXECUTE ON FUNCTION public.decrement_license_usage(uuid,uuid,uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.enroll_application(uuid,uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.enroll_application(uuid,uuid,text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.generate_enrollment_steps(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.increment_license_usage(uuid,uuid,uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.provision_additional_program(uuid,uuid,uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.update_enrollment_progress_manual(uuid,uuid,integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.verify_enrollment_complete(uuid) FROM anon;

-- Trigger-only/internal functions should never be callable by anonymous clients.
REVOKE EXECUTE ON FUNCTION public.audit_admin_lesson_progress_override() FROM anon;
REVOKE EXECUTE ON FUNCTION public.audit_enrollment_insert() FROM anon;
REVOKE EXECUTE ON FUNCTION public.audit_profile_role_change() FROM anon;
REVOKE EXECUTE ON FUNCTION public.auto_enroll_course_from_program() FROM anon;
REVOKE EXECUTE ON FUNCTION public.block_direct_enrollment_insert() FROM anon;
REVOKE EXECUTE ON FUNCTION public.check_enrollment_duplicates() FROM anon;
REVOKE EXECUTE ON FUNCTION public.gamify_program_enrollment() FROM anon;
REVOKE EXECUTE ON FUNCTION public.link_staged_transfer_hours_evidence() FROM anon;
REVOKE EXECUTE ON FUNCTION public.notify_enrollment_created() FROM anon;
REVOKE EXECUTE ON FUNCTION public.sync_enrollment_progress_on_lesson_complete() FROM anon;
REVOKE EXECUTE ON FUNCTION public.trigger_enrollment_email() FROM anon;
REVOKE EXECUTE ON FUNCTION public.trigger_hsi_enrollment() FROM anon;

-- Role helper RPCs remain usable by authenticated RLS/policies, but not anonymous callers.
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_admin_role() FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_platform_admin() FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_my_role() FROM anon;

-- Harden search_path for core authorization helpers.
ALTER FUNCTION public.is_admin() SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.is_admin_role() SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.is_platform_admin() SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.get_my_role() SET search_path = pg_catalog, public, auth;

-- 2) Fix misleading/over-broad contracts policies: these are admin-only.
DROP POLICY IF EXISTS "Admins can read contracts" ON storage.objects;
DROP POLICY IF EXISTS "Admins can upload contracts" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete contracts" ON storage.objects;

CREATE POLICY "Admins can read contracts"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'contracts' AND public.is_admin());

CREATE POLICY "Admins can upload contracts"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'contracts' AND public.is_admin());

CREATE POLICY "Admins can delete contracts"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'contracts' AND public.is_admin());

-- 3) Restrict curriculum and SCORM writes to trusted content roles.
DROP POLICY IF EXISTS "Authenticated users can delete curriculum" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload curriculum" ON storage.objects;
CREATE POLICY "Trusted roles can delete curriculum"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'curriculum' AND
  EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','super_admin','program_holder'))
);
CREATE POLICY "Trusted roles can upload curriculum"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'curriculum' AND
  EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','super_admin','program_holder'))
);

DROP POLICY IF EXISTS "Authenticated users can upload scorm packages" ON storage.objects;
CREATE POLICY "Trusted roles can upload scorm packages"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'scorm-packages' AND
  EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','super_admin','program_holder'))
);

-- 4) Provide explicit admin access to RLS-enabled operational tables that had no policies.
DROP POLICY IF EXISTS "Admins manage host shop attendance records" ON public.host_shop_attendance_records;
CREATE POLICY "Admins manage host shop attendance records"
ON public.host_shop_attendance_records FOR ALL TO authenticated
USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins manage tenant site events" ON public.tenant_site_events;
CREATE POLICY "Admins manage tenant site events"
ON public.tenant_site_events FOR ALL TO authenticated
USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins manage workone progress updates" ON public.workone_progress_updates;
CREATE POLICY "Admins manage workone progress updates"
ON public.workone_progress_updates FOR ALL TO authenticated
USING (public.is_admin()) WITH CHECK (public.is_admin());

-- test_user_id intentionally remains deny-all under RLS pending deletion/reference audit.;

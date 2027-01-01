-- 20260812141128_security_hardening_rpc_acl_public_revoke_20260812: record of the migration applied to production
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

-- Correct inherited PUBLIC EXECUTE grants on privileged SECURITY DEFINER functions.

-- Authenticated application mutations: no PUBLIC/anon execution.
REVOKE EXECUTE ON FUNCTION public.advance_enrollment_state(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_enrollment_state(uuid,text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.approve_barber_practical(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_barber_practical(uuid,uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.decrement_license_usage(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decrement_license_usage(uuid,uuid,uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.enroll_application(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enroll_application(uuid,uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.enroll_application(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enroll_application(uuid,uuid,text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.generate_enrollment_steps(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_enrollment_steps(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.increment_license_usage(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_license_usage(uuid,uuid,uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.provision_additional_program(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.provision_additional_program(uuid,uuid,uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.update_enrollment_progress_manual(uuid,uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_enrollment_progress_manual(uuid,uuid,integer) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.verify_enrollment_complete(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_enrollment_complete(uuid) TO authenticated, service_role;

-- Authorization helpers: only authenticated/service backends need direct execution.
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.is_admin_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_role() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.get_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated, service_role;

-- Internal maintenance / trigger functions: no direct client execution.
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_ai_memory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_ai_memory() TO service_role;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_idempotency_keys() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_idempotency_keys() TO service_role;

REVOKE EXECUTE ON FUNCTION public.audit_admin_lesson_progress_override() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_admin_lesson_progress_override() TO service_role;
REVOKE EXECUTE ON FUNCTION public.audit_enrollment_insert() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_enrollment_insert() TO service_role;
REVOKE EXECUTE ON FUNCTION public.audit_profile_role_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_profile_role_change() TO service_role;
REVOKE EXECUTE ON FUNCTION public.auto_enroll_course_from_program() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_enroll_course_from_program() TO service_role;
REVOKE EXECUTE ON FUNCTION public.block_direct_enrollment_insert() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.block_direct_enrollment_insert() TO service_role;
REVOKE EXECUTE ON FUNCTION public.check_enrollment_duplicates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_enrollment_duplicates() TO service_role;
REVOKE EXECUTE ON FUNCTION public.gamify_program_enrollment() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gamify_program_enrollment() TO service_role;
REVOKE EXECUTE ON FUNCTION public.link_staged_transfer_hours_evidence() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_staged_transfer_hours_evidence() TO service_role;
REVOKE EXECUTE ON FUNCTION public.notify_enrollment_created() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_enrollment_created() TO service_role;
REVOKE EXECUTE ON FUNCTION public.sync_enrollment_progress_on_lesson_complete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_enrollment_progress_on_lesson_complete() TO service_role;
REVOKE EXECUTE ON FUNCTION public.trigger_enrollment_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_enrollment_email() TO service_role;
REVOKE EXECUTE ON FUNCTION public.trigger_hsi_enrollment() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_hsi_enrollment() TO service_role;

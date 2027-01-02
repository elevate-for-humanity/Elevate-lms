-- 20260819114409_enterprise_p0_rpc_privilege_hardening_20260819: record of the migration applied to production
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

-- Enterprise P0 RPC privilege hardening.
-- Mutating SECURITY DEFINER functions with server/trigger-owned execution must not be callable directly by arbitrary authenticated clients.

REVOKE ALL ON FUNCTION public.enroll_application(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_application(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.enroll_application(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_application(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.update_enrollment_progress_manual(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_enrollment_progress_manual(uuid, uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.issue_program_completion_certificate_if_eligible(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_program_completion_certificate_if_eligible(uuid, uuid) TO service_role;

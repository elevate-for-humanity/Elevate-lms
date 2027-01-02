-- 20260807093727_restrict_privileged_control_functions: record of the migration applied to production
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

REVOKE ALL ON FUNCTION public.get_platform_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_platform_secret(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decrypt_ssn(bytea, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promote_to_super_admin(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.query_json(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.devstudio_append_log(uuid, text[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_platform_secret(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_platform_secret(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.decrypt_ssn(bytea, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promote_to_super_admin(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.query_json(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.devstudio_append_log(uuid, text[]) TO service_role;

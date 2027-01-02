-- 20260819124417_enterprise_mutation_boundary_hardening: record of the migration applied to production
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

REVOKE ALL ON FUNCTION public.auto_clock_out_if_needed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_clock_out_if_needed(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.update_geofence_state(uuid, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_geofence_state(uuid, numeric, numeric) TO service_role;

REVOKE ALL ON FUNCTION public.revoke_application_access_atomic(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_application_access_atomic(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.publish_course(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_course(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.record_checkpoint_attempt(uuid, uuid, integer, integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_checkpoint_attempt(uuid, uuid, integer, integer, integer, jsonb) TO service_role;

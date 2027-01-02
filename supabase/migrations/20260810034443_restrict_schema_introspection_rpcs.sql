-- 20260810034443_restrict_schema_introspection_rpcs: record of the migration applied to production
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

REVOKE EXECUTE ON FUNCTION public.get_table_columns(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_table_columns(text[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_table_indexes(text[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_table_policies(text[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_view_def(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_table_columns(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_table_columns(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_table_indexes(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_table_policies(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_view_def(text) TO service_role;
ALTER FUNCTION public.get_table_columns(text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_table_columns(text[]) SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_table_indexes(text[]) SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_table_policies(text[]) SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_view_def(text) SET search_path = pg_catalog, public;

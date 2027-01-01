-- 20260820030718_optimize_privileged_aal2_rls_initplan_20260820: record of the migration applied to production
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

DO $policies$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname = 'require_privileged_aal2'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS require_privileged_aal2 ON public.%I', r.tablename);
    EXECUTE format(
      'CREATE POLICY require_privileged_aal2 ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied())) WITH CHECK ((SELECT security_private.privileged_session_mfa_satisfied()))',
      r.tablename
    );
  END LOOP;
END
$policies$;

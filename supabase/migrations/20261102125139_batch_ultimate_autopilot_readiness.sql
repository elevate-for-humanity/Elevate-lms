-- 20261102125139_batch_ultimate_autopilot_readiness: record of the migration applied to production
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

-- Evaluate the exact claim predicate in one database request, not one network
-- round trip for each queued job. Actual claims still recheck ownership.
CREATE OR REPLACE FUNCTION public.ultimate_autopilot_ready_jobs(p_jobs uuid[])
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF coalesce(cardinality(p_jobs),0)>1000 THEN RAISE EXCEPTION 'ULTIMATE_READINESS_BATCH_TOO_LARGE'; END IF;
 RETURN QUERY SELECT j.id FROM public.ultimate_build_jobs j
 WHERE j.id=ANY(p_jobs) AND public.ultimate_autopilot_job_ready(j.id)
 ORDER BY array_position(p_jobs,j.id);
END $$;
REVOKE ALL ON FUNCTION public.ultimate_autopilot_ready_jobs(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ultimate_autopilot_ready_jobs(uuid[]) TO service_role;
NOTIFY pgrst, 'reload schema';

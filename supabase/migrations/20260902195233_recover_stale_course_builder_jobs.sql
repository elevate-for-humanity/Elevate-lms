-- 20260902195233_recover_stale_course_builder_jobs: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.claim_devstudio_course_job(p_worker_id text)
RETURNS SETOF public.devstudio_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  UPDATE public.devstudio_jobs SET status = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END, stage = 'error', error = 'Worker lease expired before completion', run_at = now(), finished_at = CASE WHEN attempts < max_attempts THEN NULL ELSE now() END, locked_at = NULL, locked_by = NULL, updated_at = now() WHERE tool_name = 'build_course' AND status = 'running' AND locked_at < now() - interval '20 minutes';
  SELECT id INTO v_id FROM public.devstudio_jobs WHERE tool_name = 'build_course' AND status = 'queued' AND run_at <= now() ORDER BY run_at, started_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.devstudio_jobs SET status = 'running', stage = 'init', progress = GREATEST(progress, 1), attempts = attempts + 1, locked_at = now(), locked_by = p_worker_id, error = NULL, updated_at = now() WHERE id = v_id RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_devstudio_course_job(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_devstudio_course_job(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_devstudio_course_job(text) TO service_role;

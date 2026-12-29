-- 20260902180723_durable_course_builder_jobs: record of the migration applied to production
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

ALTER TABLE public.devstudio_jobs DROP CONSTRAINT IF EXISTS devstudio_jobs_status_check;
ALTER TABLE public.devstudio_jobs
  ADD COLUMN IF NOT EXISTS stage text,
  ADD COLUMN IF NOT EXISTS progress integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS result jsonb,
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS run_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_by text,
  ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.devstudio_jobs ADD CONSTRAINT devstudio_jobs_status_check CHECK (status IN ('queued','running','completed','failed','cancelled'));
ALTER TABLE public.devstudio_jobs ADD CONSTRAINT devstudio_jobs_progress_check CHECK (progress BETWEEN 0 AND 100);
CREATE UNIQUE INDEX IF NOT EXISTS devstudio_jobs_idempotency_active_idx ON public.devstudio_jobs (idempotency_key) WHERE idempotency_key IS NOT NULL AND status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS devstudio_jobs_claim_idx ON public.devstudio_jobs (run_at, started_at) WHERE status = 'queued';
CREATE OR REPLACE FUNCTION public.claim_devstudio_course_job(p_worker_id text)
RETURNS SETOF public.devstudio_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.devstudio_jobs WHERE tool_name = 'build_course' AND status = 'queued' AND run_at <= now() ORDER BY run_at, started_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.devstudio_jobs SET status = 'running', stage = 'init', progress = GREATEST(progress, 1), attempts = attempts + 1, locked_at = now(), locked_by = p_worker_id, updated_at = now() WHERE id = v_id RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_devstudio_course_job(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_devstudio_course_job(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_devstudio_course_job(text) TO service_role;

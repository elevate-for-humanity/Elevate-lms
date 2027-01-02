-- 20260910080954_restore_runtime_rpc_contracts: record of the migration applied to production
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

ALTER TABLE public.provisioning_jobs
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

ALTER TABLE public.provisioning_jobs ALTER COLUMN status SET DEFAULT 'queued';
UPDATE public.provisioning_jobs
SET status = 'queued'
WHERE status = 'active' AND job_type IS NOT NULL;

CREATE OR REPLACE FUNCTION public.claim_provisioning_jobs(p_limit integer DEFAULT 25)
RETURNS SETOF public.provisioning_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'p_limit must be between 1 and 100';
  END IF;

  RETURN QUERY
  WITH claimed AS (
    SELECT id
    FROM public.provisioning_jobs
    WHERE status = 'queued' AND COALESCE(run_at, now()) <= now()
    ORDER BY COALESCE(run_at, created_at), created_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.provisioning_jobs jobs
  SET status = 'processing',
      attempts = jobs.attempts + 1,
      started_at = now(),
      updated_at = now()
  FROM claimed
  WHERE jobs.id = claimed.id
  RETURNING jobs.*;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_provisioning_job(
  p_job_id uuid,
  p_success boolean,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected integer;
BEGIN
  UPDATE public.provisioning_jobs
  SET status = CASE
        WHEN p_success THEN 'completed'
        WHEN attempts >= max_attempts THEN 'dead'
        ELSE 'queued'
      END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(p_error, 4000) END,
      completed_at = CASE WHEN p_success THEN now() ELSE NULL END,
      started_at = NULL,
      run_at = CASE WHEN p_success OR attempts >= max_attempts THEN run_at ELSE now() + interval '5 minutes' END,
      updated_at = now()
  WHERE id = p_job_id AND status = 'processing';
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.retry_dead_letter_job(
  p_job_id uuid,
  p_admin_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected integer;
BEGIN
  IF p_admin_user_id IS DISTINCT FROM auth.uid()
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = auth.uid() AND role IN ('admin', 'super_admin')
     ) THEN
    RAISE EXCEPTION 'admin authorization required';
  END IF;

  UPDATE public.provisioning_jobs
  SET status = 'queued', attempts = 0, last_error = NULL,
      started_at = NULL, completed_at = NULL, run_at = now(), updated_at = now()
  WHERE id = p_job_id AND status = 'dead';
  GET DIAGNOSTICS affected = ROW_COUNT;

  IF affected = 1 THEN
    INSERT INTO public.audit_logs(action, actor_id, target_type, target_id, metadata)
    VALUES ('admin:provisioning-job:retry', p_admin_user_id, 'provisioning_jobs', p_job_id::text,
            jsonb_build_object('transactional', true));
  END IF;
  RETURN affected = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_org_invite_by_token(p_token text)
RETURNS TABLE(
  id uuid,
  organization_id uuid,
  organization_name text,
  inviter_name text,
  email text,
  role text,
  expires_at timestamptz,
  accepted_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT invite.id, invite.organization_id, organization.name,
         creator.full_name, invite.email, invite.role,
         invite.expires_at, invite.accepted_at
  FROM public.org_invites invite
  JOIN public.organizations organization ON organization.id = invite.organization_id
  LEFT JOIN public.profiles creator ON creator.id = invite.created_by
  WHERE invite.token = p_token
    AND invite.expires_at > now()
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.increment_search_count(search_query text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.search_logs(user_id, action, query, results_count, details)
  SELECT auth.uid(), 'global_search', left(search_query, 500), 0, '{}'::jsonb
  WHERE auth.uid() IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.log_admin_access(
  p_target_tenant_id uuid,
  p_action text,
  p_table_accessed text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'admin authorization required';
  END IF;

  INSERT INTO public.audit_logs(
    action, actor_id, target_type, target_id, metadata, tenant_id
  ) VALUES (
    p_action, auth.uid(), p_table_accessed, p_target_tenant_id::text,
    jsonb_build_object('reason', p_reason, 'cross_tenant', true),
    p_target_tenant_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_provisioning_jobs(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_provisioning_job(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.retry_dead_letter_job(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_org_invite_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_search_count(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_admin_access(uuid, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.claim_provisioning_jobs(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_provisioning_job(uuid, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.retry_dead_letter_job(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_org_invite_by_token(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_search_count(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.log_admin_access(uuid, text, text, text) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_provisioning_jobs_claim
  ON public.provisioning_jobs(status, run_at, created_at)
  WHERE status = 'queued';

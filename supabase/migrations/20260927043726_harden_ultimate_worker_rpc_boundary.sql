-- 20260927043726_harden_ultimate_worker_rpc_boundary: record of the migration applied to production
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


CREATE OR REPLACE FUNCTION public.claim_ultimate_build_job(p_worker text,p_lease_seconds integer DEFAULT 300)
RETURNS SETOF public.ultimate_build_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_id uuid;
BEGIN
  UPDATE public.ultimate_build_jobs
  SET status='queued',lease_owner=null,lease_expires_at=null,updated_at=now()
  WHERE status='running' AND lease_expires_at < now() AND attempts < max_attempts;

  UPDATE public.ultimate_build_jobs
  SET status='failed',last_error=coalesce(last_error,'lease expired after retry limit'),updated_at=now()
  WHERE status='running' AND lease_expires_at < now() AND attempts >= max_attempts;

  SELECT id INTO v_id
  FROM public.ultimate_build_jobs
  WHERE status='queued' AND available_at<=now() AND attempts<max_attempts
  ORDER BY priority ASC,created_at ASC
  FOR UPDATE SKIP LOCKED LIMIT 1;

  IF v_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
  UPDATE public.ultimate_build_jobs
  SET status='running',attempts=attempts+1,lease_owner=p_worker,heartbeat_at=now(),
      lease_expires_at=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
  WHERE id=v_id
  RETURNING *;
END $$;

CREATE OR REPLACE FUNCTION public.heartbeat_ultimate_build_job(p_job uuid,p_worker text,p_lease_seconds integer DEFAULT 300)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.ultimate_build_jobs
  SET heartbeat_at=now(),lease_expires_at=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
  WHERE id=p_job AND status='running' AND lease_owner=p_worker;
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.claim_ultimate_build_job(text,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.heartbeat_ultimate_build_job(uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ultimate_build_job(text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.heartbeat_ultimate_build_job(uuid,text,integer) TO service_role;

-- 20261106035737_owner_authorized_guarded_course_recovery_20261106: record of the migration applied to production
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


CREATE SCHEMA IF NOT EXISTS course_recovery;
REVOKE ALL ON SCHEMA course_recovery FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION course_recovery.recover_eligible(p_limit integer DEFAULT 25)
RETURNS TABLE(job_id uuid, recovery_action text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $body$
DECLARE
  candidate record;
  remaining integer;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'COURSE_RECOVERY_OPERATOR_REQUIRED';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'COURSE_RECOVERY_INVALID_BATCH';
  END IF;
  remaining := p_limit;

  -- Grant at most one additional recorded attempt for demonstrably transient
  -- infrastructure failures on active, unpaused, nonarchived builds.
  -- Do not clear the error, attempts, execution generation, or history.
  FOR candidate IN
    SELECT j.id, j.execution_generation
    FROM public.ultimate_build_jobs j
    JOIN public.ultimate_course_builds b ON b.id=j.build_id
    JOIN public.courses c ON c.id=b.course_id
    WHERE j.status='failed'
      AND b.status IN ('running','queued')
      AND b.profile->>'ownerPaused' IS DISTINCT FROM 'true'
      AND c.status::text <> 'archived'
      AND j.external_execution_id IS NULL
      AND (j.lease_expires_at IS NULL OR j.lease_expires_at < clock_timestamp())
      AND coalesce((j.monitor->>'ownerAuthorizedRecoveryCount')::integer,0)=0
      AND j.attempts < 6
      AND coalesce(j.last_error,'') ~* '(lease expired after retry limit|(^|[^0-9])HTTP 429([^0-9]|$)|connection reset|temporary network timeout)'
    ORDER BY j.updated_at ASC,j.id ASC
    FOR UPDATE OF j SKIP LOCKED
    LIMIT p_limit
  LOOP
    UPDATE public.ultimate_build_jobs j
    SET status='queued',
        max_attempts=greatest(j.max_attempts,j.attempts+1),
        available_at=clock_timestamp(),
        lease_owner=NULL, lease_expires_at=NULL, heartbeat_at=NULL,
        monitor=jsonb_set(coalesce(j.monitor,'{}'::jsonb),
           '{ownerAuthorizedRecoveryCount}','1'::jsonb,true),
        updated_at=clock_timestamp()
    WHERE j.id=candidate.id AND j.status='failed';
    INSERT INTO public.ultimate_job_attempt_history
      (job_id,execution_generation,worker_id,event_type,details)
    VALUES
      (candidate.id,candidate.execution_generation,'paris-guarded-recovery',
       'owner_authorized_retry',jsonb_build_object('reason','transient infrastructure failure',
       'preserved_attempts',true,'max_extra_retries',1));
    job_id:=candidate.id; recovery_action:='failed_to_queued_transient'; RETURN NEXT;
    remaining:=remaining-1;
    EXIT WHEN remaining<=0;
  END LOOP;

  IF remaining<=0 THEN RETURN; END IF;

  -- A held role job becomes runnable only after its exact same-build
  -- prerequisite completed, and no newer same-role producer supersedes it.
  -- Owner pauses, active leases and all media/license/quality gates stay intact.
  FOR candidate IN
    SELECT j.id,j.execution_generation
    FROM public.ultimate_build_jobs j
    JOIN public.ultimate_course_builds b ON b.id=j.build_id
    JOIN public.courses c ON c.id=b.course_id
    WHERE j.status='queued'
      AND j.available_at='infinity'::timestamptz
      AND j.attempts < j.max_attempts
      AND b.status IN ('running','queued')
      AND b.profile->>'ownerPaused' IS DISTINCT FROM 'true'
      AND c.status::text <> 'archived'
      AND j.external_execution_id IS NULL
      AND (j.lease_expires_at IS NULL OR j.lease_expires_at < clock_timestamp())
      AND j.payload#>>'{autopilot,role}' IN ('media','quality')
      AND public.ultimate_autopilot_job_ready(j.id)
      AND EXISTS (
        SELECT 1 FROM public.ultimate_build_jobs previous
        WHERE previous.id=(j.payload#>>'{autopilot,prerequisiteJobId}')::uuid
          AND previous.build_id=j.build_id AND previous.status='completed'
          AND previous.payload#>>'{autopilot,poolId}'=j.payload#>>'{autopilot,poolId}'
          AND previous.payload#>>'{autopilot,competencyId}'=j.payload#>>'{autopilot,competencyId}'
          AND previous.payload#>>'{autopilot,role}'=
            CASE j.payload#>>'{autopilot,role}'
              WHEN 'quality' THEN 'media' WHEN 'media' THEN 'instruction' END
          AND NOT EXISTS (
            SELECT 1 FROM public.ultimate_build_jobs newer
            WHERE newer.id<>previous.id AND newer.build_id=j.build_id
              AND newer.payload#>>'{autopilot,poolId}'=previous.payload#>>'{autopilot,poolId}'
              AND newer.payload#>>'{autopilot,competencyId}'=previous.payload#>>'{autopilot,competencyId}'
              AND newer.payload#>>'{autopilot,role}'=previous.payload#>>'{autopilot,role}'
              AND (newer.created_at>previous.created_at OR
                  (newer.created_at=previous.created_at AND newer.execution_generation>previous.execution_generation)
                  OR (newer.created_at=previous.created_at AND newer.execution_generation=previous.execution_generation AND newer.id>previous.id))
          )
      )
    ORDER BY j.priority ASC,j.created_at ASC,j.id ASC
    FOR UPDATE OF j SKIP LOCKED
    LIMIT remaining
  LOOP
    UPDATE public.ultimate_build_jobs j
    SET available_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE j.id=candidate.id AND j.status='queued' AND j.available_at='infinity'::timestamptz;
    INSERT INTO public.ultimate_job_attempt_history
      (job_id,execution_generation,worker_id,event_type,details)
    VALUES
      (candidate.id,candidate.execution_generation,'paris-guarded-recovery',
       'dependency_released',jsonb_build_object('reason','latest exact prerequisite completed'));
    job_id:=candidate.id; recovery_action:='held_to_runnable'; RETURN NEXT;
  END LOOP;
END;
$body$;

REVOKE ALL ON FUNCTION course_recovery.recover_eligible(integer) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION course_recovery.recover_eligible(integer) IS
  'Owner-authorized bounded recovery: transient failures once, or held jobs with exact current completed prerequisites. Never publishes or marks jobs completed.';

SELECT cron.schedule(
  'paris-course-guarded-recovery-v1',
  '*/5 * * * *',
  'SELECT count(*) FROM course_recovery.recover_eligible(25);'
);

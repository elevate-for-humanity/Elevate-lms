-- Run only at the approved maintenance boundary. The November 7 replacement
-- batch seeded queued placeholders for completed work. Preserve both records.
WITH eligible AS MATERIALIZED (
  SELECT j.id, original.id AS source_id
  FROM public.devstudio_jobs j
  JOIN public.devstudio_jobs original
    ON original.id::text = j.tool_args->>'replaces_job_id'
   AND original.tool_args->>'replacement_job_id' = j.id::text
  WHERE j.status = 'queued' AND j.stage = 'awaiting_verified_replan'
    AND j.tool_args @> '{"replacement_batch":"20261107-verified-execution",
                         "requires_verified_replan":true,"automatic_replay_authorized":false}'
    AND j.idempotency_key = 'replacement:20261107:' || original.id::text
    AND j.user_id = original.user_id AND j.command = original.command
    AND j.tool_name IS NOT DISTINCT FROM original.tool_name
    AND j.tool_args->'original_tool_args' = original.tool_args#>'{archived_snapshot,tool_args}'
    AND j.attempts = 0 AND j.progress = 0 AND j.finished_at IS NULL
    AND j.locked_at IS NULL AND j.locked_by IS NULL AND j.result IS NULL AND j.error IS NULL
    AND j.created_at = j.updated_at AND j.started_at = j.created_at AND j.run_at = j.created_at
    AND j.log_lines = jsonb_build_array('Replacement created. Original history preserved. Execution has not started; a verified replan is required.')
    AND original.status = 'cancelled' AND original.stage = 'superseded'
    AND original.tool_args->>'replacement_batch' = '20261107-verified-execution'
    AND original.tool_args#>>'{archived_snapshot,id}' = original.id::text
    AND original.tool_args#>>'{archived_snapshot,status}' = 'completed'
    AND original.tool_args#>>'{archived_snapshot,finished_at}' IS NOT NULL
    AND original.tool_args#>>'{archived_snapshot,error}' IS NULL
  FOR UPDATE OF j, original SKIP LOCKED
)
UPDATE public.devstudio_jobs j
SET status = 'cancelled', stage = 'retired_completed_source',
    finished_at = now(), updated_at = now(),
    log_lines = j.log_lines || jsonb_build_array('Unused replacement retired. Original completion retained. No command replayed.')
FROM eligible
WHERE j.id = eligible.id AND j.status = 'queued'
RETURNING j.id, eligible.source_id, j.status, j.stage;

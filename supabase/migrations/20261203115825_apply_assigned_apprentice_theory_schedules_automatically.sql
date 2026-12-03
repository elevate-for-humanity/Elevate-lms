-- Assigned apprentice study windows take effect immediately. Keep the
-- recorded confirmation timestamp for learner edits and existing reporting.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

DO $migration$
DECLARE
  source text;
  original_gate constant text := $old$if s.learner_confirmed_at is null then reason:='SCHEDULE_REQUIRED';
 elsif local_now::date<s.starts_on then reason:='THEORY_NOT_STARTED';$old$;
  original_schedule constant text := $old$'scheduled',s.learner_confirmed_at is not null$old$;
  assigned_schedule constant text := $new$'scheduled',true$new$;
  marker constant text := 'assigned_study_window_applies_automatically';
BEGIN
  SELECT pg_get_functiondef('rpc_private.theory_access_status(uuid,uuid,timestamptz)'::regprocedure)
    INTO source;
  IF position(marker IN source) > 0 THEN
    RETURN;
  END IF;

  IF position(original_gate IN source) = 0 OR position(original_schedule IN source) = 0 THEN
    RAISE EXCEPTION 'THEORY_SCHEDULE_CONFIRMATION_PATCH_TARGET_MISSING';
  END IF;

  source := replace(source, original_gate, $new$-- assigned_study_window_applies_automatically
 if local_now::date<s.starts_on then reason:='THEORY_NOT_STARTED';$new$);
  source := replace(source, original_schedule, assigned_schedule);
  EXECUTE source;
END;
$migration$;

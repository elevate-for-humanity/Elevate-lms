-- PARIS: the claim gate reconciles orphaned runs instead of refusing
-- forever (owner lifecycle repair, Dec 27, 2026). claim_paris_core_dispatch
-- is re-created identical to migration 20261226190000 (the live body) except for the
-- prior-run block: the bare PARIS_PRIOR_RUN_UNRECONCILED raise becomes a
-- reconcile-and-proceed that closes the repair's orphaned in_progress
-- run rows (status failed, recorded in the claim's attempt history)
-- before the new run is inserted. See the inline comment in the function
-- body for the gate's contract.
create or replace function public.claim_paris_core_dispatch(
  p_repair_id uuid, p_revision bigint, p_attempt integer, p_capacity integer,
  p_specs jsonb, p_division jsonb, p_signing jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  repair public.paris_code_repairs%rowtype;
  claimed_run bigint;
  task_id uuid;
  spec jsonb;
  tasks jsonb := '{}'::jsonb;
  history jsonb;
  dispatch_verification jsonb;
  active_count integer;
  prior_run record;
  claim_at timestamptz := clock_timestamp();
begin
  if p_capacity is null or p_capacity not between 1 and 8 then
    raise exception 'PARIS_INVALID_DISPATCH_CAPACITY';
  end if;
  perform pg_advisory_xact_lock(714269351, 1);
  select * into repair from public.paris_code_repairs where id=p_repair_id for update;
  if not found or repair.status <> 'queued' or repair.ledger_revision is distinct from p_revision
    or repair.attempt_count is distinct from p_attempt or repair.release_sha is not null
    or repair.verification#>>'{reconciliation,replay}'='false'
    or repair.worker_lease_until is not null then
    return jsonb_build_object('state','stale');
  end if;
  select count(*) into active_count from public.paris_code_repairs
    where status in ('dispatched','patching','validating','deploying','verifying');
  if active_count >= p_capacity then
    return jsonb_build_object('state','capacity','activeCount',active_count);
  end if;
  history := coalesce(repair.attempt_history,'[]'::jsonb);
  if jsonb_typeof(history) <> 'array' or repair.attempt_count < 0 then
    raise exception 'PARIS_REPAIR_ATTEMPT_INVALID';
  end if;
  if jsonb_typeof(p_specs) is distinct from 'array' or jsonb_array_length(p_specs) <> 3
    or (select array_agg(s->>'lane' order by s->>'lane') from jsonb_array_elements(p_specs) s)
       is distinct from array['ELLIE','LIZZY','ZORA']
    or exists (select 1 from jsonb_array_elements(p_specs) s
       where coalesce(s->>'title','')='' or coalesce(s->>'command','')='') then
    raise exception 'PARIS_CREW_SPEC_INVALID';
  end if;
  -- Reconcile prior runs before claiming (owner lifecycle repair,
  -- Dec 27, 2026). The gate this replaces refused the claim whenever ANY
  -- run row for the repair still said in_progress, without asking whether
  -- that run was alive. A run whose worker died (turn budget exhausted,
  -- planning deadline, crash) never settled its own row, so the orphan
  -- blocked every replacement claim forever -- and no other path could
  -- close it, because reconcile_paris_unbound_dispatch only accepts
  -- dispatched repairs. The gate's actual contract: a prior run blocks a
  -- new claim only while it is genuinely live. A repair reaches this
  -- point only in queued status with no worker lease (checked above),
  -- and the in-process drivers only drive dispatched/patching/validating
  -- repairs, so a queued repair's in_progress runs are orphans by
  -- definition. Close each one as failed, with the reconciliation
  -- recorded in this claim's history, and proceed. The advisory lock
  -- above serializes claims, so two live runs for one repair remain
  -- impossible.
  for prior_run in
    select run_id from public.paris_inprocess_runs
    where repair_id=repair.id and status='in_progress'
    order by run_id
  loop
    update public.paris_inprocess_runs
      set status='failed', updated_at=claim_at
      where run_id=prior_run.run_id;
    history := history || jsonb_build_array(jsonb_build_object(
      'event','prior-run-reconciled','runId',prior_run.run_id,
      'reason','orphaned in_progress run closed at claim: no live lease, repair queued',
      'at',claim_at));
  end loop;
  insert into public.paris_inprocess_runs(repair_id,status)
    values(repair.id,'in_progress') returning run_id into claimed_run;
  insert into public.paris_repair_phase_jobs(repair_id,phase,run_id,idempotency_key,status,max_attempts)
    values(repair.id,'prepare',claimed_run,'paris-repair:'||repair.id||':prepare:'||claimed_run,'queued',5);
  for spec in select value from jsonb_array_elements(p_specs) loop
    insert into public.ai_tasks(agent_type,title,description,command,status,correlation_id,user_id,requested_by,max_attempts,attempts)
      values(spec->>'lane',spec->>'title',spec->>'command',spec->>'command','pending',
        'paris-repair:'||repair.id||':'||(spec->>'lane')||':run:'||claimed_run||':initial',
        repair.actor_id,repair.actor_id,3,0) returning id into task_id;
    tasks := tasks || jsonb_build_object(spec->>'lane',task_id);
  end loop;
  if repair.workflow_run_id is not null then
    history := history || jsonb_build_array(jsonb_build_object('event','prior-workflow-association-retired',
      'runId',repair.workflow_run_id,'attempt',repair.attempt_count,'at',claim_at));
  end if;
  history := history || jsonb_build_array(
    jsonb_build_object('event','dispatch-claimed','attempt',repair.attempt_count+1,'at',claim_at),
    jsonb_build_object('event','inprocess-dispatch','runId',claimed_run,'at',claim_at),
    jsonb_build_object('event','crew-joint-claim','runId',claimed_run,'at',claim_at,'division',p_division,
      'claims',jsonb_build_array(
        jsonb_build_object('lane','PARIS','claim','inprocess-run','runId',claimed_run,'piece',p_division->'PARIS'),
        jsonb_build_object('lane','ELLIE','claim','ai-task','taskId',tasks->'ELLIE','piece',p_division->'ELLIE'),
        jsonb_build_object('lane','LIZZY','claim','ai-task','taskId',tasks->'LIZZY','piece',p_division->'LIZZY'),
        jsonb_build_object('lane','ZORA','claim','ai-task','taskId',tasks->'ZORA','piece',p_division->'ZORA'))));
  dispatch_verification := (coalesce(repair.verification,'{}'::jsonb) - 'checkpoint1' - 'crewConvergence'
    - 'inProcessValidation' - 'inProcessPullRequest') || jsonb_build_object(
    'inProcessRunId',claimed_run,'crewTasks',tasks||jsonb_build_object('signing',p_signing,'dividedAt',claim_at),
    'crewDivision',p_division,'crewJointClaimAt',claim_at);
  update public.paris_code_repairs set
    transition_guard=jsonb_build_object('id',repair.id,'revision',repair.ledger_revision,'from','queued',
      'run',repair.workflow_run_id,'kind','monitor','capacity',p_capacity),
    status='dispatched',workflow_run_id=null,error_code=null,attempt_count=repair.attempt_count+1,
    dispatched_at=claim_at,updated_at=claim_at,attempt_history=history,verification=dispatch_verification
    where id=repair.id returning ledger_revision into p_revision;
  return jsonb_build_object('state','claimed','repairId',repair.id,'runId',claimed_run,'ledgerRevision',p_revision);
end;
$$;
revoke all on function public.claim_paris_core_dispatch(uuid,bigint,integer,integer,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.claim_paris_core_dispatch(uuid,bigint,integer,integer,jsonb,jsonb,jsonb) to service_role;

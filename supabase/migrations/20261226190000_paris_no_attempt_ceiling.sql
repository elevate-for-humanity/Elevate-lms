-- PARIS: remove the attempt-count ceiling + retire the old handoff's
-- schema-side claim bound (owner directive, Dec 26, 2026: "There should
-- not be a limit on how many times it can perform — get rid of that.").
-- Attempts are still counted for the record; the count never closes a
-- row. claim_paris_core_dispatch and reconcile_paris_unbound_dispatch
-- are re-created identical to migration 20261226151000 except for the
-- attempt-count predicates named in their comments.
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
  if exists (select 1 from public.paris_inprocess_runs
    where repair_id=repair.id and status='in_progress') then
    raise exception 'PARIS_PRIOR_RUN_UNRECONCILED';
  end if;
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

create or replace function public.reconcile_paris_unbound_dispatch(
  p_repair_id uuid, p_revision bigint, p_attempt integer, p_updated_at timestamptz, p_require_expired boolean
) returns text
language plpgsql security definer set search_path = pg_catalog as $$
declare
  repair public.paris_code_repairs%rowtype;
  ts timestamptz := clock_timestamp();
  run_ids bigint[];
  can_redrive boolean;
begin
  select * into repair from public.paris_code_repairs where id=p_repair_id for update;
  if p_require_expired is null then raise exception 'PARIS_DISPATCH_EXPIRY_REQUIRED'; end if;
  if not found or repair.status <> 'dispatched' or repair.workflow_run_id is not null
    or repair.ledger_revision is distinct from p_revision
    or (p_attempt is not null and repair.attempt_count is distinct from p_attempt)
    or (p_updated_at is not null and repair.updated_at is distinct from p_updated_at)
    or repair.release_sha is not null or repair.verification->'pullRequest' is not null then
    return 'stale';
  end if;
  if p_require_expired and (repair.worker_lease_until is null or repair.worker_lease_until > ts) then
    return 'waiting';
  end if;
  select array_agg(run_id) into run_ids from public.paris_inprocess_runs
    where repair_id=repair.id and status='in_progress';
  if run_ids is not null then
    if not p_require_expired then return 'waiting'; end if;
    perform 1 from public.paris_repair_phase_jobs where repair_id=repair.id and run_id=any(run_ids) for update;
    if exists (select 1 from public.paris_repair_phase_jobs where repair_id=repair.id and run_id=any(run_ids)
      and status='leased' and lease_expires_at>ts) then return 'waiting'; end if;
    update public.paris_repair_phase_jobs set status='dead_letter',error_code='REPAIR_DISPATCH_LEASE_EXPIRED',
      last_error='Unbound repair execution lease expired',dead_lettered_at=ts,updated_at=ts,
      lease_owner=null,lease_expires_at=null
      where repair_id=repair.id and run_id=any(run_ids) and status in ('queued','leased');
    update public.paris_inprocess_runs set status='failed',updated_at=ts
      where repair_id=repair.id and run_id=any(run_ids) and status='in_progress';
  end if;
  update public.paris_code_repairs set
    transition_guard=jsonb_build_object('id',repair.id,'revision',repair.ledger_revision,'from','dispatched','run',null,'kind','monitor'),
    status='blocked',error_code='REPAIR_DISPATCH_FAILED_UNCONFIRMED',updated_at=ts
    where id=repair.id returning * into repair;
  -- NO ATTEMPT-COUNT CEILING (owner directive, Dec 26, 2026): a priority
  -- redrive is never refused because an attempt count ran out.
  can_redrive := repair.priority is true and repair.release_sha is null
    and repair.verification#>>'{reconciliation,replay}' is distinct from 'false';
  if can_redrive then
    update public.paris_code_repairs set
      transition_guard=jsonb_build_object('id',repair.id,'revision',repair.ledger_revision,'from','blocked','run',null,'kind','monitor'),
      status='queued',error_code=null,dispatched_at=null,updated_at=ts,
      attempt_history=coalesce(repair.attempt_history,'[]'::jsonb)||jsonb_build_array(
        jsonb_build_object('error','REPAIR_DISPATCH_FAILED_UNCONFIRMED','retryReason','owner-priority-redrive','at',ts))
      where id=repair.id;
    return 'requeued';
  end if;
  return 'blocked';
end;
$$;
revoke all on function public.reconcile_paris_unbound_dispatch(uuid,bigint,integer,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.reconcile_paris_unbound_dispatch(uuid,bigint,integer,timestamptz,boolean) to service_role;

-- The attempt-count CHECK is the ceiling that produced
-- PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED. Replace it with a floor only.
alter table public.paris_code_repairs drop constraint paris_code_repairs_attempt_count_check;
alter table public.paris_code_repairs add constraint paris_code_repairs_attempt_count_check check (attempt_count >= 0);

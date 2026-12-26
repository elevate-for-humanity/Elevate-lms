-- Commit the dispatch, run, prepare job and crew receipts as one transaction.
-- The existing execution guard still assigns the lease and increments the ledger.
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
  if jsonb_typeof(history) <> 'array' or repair.attempt_count not between 0 and 2 then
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

-- Reconcile an unbound dispatch using two legal transitions in one transaction.
-- A phase job with a live lease has priority over timeout recovery.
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
  can_redrive := repair.priority is true and repair.release_sha is null
    and repair.verification#>>'{reconciliation,replay}' is distinct from 'false'
    and (repair.attempt_count<2 or (repair.attempt_count=2 and repair.source_job_id is null
      and repair.candidate#>>'{branch,sha}' is null
      and not coalesce(repair.attempt_history,'[]'::jsonb) @? '$[*]."sha"'));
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

-- The existing policy already permits one owner-priority third attempt on a
-- jobless, unlanded repair. Admit only that precise case at the schema boundary.
alter table public.paris_code_repairs drop constraint paris_code_repairs_attempt_count_check;
alter table public.paris_code_repairs add constraint paris_code_repairs_attempt_count_check check (
  (attempt_count between 0 and 2)
  or (attempt_count=3 and source_job_id is null and (
    attempt_history @> '[{"retryReason":"bounded-cpu-edit-recovery"}]'::jsonb
    or attempt_history @> '[{"retryReason":"bounded-context-budget-recovery"}]'::jsonb
    or attempt_history @> '[{"retryReason":"zero-write-planner-v2"}]'::jsonb
    or attempt_history @> '[{"retryReason":"verified-github-app-recovery"}]'::jsonb
    or (priority is true and attempt_history @> '[{"retryReason":"owner-priority-redrive"}]'::jsonb
      and not attempt_history @? '$[*]."sha"' and candidate#>>'{branch,sha}' is null)))
  or (attempt_count=3 and attempt_history @> '[{"retryReason":"verified-github-app-recovery"}]'::jsonb
    and not attempt_history @? '$[*]."sha"' and not candidate @? '$."branch"."sha"')
);

create or replace function public.guard_paris_execution() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare
  proof jsonb := new.transition_guard;
  ts timestamptz := clock_timestamp();
begin
  new.transition_guard := null;
  if tg_op = 'INSERT' then
    if new.status <> 'queued' or new.workflow_run_id is not null or new.worker_lease_until is not null
       or new.release_sha is not null then raise exception 'PARIS_QUEUE_ONLY'; end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.actor_id is distinct from old.actor_id
     or new.worker_lease_until is distinct from old.worker_lease_until then
    raise exception 'PARIS_IMMUTABLE_OWNER';
  end if;
  if proof->>'revision' is distinct from old.ledger_revision::text
     or proof->>'from' is distinct from old.status
     or proof->>'id' is distinct from old.id::text
     or proof->>'run' is distinct from old.workflow_run_id::text then
    raise exception 'PARIS_STALE_EXECUTION';
  end if;
  if old.status not in ('dispatched','patching') and new.status not in ('dispatched','patching')
     and not (old.status='validating' and coalesce(old.verification->>'protectedMerge','false') <> 'true') then
    if new.workflow_run_id is distinct from old.workflow_run_id
       and not (new.status='queued' and new.workflow_run_id is null) then raise exception 'PARIS_WORKER_REQUIRED'; end if;
    if proof->>'kind'='merge' and old.status='validating' and new.status='validating'
       and proof->>'nonce'=old.verification#>>'{protectedMergeRequest,nonce}'
       and proof->>'mergeRun'=new.verification#>>'{protectedMergeOwner,runId}'
       and new.candidate is not distinct from old.candidate and new.release_sha is not distinct from old.release_sha then
      return new;
    end if;
    if proof->>'kind' is distinct from 'monitor' then raise exception 'PARIS_MONITOR_REQUIRED'; end if;
    if old.status='blocked' and new.status='queued' and
      old.verification#>>'{reconciliation,replay}'='false'
      then raise exception 'PARIS_REPLAY_DENIED'; end if;
    if old.status in ('blocked','queued') and new.status='failed'
       and jsonb_typeof(new.verification->'terminalDisposition')='object'
       and coalesce(new.verification#>>'{terminalDisposition,reason}','')<>''
       then return new; end if;
    if old.status in ('blocked','queued') and new.status in ('blocked','queued') then return new; end if;
    if old.status='verified' and new.status='verified' and
       (old.release_sha is null or old.release_sha=new.release_sha) then return new; end if;
    if old.status='validating' and new.status in ('validating','blocked','deploying')
       and new.verification->'protectedMergeOwner' is not distinct from old.verification->'protectedMergeOwner'
       and new.verification->'protectedMergeResult' is not distinct from old.verification->'protectedMergeResult'
       and (new.status <> 'deploying' or (old.verification#>>'{protectedMergeResult,merged}'='true'
         and old.verification#>>'{protectedMergeResult,mergeCommitSha}'=new.release_sha)) then return new; end if;
    if old.status in ('deploying','verifying') and new.status in (old.status,'verifying','blocked','verified')
       and old.release_sha=new.release_sha and new.release_sha ~ '^[a-f0-9]{40}$'
       and (new.status <> 'verified' or (
         new.verification#>>'{completionEvidence,complete}'='true'
         and new.verification->>'acceptedReleaseSha'=old.release_sha
         and new.verification#>>'{ciEvidence,sha}'=old.release_sha
         and new.verification#>>'{ciEvidence,conclusion}'='success'
         and new.verification#>>'{webDeploymentEvidence,sha}'=old.release_sha
         and new.verification#>>'{releaseAcceptance,0,sha}'=old.release_sha
         and new.verification#>>'{releaseAcceptance,1,sha}'=old.release_sha
         and new.verification->>'exactRuntimeSha'='true')) then return new; end if;
    raise exception 'PARIS_INVALID_TRANSITION';
  end if;
  if new.goal is distinct from old.goal or new.release_sha is distinct from old.release_sha then
    raise exception 'PARIS_IMMUTABLE_EXECUTION';
  end if;
  if new.status='blocked' and old.status in ('dispatched','patching','validating')
     and new.workflow_run_id is not distinct from old.workflow_run_id
     and new.candidate is not distinct from old.candidate and new.error_code is not null
     and (proof->>'kind'='monitor' or (proof->>'kind'='worker' and old.worker_lease_until > ts)) then
    new.worker_lease_until := null;
    return new;
  end if;
  if old.status='queued' and new.status='dispatched' and proof->>'kind'='monitor'
     and new.workflow_run_id is null and new.attempt_count=old.attempt_count+1 then
    -- All admission paths share the same serialization lock and cap.
    perform pg_advisory_xact_lock(714269351,1);
    if (select count(*) from public.paris_code_repairs where status in
          ('dispatched','patching','validating','deploying','verifying')) >=
       coalesce((proof->>'capacity')::integer,3) then
      raise exception 'PARIS_REPAIR_AT_CAPACITY';
    end if;
    new.dispatched_at := ts;
    new.worker_lease_until := ts + interval '15 minutes';
    return new;
  end if;
  if old.worker_lease_until is null or old.worker_lease_until <= ts
     or proof->>'kind' is distinct from 'worker' or new.dispatched_at is distinct from old.dispatched_at
     or new.attempt_count is distinct from old.attempt_count then raise exception 'PARIS_LEASE_REQUIRED'; end if;
  if old.status='dispatched' and new.status='patching' and old.workflow_run_id is null
     and new.workflow_run_id>0 and proof->>'claim'=new.workflow_run_id::text then
    if old.verification->>'inProcessRunId' is not null and
       old.verification->>'inProcessRunId' <> new.workflow_run_id::text then
      raise exception 'PARIS_STALE_RUN';
    end if;
    insert into public.paris_execution_runs(run_id,repair_id) values(new.workflow_run_id,old.id);
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.workflow_run_id is null or new.workflow_run_id is distinct from old.workflow_run_id then
    raise exception 'PARIS_WORKER_REQUIRED';
  end if;
  -- Only the run recorded at joint claim may append its own checkpoint,
  -- candidate PR and CI evidence while holding the same execution lease.
  if old.workflow_run_id >= 9000000000000
     and old.verification->>'inProcessRunId'=old.workflow_run_id::text
     and exists (select 1 from public.paris_inprocess_runs r where r.run_id=old.workflow_run_id
       and r.repair_id=old.id and r.status='in_progress')
     and old.status in ('patching','validating') and new.status=old.status
     and new.candidate is not distinct from old.candidate
     and (new.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation')
       is not distinct from (old.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation') then
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.status='patching' and new.status='patching' and new.verification is not distinct from old.verification then
    -- Lease heartbeat: durable progress renews the execution lease.
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.status='patching' and new.status='validating'
     and new.verification is not distinct from old.verification
     and new.candidate->>'base_sha' ~ '^[a-f0-9]{40}$'
     and new.candidate#>>'{branch,sha}' ~ '^[a-f0-9]{40}$'
     and new.candidate->>'base_sha' <> new.candidate#>>'{branch,sha}' then
    -- Lease heartbeat: entering validation is durable progress too.
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.status='validating' and new.status='validating' and new.candidate is not distinct from old.candidate
     and new.verification->>'protectedMerge'='true' and jsonb_typeof(new.verification->'pullRequest')='object' then
    new.worker_lease_until := null;
    return new;
  end if;
  raise exception 'PARIS_INVALID_TRANSITION';
end $$;
revoke all on function public.guard_paris_execution() from public, anon, authenticated, service_role;

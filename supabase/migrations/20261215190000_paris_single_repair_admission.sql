-- One explicit repair may run while automatic admissions remain paused.
-- This migration installs authority only. It issues no approval, queues no
-- work, changes no existing repair, and never enables the global policy.
set lock_timeout = '2s';
set statement_timeout = '90s';

create table public.paris_repair_admissions (
  id uuid primary key,
  repair_id uuid not null references public.paris_code_repairs(id),
  actor_id uuid not null references auth.users(id),
  authorized_by uuid not null references auth.users(id),
  authorized_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  expected_revision bigint not null check (expected_revision >= 0),
  expected_attempt integer not null check (expected_attempt >= 0),
  expected_main_sha text not null check (expected_main_sha ~ '^[a-f0-9]{40}$'),
  source_snapshot jsonb not null,
  source_evidence jsonb,
  state text not null default 'approved'
    check (state in ('approved','active','completed','blocked','revoked','expired')),
  revoked_at timestamptz,
  closed_at timestamptz,
  dispatch_nonce uuid not null default gen_random_uuid(),
  dispatch_monitor_run_id bigint,
  dispatch_monitor_run_attempt integer,
  dispatched_at timestamptz,
  worker_run_id bigint,
  worker_run_attempt integer,
  worker_sha text,
  observation jsonb,
  updated_at timestamptz not null default statement_timestamp(),
  check (expires_at > authorized_at),
  check ((state in ('approved','active')) = (closed_at is null)),
  check ((worker_run_id is null and worker_run_attempt is null and worker_sha is null)
    or (worker_run_id is not null and worker_run_id > 0 and worker_run_attempt is not null and worker_run_attempt = 1
      and worker_sha is not null and worker_sha = expected_main_sha)),
  unique (dispatch_nonce)
);
-- An active revoked attempt keeps this reservation until independently
-- observed stopped. It cannot silently make room for another repair.
create unique index paris_repair_admissions_one_open
  on public.paris_repair_admissions ((true)) where closed_at is null;
create unique index paris_repair_admissions_one_dispatch_per_attempt
  on public.paris_repair_admissions (repair_id,expected_attempt) where dispatched_at is not null;
alter table public.paris_repair_admissions enable row level security;
revoke all on public.paris_repair_admissions from public, anon, authenticated, service_role;
grant select, insert, update on public.paris_repair_admissions to service_role;

create function public.authorize_paris_repair_admission_v1(
  p_id uuid, p_repair_id uuid, p_authorizer_id uuid,
  p_expected_revision bigint, p_expected_attempt integer, p_expires_at timestamptz, p_expected_main_sha text
) returns jsonb language plpgsql set search_path = '' as $$
declare
  p public.paris_autopilot_policy%rowtype;
  r public.paris_code_repairs%rowtype;
  a public.paris_repair_admissions%rowtype;
  v_now timestamptz := statement_timestamp();
  v_failure text;
begin
  select * into p from public.paris_autopilot_policy where id = true for update;
  if not found or p.enabled is distinct from false then raise exception 'PARIS_ADMISSION_REQUIRES_PAUSED_POLICY'; end if;
  select * into r from public.paris_code_repairs where id = p_repair_id for update;
  if not found or p_authorizer_id is null or r.actor_id is distinct from p_authorizer_id
    or p.actor_id is distinct from r.actor_id
    or not exists (select 1 from public.profiles where id = p_authorizer_id and role in ('admin','super_admin'))
    then raise exception 'PARIS_ADMISSION_OWNER_REQUIRED'; end if;
  -- Reapproval needs no intervening monitor tick. An expired, unconsumed
  -- receipt is closed under the same policy lock, never renewed in place.
  v_now := clock_timestamp();
  update public.paris_repair_admissions set state='expired',closed_at=v_now,updated_at=v_now
    where closed_at is null and state='approved' and dispatched_at is null and expires_at<=v_now;
  select * into a from public.paris_repair_admissions where id = p_id for update;
  if found then
    if a.repair_id is distinct from p_repair_id or a.authorized_by is distinct from p_authorizer_id
      or a.expected_revision is distinct from p_expected_revision or a.expected_attempt is distinct from p_expected_attempt
      or a.expected_main_sha is distinct from p_expected_main_sha
      then raise exception 'PARIS_ADMISSION_REQUEST_CHANGED'; end if;
    return to_jsonb(a); -- Same request never renews expiry or authorizes another attempt.
  end if;
  v_now := clock_timestamp();
  if p_id is null or p_expected_revision is null or p_expected_attempt is null
    or p_expected_main_sha is null or p_expected_main_sha !~ '^[a-f0-9]{40}$'
    or p_expires_at is null or p_expires_at <= v_now or p_expires_at > v_now + interval '1 hour'
    then raise exception 'PARIS_ADMISSION_REQUEST_INVALID'; end if;
  if r.status not in ('queued','blocked') or r.ledger_revision <> p_expected_revision or r.attempt_count <> p_expected_attempt
    or r.release_sha is not null
    or r.verification->'reconciliation'->>'replay' = 'false'
    then raise exception 'PARIS_ADMISSION_SOURCE_CHANGED'; end if;
  if r.status='queued' and (r.candidate is not null or r.workflow_run_id is not null)
    then raise exception 'PARIS_ADMISSION_SOURCE_CHANGED'; end if;
  if r.status='blocked' then
    -- This is the existing ordinary bounded backlog family, not a new retry
    -- allowance. The controller also requires classifyBlockedRepair and the
    -- unchanged branch proof from backlogRetryCheckpoint before this call.
    v_failure := btrim(substring(r.error_code from '^PARIS_PATCH_FAILED[[:space:]]*[:/][[:space:]]*(.+)$'));
    if btrim(regexp_replace(btrim(r.error_code),'^PARIS_PATCH_FAILED[[:space:]]*[:/][[:space:]]*',''))
      ~* '^(the operation was aborted( due to timeout)?|the user aborted a request)[.]?$'
      then v_failure := 'PARIS_REPAIR_TIMEOUT'; end if;
    if r.attempt_count>=2 or jsonb_typeof(r.attempt_history) is distinct from 'array'
      or r.verification->'pullRequest' is not null or r.verification->'protectedMergeRequest' is not null
      or (r.workflow_run_id is null and (r.attempt_count>0 or r.dispatched_at is not null))
      or not coalesce(v_failure ~ '^(TIME_BUDGET|PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET|PARIS_REPAIR_TIMEOUT|PLANNING_DEADLINE|PARIS_REPAIR_PLANNING_DEADLINE_REACHED|PARIS_PLANNER_BARRED_EDIT_REPEAT|PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE(:[[:space:]].*)?)$'
        or v_failure ~* '^(Internal engineering finished without a verifiable (repository )?change[.]?|no verifiable change)$',false)
      or exists(select 1 from jsonb_array_elements(r.attempt_history) h
        cross join lateral (select btrim(regexp_replace(btrim(h->>'error'),'^PARIS_PATCH_FAILED[[:space:]]*[:/][[:space:]]*','')) as detail) f
        where jsonb_typeof(h->'retryReason')='string' and nullif(h->>'retryReason','') is not null
          and case when f.detail ~* '^(the operation was aborted( due to timeout)?|the user aborted a request)[.]?$'
            then 'PARIS_REPAIR_TIMEOUT' else f.detail end = v_failure)
      then raise exception 'PARIS_ADMISSION_RESUME_INELIGIBLE'; end if;
    if r.candidate is not null and (r.attempt_count<>1 or r.candidate->>'kind' is distinct from 'planner-checkpoint'
      or r.candidate->'checkpoint'->'writes' is distinct from '0'::jsonb
      or r.candidate->'checkpoint'->'commits' is distinct from '[]'::jsonb
      or r.candidate->'checkpoint'->'changedFiles' is distinct from '[]'::jsonb
      or r.candidate->'checkpoint'->'complete' is distinct from 'false'::jsonb
      or not coalesce(r.candidate->'checkpoint'->>'branch' ~ '^studio/[a-z0-9-]+$',false)
      or not coalesce(r.candidate->'checkpoint'->>'baseSha' ~ '^[a-f0-9]{40}$',false)
      or r.candidate->'checkpoint'->>'headSha' is distinct from r.candidate->'checkpoint'->>'baseSha')
      then raise exception 'PARIS_ADMISSION_RESUME_INELIGIBLE'; end if;
  end if;
  if exists (select 1 from public.paris_code_repairs where status in ('dispatched','patching','validating','deploying','verifying'))
    then raise exception 'PARIS_REPAIR_IN_PROGRESS'; end if;
  if exists (select 1 from public.paris_repair_admissions where closed_at is null)
    then raise exception 'PARIS_ADMISSION_ALREADY_OPEN'; end if;
  insert into public.paris_repair_admissions
    (id,repair_id,actor_id,authorized_by,authorized_at,expires_at,expected_revision,expected_attempt,expected_main_sha,source_snapshot)
  values (p_id,r.id,r.actor_id,p_authorizer_id,v_now,p_expires_at,r.ledger_revision,r.attempt_count,p_expected_main_sha,
    jsonb_build_object('goal',r.goal,'fingerprint',r.fingerprint,'source_job_id',r.source_job_id,
      'initial',jsonb_build_object('status',r.status,'error_code',r.error_code,'workflow_run_id',r.workflow_run_id,
        'candidate',r.candidate,'attempt_history',r.attempt_history)))
  returning * into a;
  return to_jsonb(a);
end;
$$;

create function public.load_open_paris_repair_admission_v1()
returns jsonb language plpgsql set search_path = '' as $$
declare a public.paris_repair_admissions%rowtype;
begin
  perform 1 from public.paris_autopilot_policy where id = true for update;
  select * into a from public.paris_repair_admissions where closed_at is null for update;
  if not found then return null; end if;
  if a.state = 'approved' and a.dispatched_at is null and a.expires_at <= clock_timestamp() then
    update public.paris_repair_admissions set state = 'expired', closed_at = statement_timestamp(), updated_at = statement_timestamp()
      where id = a.id;
    return null;
  end if;
  return to_jsonb(a);
end;
$$;

-- The ordinary dispatcher uses the same atomic policy recheck. An old read
-- of enabled=true cannot claim a backlog row after the owner pauses it.
create function public.claim_paris_repair_dispatch_v1(
  p_repair_id uuid, p_expected_revision bigint, p_expected_attempt integer,
  p_admission_id uuid, p_monitor_run_id bigint, p_monitor_run_attempt integer, p_source_evidence jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  p public.paris_autopilot_policy%rowtype;
  r public.paris_code_repairs%rowtype;
  a public.paris_repair_admissions%rowtype;
  source_row jsonb;
  build_row jsonb;
  latest_job_id uuid;
  v_now timestamptz := statement_timestamp();
begin
  select * into p from public.paris_autopilot_policy where id = true for update;
  if not found or not exists (select 1 from public.profiles where id=p.actor_id and role in ('admin','super_admin'))
    then raise exception 'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED'; end if;
  select * into r from public.paris_code_repairs where id=p_repair_id for update;
  if not found then return null; end if;
  if not exists (select 1 from public.profiles where id=r.actor_id and role in ('admin','super_admin'))
    then raise exception 'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED'; end if;
  if p_admission_id is null and r.actor_id is distinct from p.actor_id
    then raise exception 'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED'; end if;
  if p_admission_id is not null then
    select * into a from public.paris_repair_admissions where id=p_admission_id for update;
    if not found or a.repair_id is distinct from r.id or a.actor_id is distinct from r.actor_id
      or a.authorized_by is distinct from p.actor_id
      then raise exception 'PARIS_ADMISSION_OWNER_REQUIRED'; end if;
    if a.state <> 'approved' then
      return jsonb_build_object('id',r.id,'status',r.status,'ledger_revision',r.ledger_revision,
        'dispatchRequired',false,'admissionId',a.id);
    end if;
    v_now := clock_timestamp(); -- Expiry is evaluated after waiting for ownership locks.
    if p.enabled is distinct from false or a.revoked_at is not null or a.expires_at <= v_now
      then raise exception 'PARIS_ADMISSION_NOT_AUTHORIZED'; end if;
    if a.expected_revision is distinct from p_expected_revision or a.expected_attempt is distinct from p_expected_attempt
      or a.source_snapshot is distinct from jsonb_build_object('goal',r.goal,'fingerprint',r.fingerprint,'source_job_id',r.source_job_id,
        'initial',jsonb_build_object('status',r.status,'error_code',r.error_code,'workflow_run_id',r.workflow_run_id,
          'candidate',r.candidate,'attempt_history',r.attempt_history))
      then raise exception 'PARIS_ADMISSION_SOURCE_CHANGED'; end if;
    if p_monitor_run_id is null or p_monitor_run_id < 1 or p_monitor_run_attempt is null or p_monitor_run_attempt < 1
      then raise exception 'PARIS_ADMISSION_WORKFLOW_REQUIRED'; end if;
    if jsonb_typeof(p_source_evidence) is distinct from 'object'
      or p_source_evidence->>'verified' is distinct from 'true'
      or not coalesce(p_source_evidence->>'kind' in ('workflow','course-job'),false)
      then raise exception 'PARIS_ADMISSION_SOURCE_EVIDENCE_REQUIRED'; end if;
    if p_source_evidence->>'mainSha' is distinct from a.expected_main_sha then
      raise exception 'PARIS_ADMISSION_SOURCE_CHANGED'; end if;
    if r.status='blocked' and (p_source_evidence->'resume'->>'disposition' is distinct from 'requeue_eligible'
      or p_source_evidence->'resume'->>'errorCode' is distinct from r.error_code
      or p_source_evidence->'resume'->'checkpoint' is distinct from coalesce(r.candidate->'checkpoint','null'::jsonb)
      or (r.workflow_run_id is not null and (p_source_evidence->'resume'->'priorWorker'->>'id' is distinct from r.workflow_run_id::text
        or p_source_evidence->'resume'->'priorWorker'->>'status' is distinct from 'completed')))
      then raise exception 'PARIS_ADMISSION_RESUME_INELIGIBLE'; end if;
  elsif p.enabled is distinct from true or exists (select 1 from public.paris_repair_admissions where closed_at is null) then
    return null;
  end if;
  if (r.status <> 'queued' and not (p_admission_id is not null and r.status='blocked')) or r.ledger_revision is distinct from p_expected_revision
    or r.attempt_count is distinct from p_expected_attempt or r.release_sha is not null
    or r.verification->'reconciliation'->>'replay' = 'false' then return null; end if;
  -- Identical to canDispatchParisRepairAttempt; the existing CHECK remains
  -- the final counter bound. No caller can supply a new counter or history.
  if jsonb_typeof(r.attempt_history) is distinct from 'array' then raise exception 'PARIS_REPAIR_HISTORY_INVALID'; end if;
  if r.attempt_count < 0 or r.attempt_count > 2 or (r.attempt_count = 2 and not (
    (r.source_job_id is null and (
      r.attempt_history @> '[{"retryReason":"bounded-cpu-edit-recovery"}]'::jsonb
      or r.attempt_history @> '[{"retryReason":"bounded-context-budget-recovery"}]'::jsonb
      or r.attempt_history @> '[{"retryReason":"zero-write-planner-v2"}]'::jsonb
      or r.attempt_history @> '[{"retryReason":"verified-github-app-recovery"}]'::jsonb))
    or (r.source_job_id is not null and nullif(r.candidate->'branch'->>'sha','') is null
      and r.attempt_history @> '[{"retryReason":"verified-github-app-recovery"}]'::jsonb
      and not exists (select 1 from jsonb_array_elements(r.attempt_history) h where
        jsonb_typeof(h->'error') is distinct from 'string' or nullif(h->>'sha','') is not null
        or not (h->>'error' ~ '^GITHUB_APP_403_BRANCH(:|[[:space:]]|$)'
          or h->>'error' ~ '^PARIS_PATCH_FAILED: OWNED_MODEL_TEMPORARILY_UNAVAILABLE:(request_failed|model_unavailable)$'
          or h->>'error' = 'PARIS_OPENHANDS_PROTECTED_REPAIR_BOUNDARY')))))
    then raise exception 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED'; end if;
  if exists (select 1 from public.paris_code_repairs where status in ('dispatched','patching','validating','deploying','verifying'))
    then return null; end if;
  -- A source job can change while GitHub/provider evidence is being read.
  if r.source_job_id is not null and p_source_evidence is not null then
    select to_jsonb(j) into source_row from public.ultimate_build_jobs j where id=r.source_job_id for share;
    select to_jsonb(b) into build_row from public.ultimate_course_builds b where id=(source_row->>'build_id')::uuid for share;
    select id into latest_job_id from public.ultimate_build_jobs
      where build_id=(source_row->>'build_id')::uuid and job_type=source_row->>'job_type'
      order by created_at desc limit 1;
    if p_source_evidence->>'kind' is distinct from 'course-job'
      or p_source_evidence->'job'->>'id' is distinct from r.source_job_id::text
      or p_source_evidence->'job'->>'status' is distinct from 'failed'
      or source_row->>'status' is distinct from 'failed'
      or not coalesce(build_row->>'status' in ('running','queued','building','blocked'),false)
      or build_row->'profile'->>'ownerPaused' = 'true'
      or source_row->'monitor' is distinct from p_source_evidence->'job'->'monitor'
      or build_row->'profile' is distinct from p_source_evidence->'build'->'profile'
      or (p_admission_id is not null and source_row->'monitor'->>'enabled' is distinct from 'true')
      or not coalesce(source_row @> (p_source_evidence->'job'),false)
      or not coalesce(build_row @> (p_source_evidence->'build'),false)
      or latest_job_id is distinct from r.source_job_id then raise exception 'PARIS_ADMISSION_SOURCE_CHANGED'; end if;
  elsif p_admission_id is not null and r.source_job_id is null and p_source_evidence->>'kind' is distinct from 'workflow' then
    raise exception 'PARIS_ADMISSION_SOURCE_EVIDENCE_REQUIRED';
  end if;
  update public.paris_code_repairs set status='dispatched',workflow_run_id=null,error_code=null,
    attempt_count=r.attempt_count+1,dispatched_at=v_now,updated_at=v_now,
    attempt_history=coalesce(r.attempt_history,'[]'::jsonb) || case when r.workflow_run_id is null then '[]'::jsonb else
      jsonb_build_array(jsonb_build_object('event','prior-workflow-association-retired','runId',r.workflow_run_id,'attempt',r.attempt_count,'at',v_now)) end ||
      case when p_admission_id is not null and r.status='blocked' then jsonb_build_array(jsonb_build_object(
        'error',r.error_code,'at',v_now,'retryReason','backlog-disposition-requeue',
        'checkpointHeadSha',r.candidate->'checkpoint'->>'headSha','admissionId',a.id,'authorizedBy',a.authorized_by)) else '[]'::jsonb end
    where id=r.id returning * into r;
  if p_admission_id is not null then
    update public.paris_repair_admissions set state='active',dispatched_at=v_now,source_evidence=p_source_evidence,
      dispatch_monitor_run_id=p_monitor_run_id,dispatch_monitor_run_attempt=p_monitor_run_attempt,updated_at=v_now
      where id=a.id returning * into a;
  end if;
  return jsonb_build_object('id',r.id,'status',r.status,'ledger_revision',r.ledger_revision,'dispatchRequired',true,
    'admissionId',a.id,'dispatchNonce',a.dispatch_nonce);
end;
$$;

-- Only the signed observer may bind a worker, after independently finding
-- exactly one complete, nonce-matching GitHub execution. Workers cannot bind
-- themselves, and a GitHub rerun cannot inherit an earlier attempt's owner.
create function public.bind_paris_repair_dispatch_v1(
  p_admission_id uuid, p_nonce uuid, p_run_id bigint, p_run_attempt integer, p_sha text, p_observation jsonb
) returns boolean language plpgsql set search_path = '' as $$
declare a public.paris_repair_admissions%rowtype; r public.paris_code_repairs%rowtype; p public.paris_autopilot_policy%rowtype;
begin
  select * into p from public.paris_autopilot_policy where id=true for update;
  select repair_id into r.id from public.paris_repair_admissions where id=p_admission_id;
  select * into r from public.paris_code_repairs where id=r.id for update;
  select * into a from public.paris_repair_admissions where id=p_admission_id for update;
  if not found or a.state<>'active' or a.revoked_at is not null or a.dispatch_nonce is distinct from p_nonce
    or p.actor_id is distinct from a.authorized_by
    or r.status not in ('dispatched','patching') or r.attempt_count<>a.expected_attempt+1
    or p_run_id is null or p_run_id<1 or p_run_attempt is distinct from 1 or p_sha is null or p_sha !~ '^[a-f0-9]{40}$'
    or p_sha is distinct from a.expected_main_sha
    or not exists(select 1 from public.profiles where id=a.authorized_by and role in ('admin','super_admin'))
    or not exists(select 1 from public.profiles where id=a.actor_id and role in ('admin','super_admin'))
    then raise exception 'PARIS_ADMISSION_WORKFLOW_MISMATCH'; end if;
  if a.worker_run_id is not null then
    if a.worker_run_id is distinct from p_run_id or a.worker_run_attempt is distinct from p_run_attempt or a.worker_sha is distinct from p_sha
      then raise exception 'PARIS_ADMISSION_WORKFLOW_MISMATCH'; end if;
    return true;
  end if;
  update public.paris_repair_admissions set worker_run_id=p_run_id,worker_run_attempt=p_run_attempt,
    worker_sha=p_sha,observation=p_observation,updated_at=statement_timestamp() where id=a.id;
  return true;
end;
$$;

create function public.check_paris_repair_admission_v1(
  p_repair_id uuid, p_admission_id uuid, p_nonce uuid,
  p_run_id bigint, p_run_attempt integer, p_sha text
) returns jsonb language plpgsql set search_path = '' as $$
declare a public.paris_repair_admissions%rowtype; r public.paris_code_repairs%rowtype; p public.paris_autopilot_policy%rowtype;
begin
  -- Lifecycle observation has no identity tuple. A partially supplied tuple
  -- must never select that form or escape the worker ownership checks.
  if not ((p_admission_id is null and p_nonce is null and p_run_id is null and p_run_attempt is null and p_sha is null)
    or (p_admission_id is not null and p_nonce is not null and p_run_id is not null and p_run_id>0
      and p_run_attempt is not null and p_run_attempt=1 and p_sha is not null and p_sha ~ '^[a-f0-9]{40}$'))
    then raise exception 'PARIS_ADMISSION_WORKFLOW_MISMATCH'; end if;
  select * into p from public.paris_autopilot_policy where id=true;
  select * into r from public.paris_code_repairs where id=p_repair_id;
  select * into a from public.paris_repair_admissions
    where repair_id=p_repair_id and expected_attempt=r.attempt_count-1 and dispatched_at is not null;
  if not found then
    if p_admission_id is not null or p_nonce is not null then raise exception 'PARIS_ADMISSION_REQUIRED'; end if;
    return null; -- Ordinary previously claimed repairs retain their existing authority.
  end if;
  if a.state<>'active' or a.closed_at is not null or a.revoked_at is not null
    or p.actor_id is distinct from a.authorized_by
    or a.actor_id is distinct from r.actor_id
    or (a.source_snapshot-'initial') is distinct from jsonb_build_object('goal',r.goal,'fingerprint',r.fingerprint,'source_job_id',r.source_job_id)
    or not exists(select 1 from public.profiles where id=a.actor_id and role in ('admin','super_admin'))
    or not exists(select 1 from public.profiles where id=a.authorized_by and role in ('admin','super_admin'))
    then raise exception 'PARIS_ADMISSION_NOT_AUTHORIZED'; end if;
  if p_run_id is not null then
    if a.id is distinct from p_admission_id or a.dispatch_nonce is distinct from p_nonce
      or a.worker_run_id is distinct from p_run_id or a.worker_run_attempt is distinct from p_run_attempt
      or a.worker_sha is distinct from p_sha then raise exception 'PARIS_ADMISSION_WORKFLOW_MISMATCH'; end if;
  end if;
  return to_jsonb(a);
end;
$$;

create function public.claim_paris_repair_worker_v1(
  p_repair_id uuid, p_admission_id uuid, p_nonce uuid, p_run_id bigint, p_run_attempt integer, p_sha text
) returns jsonb language plpgsql set search_path = '' as $$
declare r public.paris_code_repairs%rowtype; authority jsonb;
begin
  if p_repair_id is null or p_admission_id is null or p_nonce is null or p_run_id is null or p_run_id<1
    or p_run_attempt is distinct from 1 or p_sha is null or p_sha !~ '^[a-f0-9]{40}$'
    then raise exception 'PARIS_ADMISSION_WORKFLOW_MISMATCH'; end if;
  perform 1 from public.paris_autopilot_policy where id=true for update;
  select * into r from public.paris_code_repairs where id=p_repair_id for update;
  if not found then raise exception 'REPAIR_ALREADY_CLAIMED'; end if;
  authority := public.check_paris_repair_admission_v1(p_repair_id,p_admission_id,p_nonce,p_run_id,p_run_attempt,p_sha);
  if authority is null then raise exception 'PARIS_ADMISSION_REQUIRED'; end if;
  if r.status='patching' and r.workflow_run_id=p_run_id then return to_jsonb(r)||jsonb_build_object('claimFresh',false); end if;
  if r.status<>'dispatched' or r.workflow_run_id is not null then raise exception 'REPAIR_ALREADY_CLAIMED'; end if;
  update public.paris_code_repairs set status='patching',workflow_run_id=p_run_id,updated_at=statement_timestamp()
    where id=r.id returning * into r;
  return to_jsonb(r)||jsonb_build_object('claimFresh',true);
end;
$$;

create function public.revoke_paris_repair_admission_v1(p_id uuid,p_authorizer_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare a public.paris_repair_admissions%rowtype; p public.paris_autopilot_policy%rowtype;
begin
  select * into p from public.paris_autopilot_policy where id=true for update;
  select * into a from public.paris_repair_admissions where id=p_id for update;
  -- The current policy owner may withdraw an old owner's grant. This gives
  -- no continuation authority and never transfers that grant's ownership.
  if not found or p_authorizer_id is null
    or (a.authorized_by is distinct from p_authorizer_id and p.actor_id is distinct from p_authorizer_id)
    or not exists(select 1 from public.profiles where id=p_authorizer_id and role in ('admin','super_admin'))
    then raise exception 'PARIS_ADMISSION_OWNER_REQUIRED'; end if;
  if a.closed_at is not null then return to_jsonb(a); end if;
  update public.paris_repair_admissions set revoked_at=coalesce(revoked_at,statement_timestamp()),
    state=case when state='approved' then 'revoked' else state end,
    closed_at=case when state='approved' then statement_timestamp() else null end,updated_at=statement_timestamp()
    where id=a.id returning * into a;
  return to_jsonb(a);
end;
$$;

create function public.settle_paris_repair_admission_v1(p_id uuid,p_expected_revision bigint,p_stopped_run_id bigint)
returns boolean language plpgsql set search_path = '' as $$
declare a public.paris_repair_admissions%rowtype; r public.paris_code_repairs%rowtype; v jsonb; e jsonb; accepted text;
begin
  perform 1 from public.paris_autopilot_policy where id=true for update;
  select repair_id into r.id from public.paris_repair_admissions where id=p_id;
  select * into r from public.paris_code_repairs where id=r.id for update;
  select * into a from public.paris_repair_admissions where id=p_id for update;
  if not found or a.closed_at is not null then return false; end if;
  if a.state is distinct from 'active' or a.dispatched_at is null
    or r.attempt_count is distinct from a.expected_attempt+1 or r.actor_id is distinct from a.actor_id
    then return false; end if;
  if r.ledger_revision is distinct from p_expected_revision or r.status not in ('verified','blocked') then return false; end if;
  if r.status='verified' then
    -- The service also recomputes the existing completion-evidence seal using
    -- repair-certification.server.mjs. A status label alone is never enough
    -- to close this newly authorized attempt as completed at the DB boundary.
    v := r.verification; e := v->'completionEvidence'; accepted := v->>'acceptedReleaseSha';
    if a.state is distinct from 'active' or a.dispatched_at is null or a.worker_run_id is null
      or a.worker_run_attempt is distinct from 1 or a.worker_sha is distinct from a.expected_main_sha
      or r.workflow_run_id is distinct from a.worker_run_id or r.attempt_count is distinct from a.expected_attempt+1
      or r.actor_id is distinct from a.actor_id
      or (a.source_snapshot-'initial') is distinct from jsonb_build_object('goal',r.goal,'fingerprint',r.fingerprint,'source_job_id',r.source_job_id)
      or not coalesce(r.release_sha ~ '^[a-f0-9]{40}$',false)
      or not coalesce(accepted ~ '^[a-f0-9]{40}$',false)
      or v->>'tests' is distinct from 'passed' or v->>'deployments' is distinct from 'passed'
      or v->'exactRuntimeSha' is distinct from 'true'::jsonb
      or jsonb_typeof(v->'runtimeVerifiedAt') is distinct from 'string'
      or v->'protectedMerge' is distinct from 'true'::jsonb
      or v->'protectedReviewAcceptance'->'accepted' is distinct from 'true'::jsonb
      or not coalesce(v->'pullRequest'->>'number' ~ '^[1-9][0-9]{0,14}$',false)
      or r.candidate->>'base_sha' is distinct from a.expected_main_sha
      or not coalesce(r.candidate->'branch'->>'sha' ~ '^[a-f0-9]{40}$',false)
      or r.candidate->'branch'->>'sha' is not distinct from a.expected_main_sha
      or jsonb_typeof(r.candidate->'changed_files') is distinct from 'array'
      or jsonb_typeof(r.candidate->'commits') is distinct from 'array'
      or jsonb_typeof(v->'runtimeOrigins') is distinct from 'array'
      or e->'complete' is distinct from 'true'::jsonb
      or not coalesce(e->>'checkpoint' ~ '^[a-f0-9]{64}$',false)
      or e->>'sourceCommitSha' is distinct from r.candidate->'branch'->>'sha'
      or e->'pullRequest'->>'mergeCommitSha' is distinct from r.release_sha
      or e->'pullRequest'->>'number' is distinct from v->'pullRequest'->>'number'
      or e->>'productionCommit' is distinct from accepted
      or e->'ciRun'->>'sha' is distinct from accepted
      or e->'ciRun'->>'conclusion' is distinct from 'success'
      or not coalesce(e->'ciRun'->>'runId' ~ '^[1-9][0-9]{0,14}$',false)
      or e->'liveVerification'->'passed' is distinct from 'true'::jsonb
      or (r.source_job_id is not null and v->'courseExecution'->>'state' is distinct from 'passed')
      then return false; end if;
    if jsonb_array_length(r.candidate->'changed_files')=0 or jsonb_array_length(v->'runtimeOrigins')<>4
      or not exists(select 1 from jsonb_array_elements(r.candidate->'commits') c
        where c#>>'{}'=r.candidate->'branch'->>'sha' or c->>'sha'=r.candidate->'branch'->>'sha')
      or exists(select 1 from unnest(array['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org',
        'https://www.elevateforhumanity.org','https://store.elevateforhumanity.org']) origin
        where (select count(*) from jsonb_array_elements(v->'runtimeOrigins') probe
          where probe->>'origin'=origin and probe->'verified'='true'::jsonb and probe->>'commit'=accepted)<>1)
      then return false; end if;
    if accepted<>r.release_sha and (v->'releaseReconciliation'->>'state' is distinct from 'validated-newer-target'
      or v->'releaseReconciliation'->'independentlyValidated' is distinct from 'true'::jsonb
      or v->'releaseReconciliation'->>'currentMainSha' is distinct from accepted
      or v->'releaseReconciliation'->>'immutableReleaseSha' is distinct from r.release_sha) then return false; end if;
  end if;
  if a.revoked_at is not null and (p_stopped_run_id is null or p_stopped_run_id is distinct from a.worker_run_id
    or r.release_sha is not null or r.verification->'pullRequest' is not null
    or r.verification->'protectedMergeRequest' is not null) then return false; end if;
  update public.paris_repair_admissions set state=case when r.status='verified' then 'completed' else 'blocked' end,
    closed_at=statement_timestamp(),updated_at=statement_timestamp() where id=a.id;
  return true;
end;
$$;

revoke all on function public.authorize_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,timestamptz,text) from public,anon,authenticated;
revoke all on function public.load_open_paris_repair_admission_v1() from public,anon,authenticated;
revoke all on function public.claim_paris_repair_dispatch_v1(uuid,bigint,integer,uuid,bigint,integer,jsonb) from public,anon,authenticated;
revoke all on function public.bind_paris_repair_dispatch_v1(uuid,uuid,bigint,integer,text,jsonb) from public,anon,authenticated;
revoke all on function public.check_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,text) from public,anon,authenticated;
revoke all on function public.claim_paris_repair_worker_v1(uuid,uuid,uuid,bigint,integer,text) from public,anon,authenticated;
revoke all on function public.revoke_paris_repair_admission_v1(uuid,uuid) from public,anon,authenticated;
revoke all on function public.settle_paris_repair_admission_v1(uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.authorize_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,timestamptz,text) to service_role;
grant execute on function public.load_open_paris_repair_admission_v1() to service_role;
grant execute on function public.claim_paris_repair_dispatch_v1(uuid,bigint,integer,uuid,bigint,integer,jsonb) to service_role;
grant execute on function public.bind_paris_repair_dispatch_v1(uuid,uuid,bigint,integer,text,jsonb) to service_role;
grant execute on function public.check_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,text) to service_role;
grant execute on function public.claim_paris_repair_worker_v1(uuid,uuid,uuid,bigint,integer,text) to service_role;
grant execute on function public.revoke_paris_repair_admission_v1(uuid,uuid) to service_role;
grant execute on function public.settle_paris_repair_admission_v1(uuid,bigint,bigint) to service_role;

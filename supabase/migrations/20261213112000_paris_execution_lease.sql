-- Apply only while idle. No admission exists until an operator selects one pilot.
set local lock_timeout = '3s';
lock table public.paris_code_repairs in share row exclusive mode;
do $$
begin
  if exists (select from public.paris_code_repairs where status in
    ('dispatched','patching','validating','deploying','verifying')) then
    raise exception 'PARIS_ACTIVE_REPAIR';
  end if;
end $$;

alter table public.paris_code_repairs add column transition_guard jsonb,
  add column worker_lease_until timestamptz;
alter table public.paris_autopilot_policy add column pilot_repair_id uuid;
create table public.paris_execution_runs (
  run_id bigint primary key check (run_id > 0),
  repair_id uuid not null, claimed_at timestamptz not null default clock_timestamp()
);
alter table public.paris_execution_runs enable row level security;
revoke all on public.paris_execution_runs from public, anon, authenticated, service_role;

create function public.guard_paris_execution() returns trigger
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
      (old.verification#>>'{reconciliation,replay}'='false' or not exists
        (select from public.paris_autopilot_policy where id and enabled and actor_id=old.actor_id and pilot_repair_id=old.id for share))
      then raise exception 'PARIS_REPLAY_DENIED'; end if;
    if old.status in ('blocked','queued') and new.status in ('blocked','queued') then return new; end if;
    if old.status='verified' and new.status='verified' and
       (old.release_sha is null or old.release_sha=new.release_sha) then return new; end if;
    if old.status='validating' and new.status in ('validating','blocked','deploying')
       and new.verification->'protectedMergeOwner' is not distinct from old.verification->'protectedMergeOwner'
       and new.verification->'protectedMergeResult' is not distinct from old.verification->'protectedMergeResult'
       and (new.status <> 'deploying' or (old.verification#>>'{protectedMergeResult,merged}'='true'
         and old.verification#>>'{protectedMergeResult,mergeCommitSha}'=new.release_sha)) then return new; end if;
    if old.status in ('deploying','verifying') and new.status in (old.status,'verifying','blocked','verified')
       and old.release_sha=new.release_sha and new.release_sha ~ '^[a-f0-9]{40} and old.status in ('dispatched','patching','validating')
     and new.workflow_run_id is not distinct from old.workflow_run_id
     and new.candidate is not distinct from old.candidate and new.error_code is not null
     and (proof->>'kind'='monitor' or (proof->>'kind'='worker' and old.worker_lease_until > ts)) then
    new.worker_lease_until := null;
    return new;
  end if;
  if not exists (select from public.paris_autopilot_policy where id and enabled
      and actor_id=old.actor_id and pilot_repair_id=old.id for share) then
    raise exception 'PARIS_PILOT_REQUIRED';
  end if;
  if old.status='queued' and new.status='dispatched' and proof->>'kind'='monitor'
     and new.workflow_run_id is null and new.attempt_count=old.attempt_count+1 then
    new.dispatched_at := ts;
    new.worker_lease_until := ts + interval '15 minutes';
    return new;
  end if;
  if old.worker_lease_until is null or old.worker_lease_until <= ts
     or proof->>'kind' is distinct from 'worker' or new.dispatched_at is distinct from old.dispatched_at
     or new.attempt_count is distinct from old.attempt_count then raise exception 'PARIS_LEASE_REQUIRED'; end if;
  if old.status='dispatched' and new.status='patching' and old.workflow_run_id is null
     and new.workflow_run_id>0 and proof->>'claim'=new.workflow_run_id::text then
    insert into public.paris_execution_runs(run_id,repair_id) values(new.workflow_run_id,old.id);
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.workflow_run_id is null or new.workflow_run_id is distinct from old.workflow_run_id then
    raise exception 'PARIS_WORKER_REQUIRED';
  end if;
  if old.status='patching' and new.status='patching' and new.verification is not distinct from old.verification then return new; end if;
  if old.status='patching' and new.status='validating'
     and new.verification is not distinct from old.verification
     and new.candidate->>'base_sha' ~ '^[a-f0-9]{40}$'
     and new.candidate#>>'{branch,sha}' ~ '^[a-f0-9]{40}$'
     and new.candidate->>'base_sha' <> new.candidate#>>'{branch,sha}' then return new; end if;
  if old.status='validating' and new.status='validating' and new.candidate is not distinct from old.candidate
     and new.verification->>'protectedMerge'='true' and jsonb_typeof(new.verification->'pullRequest')='object' then
    new.worker_lease_until := null;
    return new;
  end if;
  raise exception 'PARIS_INVALID_TRANSITION';
end $$;
revoke all on function public.guard_paris_execution() from public, anon, authenticated, service_role;
create trigger paris_execution_guard before insert or update on public.paris_code_repairs
for each row execute function public.guard_paris_execution();
revoke delete,truncate on public.paris_code_repairs from service_role,anon,authenticated;
 then return new; end if;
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
  if not exists (select from public.paris_autopilot_policy where id and enabled
      and actor_id=old.actor_id and pilot_repair_id=old.id for share) then
    raise exception 'PARIS_PILOT_REQUIRED';
  end if;
  if old.status='queued' and new.status='dispatched' and proof->>'kind'='monitor'
     and new.workflow_run_id is null and new.attempt_count=old.attempt_count+1 then
    new.dispatched_at := ts;
    new.worker_lease_until := ts + interval '15 minutes';
    return new;
  end if;
  if old.worker_lease_until is null or old.worker_lease_until <= ts
     or proof->>'kind' is distinct from 'worker' or new.dispatched_at is distinct from old.dispatched_at
     or new.attempt_count is distinct from old.attempt_count then raise exception 'PARIS_LEASE_REQUIRED'; end if;
  if old.status='dispatched' and new.status='patching' and old.workflow_run_id is null
     and new.workflow_run_id>0 and proof->>'claim'=new.workflow_run_id::text then
    insert into public.paris_execution_runs(run_id,repair_id) values(new.workflow_run_id,old.id);
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  if old.workflow_run_id is null or new.workflow_run_id is distinct from old.workflow_run_id then
    raise exception 'PARIS_WORKER_REQUIRED';
  end if;
  if old.status='patching' and new.status='patching' and new.verification is not distinct from old.verification then return new; end if;
  if old.status='patching' and new.status='validating'
     and new.verification is not distinct from old.verification
     and new.candidate->>'base_sha' ~ '^[a-f0-9]{40}$'
     and new.candidate#>>'{branch,sha}' ~ '^[a-f0-9]{40}$'
     and new.candidate->>'base_sha' <> new.candidate#>>'{branch,sha}' then return new; end if;
  if old.status='validating' and new.status='validating' and new.candidate is not distinct from old.candidate
     and new.verification->>'protectedMerge'='true' and jsonb_typeof(new.verification->'pullRequest')='object' then
    new.worker_lease_until := null;
    return new;
  end if;
  raise exception 'PARIS_INVALID_TRANSITION';
end $$;
revoke all on function public.guard_paris_execution() from public, anon, authenticated, service_role;
create trigger paris_execution_guard before insert or update on public.paris_code_repairs
for each row execute function public.guard_paris_execution();
revoke delete,truncate on public.paris_code_repairs from service_role,anon,authenticated;

-- Preserve the v2 nonce, revision, and immutable receipt predicates on guarded writes.
create or replace function public.claim_exact_paris_merge_owner_v3(
 p_id uuid,p_revision bigint,p_pr bigint,p_head text,p_run bigint,p_attempt integer,p_nonce text
) returns bigint language plpgsql set search_path='' as $$
declare
 r public.paris_code_repairs%rowtype;
 owner jsonb;
 next_revision bigint;
begin
 select * into r from public.paris_code_repairs where id=p_id for update;
 if not found or r.status is distinct from 'validating'
   or r.ledger_revision is distinct from p_revision or p_run is null or p_run<1
   or p_attempt is null or p_attempt<1 or p_pr is null or p_pr<1
   or coalesce(p_head,'')!~'^[a-f0-9]{40}$'
   or coalesce(p_nonce,'')!~'^[0-9a-f-]{36}$'
   or r.verification#>>'{protectedMergeRequest,nonce}' is distinct from p_nonce
   or r.verification#>>'{protectedMergeRequest,prNumber}' is distinct from p_pr::text
   or r.verification#>>'{protectedMergeRequest,headSha}' is distinct from p_head
   or r.verification#>>'{pullRequest,number}' is distinct from p_pr::text
   or r.verification#>>'{pullRequest,headSha}' is distinct from p_head
 then return null; end if;
 owner:=jsonb_build_object('runId',p_run,'runAttempt',p_attempt,'nonce',p_nonce,'prNumber',p_pr,'headSha',p_head);
 if r.verification->'protectedMergeOwner'=owner then return r.ledger_revision; end if;
 if r.verification ? 'protectedMergeOwner' or r.verification ? 'protectedMergeResult' then return null; end if;
 update public.paris_code_repairs
 set transition_guard=jsonb_build_object('kind','merge','id',r.id,'from',r.status,'revision',p_revision,'run',r.workflow_run_id,'mergeRun',p_run,'nonce',p_nonce),
     verification=jsonb_set(r.verification,'{protectedMergeOwner}',owner)
 where id=r.id returning ledger_revision into next_revision;
 return next_revision;
end;
$$;
revoke all on function public.claim_exact_paris_merge_owner_v3(uuid,bigint,bigint,text,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.claim_exact_paris_merge_owner_v3(uuid,bigint,bigint,text,bigint,integer,text) to service_role;

create or replace function public.record_exact_paris_merge_receipt_v3(
 p_id uuid,p_revision bigint,p_pr bigint,p_head text,p_run bigint,p_attempt integer,p_nonce text,p_receipt jsonb
) returns bigint language plpgsql set search_path='' as $$
declare
 r public.paris_code_repairs%rowtype;
 previous jsonb;
 receipt jsonb;
 prior_ci jsonb;
 next_revision bigint;
begin
 select * into r from public.paris_code_repairs where id=p_id for update;
 if not found or r.status is distinct from 'validating'
   or r.ledger_revision is distinct from p_revision
   or p_run is null or p_run<1 or p_attempt is null or p_attempt<1 or p_pr is null or p_pr<1
   or coalesce(p_head,'')!~'^[a-f0-9]{40}$' or coalesce(p_nonce,'')!~'^[0-9a-f-]{36}$'
   or r.verification->'protectedMergeOwner' is distinct from
     jsonb_build_object('runId',p_run,'runAttempt',p_attempt,'nonce',p_nonce,'prNumber',p_pr,'headSha',p_head)
   or r.verification#>>'{protectedMergeRequest,nonce}' is distinct from p_nonce
   or r.verification#>>'{protectedMergeRequest,prNumber}' is distinct from p_pr::text
   or r.verification#>>'{protectedMergeRequest,headSha}' is distinct from p_head
   or r.verification#>>'{pullRequest,number}' is distinct from p_pr::text
   or r.verification#>>'{pullRequest,headSha}' is distinct from p_head
   or jsonb_typeof(p_receipt->'merged') is distinct from 'boolean'
 then return null; end if;
 if p_receipt->'merged'='true'::jsonb and (
   coalesce(p_receipt->>'mergeCommitSha','')!~'^[a-f0-9]{40}$'
   or (r.release_sha is not null and r.release_sha is distinct from p_receipt->>'mergeCommitSha')
 ) then return null; end if;
 previous:=r.verification->'protectedMergeResult';
 if p_receipt->'ciIntent'='true'::jsonb then
  if previous->'merged' is distinct from 'true'::jsonb
    or p_receipt->'merged' is distinct from 'true'::jsonb
    or previous->>'mergeCommitSha' is distinct from p_receipt->>'mergeCommitSha' then return null; end if;
  prior_ci:=r.verification->'protectedMergeCiDisposition';
  if prior_ci is not null then return null; end if; -- Never repeat the dispatch reservation.
  update public.paris_code_repairs
    set transition_guard=jsonb_build_object('kind','merge','id',r.id,'from',r.status,'revision',p_revision,'run',r.workflow_run_id,'mergeRun',p_run,'nonce',p_nonce),
     verification=jsonb_set(r.verification,'{protectedMergeCiDisposition}',
      jsonb_build_object('state','requested','sha',previous->>'mergeCommitSha','requestedAt',statement_timestamp()))
    where id=r.id returning ledger_revision into next_revision;
  return next_revision;
 end if;
 receipt:=jsonb_strip_nulls(jsonb_build_object('merged',p_receipt->'merged',
    'mergeCommitSha',p_receipt->'mergeCommitSha','reason',p_receipt->'reason','reasons',p_receipt->'reasons',
    'runId',p_run,'runAttempt',p_attempt,'prNumber',p_pr,'headSha',p_head));
 if previous is not null then
  if previous-'at'=receipt then return r.ledger_revision; end if;
  return null; -- First current receipt is immutable; an exact replay is a no-op.
 end if;
 update public.paris_code_repairs
 set transition_guard=jsonb_build_object('kind','merge','id',r.id,'from',r.status,'revision',p_revision,'run',r.workflow_run_id,'mergeRun',p_run,'nonce',p_nonce),
     verification=jsonb_set(r.verification,'{protectedMergeResult}',receipt||jsonb_build_object('at',statement_timestamp()))
 where id=r.id returning ledger_revision into next_revision;
 return next_revision;
end;
$$;
revoke all on function public.record_exact_paris_merge_receipt_v3(uuid,bigint,bigint,text,bigint,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_exact_paris_merge_receipt_v3(uuid,bigint,bigint,text,bigint,integer,text,jsonb) to service_role;


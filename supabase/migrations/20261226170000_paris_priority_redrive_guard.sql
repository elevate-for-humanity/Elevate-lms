-- PARIS priority-redrive guard leg (Dec 26, 2026).
--
-- Root cause of the frozen engine: Release 2's owner-priority redrive
-- (expireUnclaimedRepairDispatch) returns an unclaimed priority
-- dispatch to the queue with a monitor proof (dispatched -> queued),
-- but guard_paris_execution() has no leg for that transition in its
-- in-flight section — the write falls into the worker-lease catch-all
-- and raises PARIS_LEASE_REQUIRED, because the row's lease is dead by
-- construction. The settle runs before the claim inside every tick,
-- so one stranded priority row killed every tick (production ticks
-- frozen at 2026-12-26 10:02:43Z; the platform-identity tick POST
-- failed with PARIS_DATABASE_P0001 / PARIS_LEASE_REQUIRED in the
-- Admin execution log). This migration re-creates the guard as the
-- exact text of 20261226151000_paris_atomic_core_dispatch.sql plus
-- ONE leg, placed immediately before the lease catch-all: a monitor
-- return of an unbound dispatch (no workflow run on either side,
-- attempt count unchanged) to 'queued', clearing the dead lease.
-- Every other leg is byte-identical.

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
  if old.status='dispatched' and new.status='queued' and proof->>'kind'='monitor'
     and old.workflow_run_id is null and new.workflow_run_id is null
     and new.attempt_count is not distinct from old.attempt_count then
    -- Owner-priority redrive (Release 2, Dec 25, 2026): the monitor
    -- returns an unclaimed priority dispatch to the queue so the claim
    -- can take it again. This leg sits BEFORE the lease catch-all on
    -- purpose: the row's lease is dead by construction (that is why it
    -- is being reclaimed), so the worker-lease leg below could never
    -- admit the write — without this leg the settle write raised
    -- PARIS_LEASE_REQUIRED and killed every engine tick before it
    -- could claim anything (first observed Dec 26, 2026: ticks frozen
    -- at 10:02Z with dc1106dd stranded in 'dispatched').
    new.worker_lease_until := null;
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

-- PARIS: admit the verdict-fold dissent transitions in
-- guard_paris_execution (root fix, Dec 29, 2026).
--
-- The Dec 28, 2026 dissent law (crew-dissent.mjs, applied by
-- handleParisCrewDissent in lib/ai/runtime/code-repair.ts) performs
-- three durable writes the guard has no leg for, proven against
-- production on Dec 29, 2026 with rolled-back probes:
--   1. The planner re-engagement write carried a caller-supplied
--      worker_lease_until -> PARIS_IMMUTABLE_OWNER (guard line 14).
--   2. The same write without that field (validating -> patching,
--      candidate replaced by the planner checkpoint) ->
--      PARIS_INVALID_TRANSITION (final raise): no leg admits it.
--   3. The re-ask and re-judgment writes, which move only
--      verification.crewDissent under an unchanged status and
--      candidate -> PARIS_INVALID_TRANSITION: the checkpoint-append
--      leg's movable-keys list omits 'crewDissent'.
-- Every dissent-bearing arc therefore died inside the drive just
-- after Checkpoint 1, wrote nothing, and sat 'validating' until the
-- timeout requeue settled it REPAIR_INPROCESS_RUN_FAILED (repairs
-- 339c80dc run 9000000000298 and ac4ea5e7 run 9000000000299, Dec 29,
-- 2026) -- the fold never engaged and ZORA's certification stayed
-- unreachable. The TypeScript half of the same fix removes the
-- caller-supplied worker_lease_until from the re-engagement write.
--
-- guard_paris_execution is re-created identical to production except:
--   (a) 'crewDissent' joins the checkpoint-append leg's movable
--       verification keys (both sides of the comparison), and
--   (b) one new leg admits the re-engagement: worker kind and a live
--       lease are already required by the catch-all above it; the
--       checkpoint must continue the judged candidate's exact branch,
--       head, and base; the dissent record must ride the write with
--       awaitingRejudge set; and no verification key outside the
--       dissent record and the cleared superseded-head receipts may
--       move. The leg renews the lease itself.
CREATE OR REPLACE FUNCTION public.guard_paris_execution()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
    new.worker_lease_until := ts + interval '90 minutes';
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
  -- Verdict-fold dissent re-engagement (protocol Step 6, owner ruling
  -- Dec 28, 2026): a signed crew dissent returns the repair to the
  -- planner as a corrective pass. The candidate is replaced by the
  -- resumable planner checkpoint that continues the SAME branch at
  -- the SAME head the crew judged (base preserved), the dissent
  -- record rides the write with awaitingRejudge set, and the only
  -- other verification keys that may move are the superseded head's
  -- receipts the handler clears. The lease catch-all above has
  -- already required a live lease and the worker kind; this leg
  -- renews the lease itself, as every worker leg does -- a
  -- caller-supplied worker_lease_until is rejected by
  -- PARIS_IMMUTABLE_OWNER above.
  if old.status='validating' and new.status='patching'
     and new.candidate->>'kind'='planner-checkpoint'
     and new.candidate#>>'{checkpoint,branch}' = old.candidate#>>'{branch,name}'
     and new.candidate#>>'{checkpoint,headSha}' = old.candidate#>>'{branch,sha}'
     and new.candidate#>>'{checkpoint,baseSha}' = old.candidate->>'base_sha'
     and jsonb_typeof(new.verification->'crewDissent')='object'
     and new.verification#>>'{crewDissent,awaitingRejudge}'='true'
     and (new.verification - 'crewDissent' - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation')
       is not distinct from (old.verification - 'crewDissent' - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation') then
    new.worker_lease_until := ts + interval '90 minutes';
    return new;
  end if;
  -- Only the run recorded at joint claim may append its own checkpoint,
  -- candidate PR and CI evidence while holding the same execution lease.
  if old.workflow_run_id >= 9000000000000
     and old.verification->>'inProcessRunId'=old.workflow_run_id::text
     and exists (select 1 from public.paris_inprocess_runs r where r.run_id=old.workflow_run_id
       and r.repair_id=old.id and r.status='in_progress')
     and old.status in ('patching','validating') and new.status=old.status
     and new.candidate is not distinct from old.candidate
     and (new.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation' - 'crewDissent')
       is not distinct from (old.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation' - 'crewDissent') then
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
end $function$;

revoke all on function public.guard_paris_execution() from public, anon, authenticated, service_role;

-- PARIS: admit the in-process validator's own progress records in
-- guard_paris_execution (machinery-finish Item 5, Dec 31, 2026).
--
-- Proof repair 6c9d2907-7997-4ad2-b3df-a7b3b2b4b331 ran the furthest
-- autonomous cycle on record -- joint claim, crew convergence landed,
-- candidate built and opened as a pull request -- and then parked:
-- the first time the validator polled CI and got a pending answer, it
-- recorded its bounded-wait stamp (verification.inProcessValidationWait)
-- and the guard rejected that write with PARIS_INVALID_TRANSITION,
-- because the in-process evidence leg admits movement only in
-- checkpoint1, crewConvergence, inProcessPullRequest,
-- inProcessValidation and crewDissent. The Dec 30 validation machinery
-- (bounded wait, cancelled-gate rerun, stale-base guard) records three
-- more progress keys the leg never whitelisted -- inProcessValidationWait,
-- inProcessCiRerun and inProcessRebase -- and the rebase also replaces
-- the candidate's base/head. Every in-process validation therefore died
-- at its first pending CI answer, before any verdict could land.
--
-- guard_paris_execution is re-created identical to production
-- (migration 20261229140000) except the in-process evidence leg:
--   (a) the movable verification keys gain inProcessValidationWait,
--       inProcessCiRerun and inProcessRebase;
--   (b) the candidate may change only in the exact rebase shape: the
--       branch name is unchanged, the new head is a 40-hex sha equal
--       to the write's own inProcessRebase.forHead and different from
--       the old head, the new base_sha is a 40-hex sha equal to
--       inProcessRebase.toBase, inProcessRebase.fromBase equals the
--       old base_sha, and every other candidate field (including the
--       rest of the branch object) is unchanged.
-- Nothing else moves: a candidate change without its rebase record, a
-- record that disagrees with the candidate it rides with, a branch
-- rename, or any other verification key still rejects exactly as
-- before, and every other leg is byte-identical. The reviewed-release
-- registry entry for this migration updates the execution-guard body
-- pin in verifyExecutionGuard in the same landing, keyed on this
-- version.
--
-- Post-deploy live verification (against production, each read
-- twice): the guard body digest must equal the new pin --
--   select encode(sha256(convert_to(prosrc,'UTF8')),'hex')
--     from pg_proc
--    where oid = to_regprocedure('public.guard_paris_execution()');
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
  -- Proof validation (owner ruling, Dec 29, 2026: "Fix the guard so
  -- it doesn't reject"). The proof must name this row's CURRENT
  -- ledger_revision, status, id and workflow_run_id. Each element is
  -- checked separately, so a rejection names the exact element that
  -- is missing or mismatched in the error DETAIL, with the expected
  -- and supplied values; the message stays exactly
  -- 'PARIS_STALE_EXECUTION' for every element, so callers that
  -- classify on the message (and the execution-lease contract, which
  -- compares sqlerrm exactly) are unaffected. Spellings of the same
  -- value are accepted: revision and run may arrive as JSON numbers
  -- or strings (5, "5" and "5.0" are the same revision), and the id
  -- may arrive in either uuid case. An absent run element matches
  -- only a row whose workflow_run_id is null -- the ->> of a missing
  -- key is null -- which the run check below states openly. A
  -- genuinely different value -- a stale revision, a superseded
  -- status, another row's id, another run -- still rejects, exactly
  -- as the single combined check did before this migration.
  if proof is null then
    raise exception 'PARIS_STALE_EXECUTION'
      using detail = 'element=proof supplied=<missing> expected=transition_guard object with revision, from, id, run and kind taken from the row as read';
  end if;
  if proof->>'revision' is distinct from old.ledger_revision::text
     and not (case when coalesce(proof->>'revision','') ~ '^-?[0-9]+(\.[0-9]+)?$'
              then (proof->>'revision')::numeric = old.ledger_revision::numeric
              else false end) then
    raise exception 'PARIS_STALE_EXECUTION'
      using detail = 'element=revision expected=' || old.ledger_revision::text
        || ' supplied=' || coalesce(proof->>'revision','<missing>');
  end if;
  if proof->>'from' is distinct from old.status then
    raise exception 'PARIS_STALE_EXECUTION'
      using detail = 'element=from expected=' || old.status
        || ' supplied=' || coalesce(proof->>'from','<missing>');
  end if;
  if proof->>'id' is distinct from old.id::text
     and lower(coalesce(proof->>'id','')) <> old.id::text then
    raise exception 'PARIS_STALE_EXECUTION'
      using detail = 'element=id expected=' || old.id::text
        || ' supplied=' || coalesce(proof->>'id','<missing>');
  end if;
  if proof->>'run' is distinct from old.workflow_run_id::text
     and not (case when old.workflow_run_id is not null
                    and coalesce(proof->>'run','') ~ '^-?[0-9]+(\.[0-9]+)?$'
              then (proof->>'run')::numeric = old.workflow_run_id::numeric
              else false end) then
    raise exception 'PARIS_STALE_EXECUTION'
      using detail = 'element=run expected=' || coalesce(old.workflow_run_id::text,'<null>')
        || ' supplied=' || coalesce(proof->>'run','<missing>');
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
     and (new.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation' - 'crewDissent' - 'inProcessValidationWait' - 'inProcessCiRerun' - 'inProcessRebase')
       is not distinct from (old.verification - 'checkpoint1' - 'crewConvergence' - 'inProcessPullRequest' - 'inProcessValidation' - 'crewDissent' - 'inProcessValidationWait' - 'inProcessCiRerun' - 'inProcessRebase')
     and (new.candidate is not distinct from old.candidate
       or (new.candidate#>>'{branch,name}' = old.candidate#>>'{branch,name}'
         and new.candidate#>>'{branch,sha}' ~ '^[a-f0-9]{40}$'
         and new.candidate#>>'{branch,sha}' = new.verification#>>'{inProcessRebase,forHead}'
         and new.candidate#>>'{branch,sha}' <> old.candidate#>>'{branch,sha}'
         and new.candidate->>'base_sha' ~ '^[a-f0-9]{40}$'
         and new.candidate->>'base_sha' = new.verification#>>'{inProcessRebase,toBase}'
         and new.verification#>>'{inProcessRebase,fromBase}' = old.candidate->>'base_sha'
         and (new.candidate - 'base_sha' #- '{branch,sha}') is not distinct from (old.candidate - 'base_sha' #- '{branch,sha}'))) then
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

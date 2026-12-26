// Every failure observation is fenced by the authoritative ledger snapshot.
function validFailureSnapshot(snapshot) {
  return typeof snapshot?.id === 'string' && snapshot.id.length > 0 &&
    Number.isSafeInteger(snapshot.ledger_revision) && snapshot.ledger_revision >= 0 &&
    Number.isSafeInteger(snapshot.attempt_count) && snapshot.attempt_count >= 0 &&
    Number.isFinite(Date.parse(snapshot.updated_at ?? '')) &&
    snapshot.release_sha == null && !snapshot.verification?.pullRequest;
}

function ownsRepairWorkflow(snapshot,run) {
  return Number.isSafeInteger(snapshot.workflow_run_id) && snapshot.workflow_run_id > 0 &&
    run?.id === snapshot.workflow_run_id && run.path === '.github/workflows/paris-code-repair.yml' &&
    run.event === 'workflow_dispatch' && run.head_branch === 'main' &&
    run.head_repository?.full_name === 'elevate-for-humanity/Elevate-lms';
}

// A workflow lookup can outlive the active repair snapshot. Preserve any
// planner diagnosis or release transition committed while GitHub was queried.
export async function recordFailedRepairWorkflow(db, snapshot, run) {
  // Only prepare can bind the current workflow while atomically claiming it.
  // A dispatched row may still carry a legacy association from an earlier
  // attempt; that failed run cannot decide the fate of an unclaimed retry.
  if (!validFailureSnapshot(snapshot) || !['patching','validating'].includes(snapshot.status) ||
      !ownsRepairWorkflow(snapshot,run) ||
      run?.status !== 'completed' || run.conclusion === 'success' ||
      !['failure','cancelled','timed_out','action_required','startup_failure','stale','skipped','neutral'].includes(run.conclusion)) return false;
  const {data,error}=await db.from('paris_code_repairs').update({
    transition_guard:{id:snapshot.id,revision:snapshot.ledger_revision,from:snapshot.status,run:snapshot.workflow_run_id,kind:'monitor'},
    status:'blocked',error_code:'REPAIR_WORKFLOW_'+run.conclusion,
    updated_at:new Date().toISOString(),
  }).eq('id',snapshot.id).eq('status',snapshot.status)
    .eq('workflow_run_id',snapshot.workflow_run_id).eq('ledger_revision',snapshot.ledger_revision)
    .eq('attempt_count',snapshot.attempt_count).eq('updated_at',snapshot.updated_at).select('id').maybeSingle();
  if(error)throw error;
  return Boolean(data);
}

/** A new dispatch has no current workflow until signed prepare claims it.
 * Archive the old association without resetting the attempt budget or history.
 * Every claim also records ITSELF in the history (Dec 24, 2026): before
 * this, a claim on a row with no prior workflow association appended
 * nothing, so the claim of the gated ownership repair d94c4c8d on
 * Dec 25 03:02Z left no attempt_history trace of the most consequential
 * transition the row ever took — the database evidence read as an
 * unrecorded dispatch, and only the counter/ timestamps proved it. A
 * status transition that leaves no trace is not acceptable: the claim
 * is a first-class history event, named with the attempt it opens.
 */
export function repairDispatchValues(repair, at=new Date().toISOString()) {
  if (!Number.isSafeInteger(repair?.attempt_count) || repair.attempt_count<0)
    throw Error('PARIS_REPAIR_ATTEMPT_INVALID');
  const history=repair.attempt_history??[];
  if (!Array.isArray(history)) throw Error('PARIS_REPAIR_HISTORY_INVALID');
  return {
    status:'dispatched',workflow_run_id:null,error_code:null,
    attempt_count:repair.attempt_count+1,dispatched_at:at,updated_at:at,
    attempt_history:[...history,
      ...(repair.workflow_run_id==null ? [] : [{
        event:'prior-workflow-association-retired',runId:repair.workflow_run_id,
        attempt:repair.attempt_count,at,
      }]),
      {event:'dispatch-claimed',attempt:repair.attempt_count+1,at}],
  };
}

// An unclaimed dispatch may still be queued in GitHub. A timeout is not proof
// that the dispatch failed, so keep it out of automatic retry.
const DISPATCH_CLAIM_TIMEOUT_MS = 15 * 60_000;

export async function expireUnclaimedRepairDispatch(db, snapshot, now = Date.now()) {
  const started = Date.parse(snapshot?.updated_at ?? '');
  if (!validFailureSnapshot(snapshot) || snapshot.status !== 'dispatched' || snapshot.workflow_run_id !== null ||
      !Number.isFinite(started) || now - started <= DISPATCH_CLAIM_TIMEOUT_MS) return false;

  // Owner priority (Elizabeth Greene, Dec 25, 2026 — "it finishes priority
  // first"): for a repair the owner designated priority on its record, the
  // designation IS the recorded owner review the manual-review gate exists
  // to obtain. An unconfirmed dispatch of a priority repair therefore fails
  // forward instead of parking: the row returns to the queue with the
  // unconfirmed dispatch recorded in its attempt history, and the claim
  // CAS/lease arbitrates against any late-starting original run, exactly
  // as it does for stall-recovered rows. Returns 'requeued' so the caller
  // can mirror the row's real state.
  if (snapshot.priority === true) {
    const at = new Date(now).toISOString();
    const history = Array.isArray(snapshot.attempt_history) ? snapshot.attempt_history : [];
    const {data,error}=await db.from('paris_code_repairs').update({
      transition_guard:{id:snapshot.id,revision:snapshot.ledger_revision,from:snapshot.status,run:snapshot.workflow_run_id,kind:'monitor'},
      status:'queued',error_code:null,dispatched_at:null,
      attempt_history:[...history,{error:'REPAIR_DISPATCH_FAILED_UNCONFIRMED',retryReason:'owner-priority-redrive',at}],
      updated_at:at,
    }).eq('id',snapshot.id).eq('status','dispatched').is('workflow_run_id',null)
      .eq('attempt_count',snapshot.attempt_count).eq('updated_at',snapshot.updated_at)
      .eq('ledger_revision',snapshot.ledger_revision).select('id').maybeSingle();
    if(error)throw error;
    return data ? 'requeued' : false;
  }

  const {data,error}=await db.from('paris_code_repairs').update({
    transition_guard:{id:snapshot.id,revision:snapshot.ledger_revision,from:snapshot.status,run:snapshot.workflow_run_id,kind:'monitor'},
    status:'blocked',error_code:'REPAIR_DISPATCH_FAILED_UNCONFIRMED',
    updated_at:new Date(now).toISOString(),
  }).eq('id',snapshot.id).eq('status','dispatched').is('workflow_run_id',null)
    .eq('attempt_count',snapshot.attempt_count).eq('updated_at',snapshot.updated_at)
    .eq('ledger_revision',snapshot.ledger_revision).select('id').maybeSingle();
  if(error)throw error;
  return Boolean(data);
}

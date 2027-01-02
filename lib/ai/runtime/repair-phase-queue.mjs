/**
 * Pure lease, retry and checkpoint helpers for the durable PARIS repair-phase
 * queue. The Admin entry route only enqueues; a worker claims a leased job,
 * advances one AI turn, and persists the repair checkpoint after every turn.
 */
export const REPAIR_PHASE_LEASE_MS = 5 * 60_000;
export const REPAIR_PHASE_MAX_ATTEMPTS = 5;
export const REPAIR_PHASE_STATUSES = ['queued', 'leased', 'completed', 'failed', 'dead_letter'];

export function repairPhaseIdempotencyKey(repairId, phase, runId = 'manual') {
  if (typeof repairId !== 'string' || !repairId) throw Error('REPAIR_ID_REQUIRED');
  if (!['prepare', 'publish'].includes(phase)) throw Error('REPAIR_PHASE_INVALID');
  const run = runId == null || runId === '' ? 'manual' : String(runId);
  return `paris-repair:${repairId}:${phase}:${run}`;
}

/**
 * Failure codes this machinery itself raises, deliberately allow-listed for
 * the phase job's recorded error_code. A handler error whose message leads
 * with one of these codes (optionally behind the engine's
 * 'PARIS_PATCH_FAILED: ' prefix) IS that failure; recording the generic
 * PARIS_REPAIR_PHASE_FAILED instead destroyed the diagnosis — run
 * 51671261664's phase job carried last_error
 * 'REPAIR_WORKFLOW_AUTHORITY_REQUIRED' under the generic code, so the
 * proof re-dispatch (run 51681851186) could only report the generic code
 * and the real refusal stayed invisible from the run. Free-text messages
 * never pass: anything outside this set keeps the generic bucket, exactly
 * like the route-level allow-list in paris-phase-error.mjs.
 */
export const KNOWN_PHASE_FAILURE_CODES = new Set([
  // Run authority and claim shape (prepare/publish handlers).
  'REPAIR_WORKFLOW_AUTHORITY_REQUIRED',
  'REPAIR_ALREADY_CLAIMED',
  'REPAIR_RUN_REQUIRED',
  'REPAIR_PHASE_RUN_REQUIRED',
  'PARIS_LEASE_REQUIRED',
  'PARIS_STALE_RUN',
  'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED',
  // Checkpoint and candidate evidence (prepare handler).
  'PARIS_REPAIR_CHECKPOINT_INVALID',
  'PARIS_REPAIR_CHECKPOINT_BRANCH_CHANGED',
  'PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST',
  'REPAIR_CANDIDATE_EVIDENCE_REQUIRED',
  'COMPLETE_REPAIR_FILE_INVENTORY_REQUIRED',
  'PARIS_REPAIR_GOAL_PARTS_UNADDRESSED',
  'PARIS_REPAIR_DELIVERABLES_UNADDRESSED',
  // Publication state (publish handler).
  'REPAIR_PUBLICATION_STATE_MISMATCH',
  'INDEPENDENT_REPAIR_VALIDATION_REQUIRED',
  'EXACT_CANDIDATE_VALIDATION_RECEIPT_REQUIRED',
  'REPAIR_CANDIDATE_CHANGED_AFTER_VALIDATION',
  // Planner inner codes (the engine's PARIS_PATCH_FAILED payloads and
  // direct engine throws on a continuation turn).
  'PARIS_PLANNER_REPEATED_INSPECTION',
  'PARIS_PLANNER_PROHIBITED_EDIT_REPEAT',
  'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE',
  'PARIS_PLANNER_NO_WRITE_PROGRESS',
  'PARIS_PLANNER_DELIVERABLE_INCOMPLETE',
  'PARIS_PLANNER_NO_PROGRESS',
  'PARIS_PLANNER_REPEATED_INVALID_ACTION',
  'PARIS_PLANNER_STRATEGY_EXHAUSTED',
  'PARIS_REPAIR_PLANNING_DEADLINE_REACHED',
  'PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT',
  'PARIS_WORKFLOW_FAILED_JOB_REQUIRED',
  'PARIS_REPAIR_CHECKPOINT_SHA_REQUIRED',
  'PARIS_REPAIR_CHECKPOINT_TIME_INVALID',
  'PARIS_REPAIR_SOURCE_TREE_INVALID',
  'PARIS_SOURCE_WRITE_RECEIPT_REQUIRED',
  'PARIS_INFERENCE_RESULT_REQUIRED',
  'PARIS_INFERENCE_CONTINUATION_CLOSED',
  'PARIS_GITHUB_TRANSPORT_FAILURE',
  'PARIS_WORKFLOW_APP_AUTHORITY_REQUIRED',
  'GITHUB_APP_403_BRANCH',
  'GITHUB_APP_WRITE_PERMISSIONS_REQUIRED',
  'GITHUB_APP_WORKFLOWS_PERMISSION_REQUIRED',
  'PARIS_WORKFLOW_JOB_INVENTORY_INCOMPLETE',
  'PARIS_WORKFLOW_LOG_ID_INVALID',
  'PARIS_PROTECTED_QA_LEARNER_ATTESTATION_FAILED',
  'OWNED_MODEL_NOT_READY',
  'OWNED_MODEL_TEMPORARILY_UNAVAILABLE',
  // Execution-guard trigger rejections (paris_code_repairs writes).
  'PARIS_QUEUE_ONLY',
  'PARIS_IMMUTABLE_OWNER',
  'PARIS_IMMUTABLE_EXECUTION',
  'PARIS_STALE_EXECUTION',
  'PARIS_INVALID_TRANSITION',
  'PARIS_MONITOR_REQUIRED',
  'PARIS_WORKER_REQUIRED',
  'PARIS_REPLAY_DENIED',
  // Dispatch-admission refusals: the monitor tick already names these
  // for its own dispositions, and prepare's admission path throws the
  // same codes when a verified run meets an ineligible queued row.
  'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED',
  'PARIS_REPAIR_REPLAY_FORBIDDEN',
  // Bounded-parallelism admission (Dec 24, 2026): the house-full waiting
  // state and the per-target / legacy-slot unique-index conflicts. A raw
  // SQLSTATE must never be what the workflow sees for these — run
  // 51713678887's prepare died on a bare '23505' because the admission's
  // unique violation fell through to the code passthrough below.
  'PARIS_REPAIR_AT_CAPACITY',
  'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED',
  'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED',
  // Phase-queue internals.
  'REPAIR_PHASE_QUEUE_RECORD_REQUIRED',
  'REPAIR_PHASE_WORKER_REQUIRED',
  'REPAIR_PHASE_LEASE_INVALID',
  'REPAIR_PHASE_ATTEMPTS_EXHAUSTED',
  'REPAIR_PHASE_LEASE_EXHAUSTED',
]);

function knownPhaseFailureCode(error) {
  const carried = String(error?.code ?? '');
  if (KNOWN_PHASE_FAILURE_CODES.has(carried)) return carried;
  let message = String(error?.message ?? error ?? '');
  if (message.startsWith('PARIS_PATCH_FAILED: ')) {
    message = message.slice('PARIS_PATCH_FAILED: '.length);
  }
  // Bounded dynamic-suffix families, mirroring the route-level
  // classifier: an HTTP status is the only variable part.
  const dynamic = /^(PARIS_GITHUB_HTTP_[1-5][0-9]{2}|PARIS_WORKFLOW_LOG_READ_HTTP_[1-5][0-9]{2})$/.exec(message);
  if (dynamic) return dynamic[1];
  const lead = /^([A-Z][A-Z0-9_]{4,63})\b/.exec(message);
  return lead && KNOWN_PHASE_FAILURE_CODES.has(lead[1]) ? lead[1] : null;
}

/**
 * Which active-set unique index a PostgreSQL unique_violation (23505)
 * came from, or null when the error is not one. 'target' is the
 * per-source index that replaced the global slot (migration
 * 20261225010000); 'slot' is the retired global index, still recognised
 * so a mixed-version rollout window classifies it by name instead of
 * surfacing the raw SQLSTATE. The per-source name contains the legacy
 * name as a prefix, so it is tested first.
 */
export function parisActiveIndexViolation(error) {
  if (String(error?.code ?? '') !== '23505') return null;
  const message = String(error?.message ?? '');
  if (message.includes('paris_code_repairs_one_active_per_source')) return 'target';
  if (message.includes('paris_code_repairs_one_active')) return 'slot';
  return null;
}

export function isParisActiveTargetViolation(error) {
  return parisActiveIndexViolation(error) === 'target';
}

export function isParisActiveSlotViolation(error) {
  return parisActiveIndexViolation(error) === 'slot';
}

/** 502/503/504 gateway failures are resumable on the same repair id. */
export function classifyRepairPhaseFailure(error) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  const message = String(error?.message ?? error ?? '');
  const code = String(error?.code ?? '');
  // Bounded-parallelism conflicts classify by name before every generic
  // bucket — including the raw-code passthrough that turned the Dec 24
  // proof dispatch's 23505 into the workflow-facing 'error code'.
  const indexViolation = parisActiveIndexViolation(error);
  if (indexViolation === 'target') {
    return {resumable: false, status: 409, errorCode: 'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED'};
  }
  if (indexViolation === 'slot') {
    return {resumable: false, status: 409, errorCode: 'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED'};
  }
  // At capacity is a waiting state, not a failure: the phase job
  // requeues under its named code and a later drive retries the repair
  // once a slot frees.
  if (knownPhaseFailureCode(error) === 'PARIS_REPAIR_AT_CAPACITY') {
    return {resumable: true, status: 503, errorCode: 'PARIS_REPAIR_AT_CAPACITY'};
  }
  const resumable = status === 502 || status === 503 || status === 504 ||
    /\bHTTP\s*(?:502|503|504)\b/i.test(message) ||
    /PARIS_(?:GATEWAY|UPSTREAM|PROVIDER|INFERENCE|GITHUB)_(?:HTTP_)?(?:502|503|504|TRANSPORT|TEMPORARILY|UNAVAILABLE|FAILURE)/i.test(message) ||
    /PARIS_OPENHANDS_(?:WAIT_DEADLINE|EXECUTION_FAILED|TRANSPORT_FAILURE)/.test(message) ||
    /PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET/.test(message);
  return {
    resumable,
    status: status || (resumable ? 503 : 502),
    errorCode: knownPhaseFailureCode(error) ??
      (code || (resumable ? 'PARIS_REPAIR_PHASE_RESUMABLE' : 'PARIS_REPAIR_PHASE_FAILED')),
  };
}

export function leaseIsStale(job, now = Date.now()) {
  if (!job || job.status !== 'leased') return false;
  const expires = Date.parse(job.lease_expires_at ?? '');
  return !Number.isFinite(expires) || expires <= now;
}

export function canReclaimStaleLease(job, now = Date.now()) {
  return leaseIsStale(job, now) &&
    Number(job.attempt_count ?? 0) < Number(job.max_attempts ?? REPAIR_PHASE_MAX_ATTEMPTS);
}

export function leaseValues(job, owner, now = Date.now(), leaseMs = REPAIR_PHASE_LEASE_MS) {
  const at = new Date(now).toISOString();
  return {
    status: 'leased',
    lease_owner: owner,
    lease_expires_at: new Date(now + leaseMs).toISOString(),
    heartbeat_at: at,
    lease_count: Number(job?.lease_count ?? 0) + 1,
    updated_at: at,
  };
}

export function heartbeatValues(owner, now = Date.now(), leaseMs = REPAIR_PHASE_LEASE_MS) {
  const at = new Date(now).toISOString();
  return {
    lease_owner: owner,
    heartbeat_at: at,
    lease_expires_at: new Date(now + leaseMs).toISOString(),
    updated_at: at,
  };
}

export function shouldDeadLetter(job) {
  return Number(job?.attempt_count ?? 0) >= Number(job?.max_attempts ?? REPAIR_PHASE_MAX_ATTEMPTS);
}

export function deadLetterValues(job, error, now = Date.now()) {
  const at = new Date(now).toISOString();
  return {
    status: 'dead_letter',
    dead_lettered_at: at,
    lease_owner: null,
    lease_expires_at: null,
    last_error: String(error?.message ?? error ?? 'PARIS_REPAIR_PHASE_FAILED').slice(0, 500),
    updated_at: at,
  };
}

export function requeueValues(job, error, now = Date.now()) {
  const at = new Date(now).toISOString();
  return {
    status: 'queued',
    lease_owner: null,
    lease_expires_at: null,
    last_error: error == null ? null : String(error?.message ?? error).slice(0, 500),
    error_code: null,
    updated_at: at,
  };
}

/** A write whose response was lost must not be repeated when the checkpoint
 * already records the path or commit. */
export function uncertainWriteAlreadyRecorded(repair, write = {}) {
  const checkpoint = repair?.candidate?.checkpoint;
  if (!checkpoint) return false;
  const path = typeof write === 'string' ? write : write.path;
  const commitSha = typeof write === 'object' ? write.commitSha : undefined;
  const changed = Array.isArray(checkpoint.changedFiles) ? checkpoint.changedFiles : [];
  const commits = Array.isArray(checkpoint.commits) ? checkpoint.commits : [];
  if (path && changed.includes(path)) return true;
  if (commitSha && commits.includes(commitSha)) return true;
  return false;
}

/** The worker resumes from the repair row's last saved checkpoint, never from
 * the beginning of the repair. */
export function resumeCheckpoint(repair) {
  const checkpoint = repair?.candidate?.checkpoint;
  if (!checkpoint || typeof checkpoint !== 'object') return null;
  return {
    nextTurn: Number.isInteger(checkpoint.nextTurn) ? checkpoint.nextTurn : 0,
    headSha: checkpoint.headSha ?? null,
    changedFiles: Array.isArray(checkpoint.changedFiles) ? checkpoint.changedFiles : [],
    commits: Array.isArray(checkpoint.commits) ? checkpoint.commits : [],
  };
}

/** The repair row's lifecycle states (the paris_code_repairs status CHECK). */
export const PARIS_REPAIR_ROW_STATUSES = [
  'queued', 'dispatched', 'patching', 'validating', 'deploying',
  'verifying', 'verified', 'blocked', 'failed',
];

const REPAIR_ERROR_CODE_SHAPE = /^[A-Z][A-Z0-9_]{3,63}$/;

/**
 * Whether a fresh signed workflow run may drive `phase` for this repair
 * row. This mirrors the handlers' own entry predicates:
 * prepareParisRepair claims a 'dispatched' row with no bound run,
 * continues a 'patching' row already bound to the same run, and admits
 * a 'queued' row through the monitor's guarded queued -> dispatched
 * transition (the handler itself refuses an attempt-ineligible or
 * replay-forbidden queued row with its classified reason);
 * publishParisRepair requires a 'validating' row bound to the same run.
 * A 'blocked' row is different: the database execution guard admits no
 * blocked -> dispatched transition — it re-enters only through the
 * monitor's guarded blocked -> queued requeue and the normal
 * queued -> dispatched dispatch — so a run reaching for one is refused
 * here, before any phase job is staged.
 */
export function repairClaimableByRun(repair, phase, runId) {
  if (!repair || typeof repair.status !== 'string') return false;
  if (phase === 'prepare') {
    if (repair.status === 'queued') return true;
    if (repair.status === 'dispatched' && repair.workflow_run_id == null) return true;
    return repair.status === 'patching' && repair.workflow_run_id === runId;
  }
  if (phase === 'publish') {
    return repair.status === 'validating' && repair.workflow_run_id === runId;
  }
  return false;
}

/**
 * The classified refusal for a phase call whose repair row the calling
 * run cannot claim, or null when the run may proceed. The refusal is
 * bounded: the row's status passes only when it is one of the known
 * lifecycle states, and the row's recorded error code only when it has
 * the machinery's code shape — no free text from the row reaches the
 * workflow log.
 */
export function repairDispatchRefusal(repair, phase, runId) {
  if (repairClaimableByRun(repair, phase, runId)) return null;
  return {
    errorCode: 'PARIS_REPAIR_NOT_DISPATCHABLE',
    repairStatus: repair && PARIS_REPAIR_ROW_STATUSES.includes(repair.status)
      ? repair.status : null,
    repairErrorCode: repair && typeof repair.error_code === 'string' &&
      REPAIR_ERROR_CODE_SHAPE.test(repair.error_code) ? repair.error_code : null,
  };
}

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

/** 502/503/504 gateway failures are resumable on the same repair id. */
export function classifyRepairPhaseFailure(error) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  const message = String(error?.message ?? error ?? '');
  const code = String(error?.code ?? '');
  const resumable = status === 502 || status === 503 || status === 504 ||
    /\bHTTP\s*(?:502|503|504)\b/i.test(message) ||
    /PARIS_(?:GATEWAY|UPSTREAM|PROVIDER|INFERENCE|GITHUB)_(?:HTTP_)?(?:502|503|504|TRANSPORT|TEMPORARILY|UNAVAILABLE|FAILURE)/i.test(message) ||
    /PARIS_OPENHANDS_(?:WAIT_DEADLINE|EXECUTION_FAILED|TRANSPORT_FAILURE)/.test(message) ||
    /PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET/.test(message);
  return {
    resumable,
    status: status || (resumable ? 503 : 502),
    errorCode: code || (resumable ? 'PARIS_REPAIR_PHASE_RESUMABLE' : 'PARIS_REPAIR_PHASE_FAILED'),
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

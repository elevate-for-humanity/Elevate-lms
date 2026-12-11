/**
 * Autonomous recovery — pure policy for every stranded-work queue.
 *
 * Ground truth (live baseline 2026-12-06, §6): strands existed in EVERY
 * queue below because nothing periodically asked "how long has this row
 * sat in a non-terminal state, and what happens next?" This module is
 * that question, as a pure function. The sweeper
 * (autonomous-recovery-sweeper.mjs) applies the answers through an
 * adapter; the Supabase adapter maps them onto each table's real
 * columns/status spellings.
 *
 * Invariants:
 *  - A healthy in-flight row is NEVER classified stale: running rows are
 *    judged on heartbeat/lease where the table has them, else on
 *    updated_at, and only beyond the queue's running threshold.
 *  - Nothing is silently dropped. Every disposition is one of:
 *      retry    — requeue for another attempt (bounded, backed off)
 *      reclaim  — a dead running lease is taken back (== retry of a
 *                 running row; kept distinct in the event ledger)
 *      escalate — terminal for the sweeper: fail-with-reason where the
 *                 queue has a failure state, and ALWAYS write an
 *                 escalation event an admin can see.
 *  - Attempt ceilings hold: once attempts >= maxAttempts the only
 *    possible disposition is escalate.
 *  - awaiting-approval / waiting states are human gates, not strands:
 *    they are never retried or reclaimed. They escalate (visibility
 *    only, no status change) only past the long approval threshold.
 */

// Status spellings differ per ledger — and ai_tasks is defined TWICE in
// migrations (2024: pending/running/completed/failed/cancelled;
// gateway 20260817000001: QUEUED/IN_PROGRESS/COMPLETED/FAILED/
// PENDING_APPROVAL, agent_type check incl. the 'PARS' typo), while the
// live Dev Studio shape uses lowercase queued/running/blocked/
// awaiting_approval with attempts/error_message/tool_name columns that
// appear in NEITHER migration. Normalise case-insensitively and treat
// every spelling below as the same state. Do not "fix" a row's status
// spelling when requeueing it: write back the queue's own queued value.
export const STATUS_ALIASES = {
  queued: ['queued', 'QUEUED', 'pending', 'PENDING'],
  running: ['running', 'RUNNING', 'IN_PROGRESS', 'in_progress', 'dispatched', 'patching', 'validating', 'deploying', 'verifying'],
  awaiting: ['awaiting_approval', 'PENDING_APPROVAL', 'waiting_for_approval', 'waiting_for_user'],
  terminal: ['completed', 'COMPLETED', 'failed', 'FAILED', 'cancelled', 'canceled', 'CANCELLED', 'verified', 'published', 'archived'],
};

export function normalizeStatus(raw) {
  if (typeof raw !== 'string') return 'unknown';
  for (const [kind, spellings] of Object.entries(STATUS_ALIASES)) {
    if (spellings.includes(raw)) return kind;
  }
  // 'blocked' is deliberately not terminal and not active: it is a
  // held state owned by another process (Paris repairs, course builds).
  if (raw === 'blocked') return 'blocked';
  return 'unknown';
}

const HOUR = 3_600_000;

/**
 * Per-queue policy. Thresholds are deliberately far above any healthy
 * runtime observed in the repo (Paris in-flight state timeouts top out
 * at 60 min; ultimate leases are 300 s) and far below the observed
 * strands (weeks).
 *
 * queuedAction: what a stale queued row gets.
 *   'retry'    — stamp it claimable again now (available_at/next_attempt_at
 *                reset where the table has one) and count a recovery attempt.
 *                Worker-owned queues keep their own execution budgets.
 *   'escalate' — the sweeper must not dispatch this queue itself (Paris
 *                repairs are dispatched only by the repair monitor under
 *                its RECOVERY_BLOCKER semantics); surface it instead.
 */
export const QUEUE_POLICIES = {
  ai_tasks: {
    table: 'ai_tasks',
    queuedThresholdMs: 6 * HOUR,
    runningThresholdMs: 2 * HOUR,
    approvalThresholdMs: 72 * HOUR,
    defaultMaxAttempts: 3,
    queuedAction: 'retry',
    // Live shape carries attempts/max_attempts (Dev Studio + gateway);
    // the 2024 shape has neither — the adapter reports attempts=null and
    // the policy ceiling (defaultMaxAttempts) applies via recovery events.
    queuedStatus: 'queued',
    failedStatus: 'failed',
    failureReasonField: 'error_message',
  },
  ultimate_build_jobs: {
    table: 'ultimate_build_jobs',
    queuedThresholdMs: 6 * HOUR,
    // Lease expiry is the primary signal; this is the backstop for a
    // running row whose lease columns are null.
    runningThresholdMs: 1 * HOUR,
    approvalThresholdMs: null,
    defaultMaxAttempts: 5, // matches the table's own default
    queuedAction: 'escalate',
    queuedStatus: 'queued',
    failedStatus: 'failed',
    failureReasonField: 'last_error',
  },
  ultimate_course_builds: {
    table: 'ultimate_course_builds',
    queuedThresholdMs: null, // builds are created already 'running'
    runningThresholdMs: 24 * HOUR,
    approvalThresholdMs: null,
    // No attempts column in the base migration; the recovery migration
    // adds recovery_attempts. A build is expensive to restart blindly,
    // so the ceiling is 1 reclaim, then escalate into 'blocked' — a
    // status this table already uses in production (10 rows).
    defaultMaxAttempts: 1,
    queuedAction: 'escalate',
    queuedStatus: 'running',
    failedStatus: 'blocked',
    failureReasonField: null, // reason goes to findings + the event ledger
  },
  agentic_build_tasks: {
    table: 'agentic_build_tasks',
    queuedThresholdMs: 6 * HOUR,
    runningThresholdMs: 1 * HOUR, // lease expiry is primary, as above
    approvalThresholdMs: 72 * HOUR,
    defaultMaxAttempts: 3, // matches agentic_executor_leases default
    queuedAction: 'escalate',
    queuedStatus: 'queued',
    failedStatus: 'failed',
    failureReasonField: 'error',
  },
  paris_code_repairs: {
    table: 'paris_code_repairs',
    queuedThresholdMs: 6 * HOUR,
    // In-flight repair states are owned by the repair monitor and its
    // own per-state timeouts (code-repair-policy.mjs); the sweeper
    // never reclaims them, it only escalates a repair that has been
    // non-terminal far beyond every monitor timeout.
    runningThresholdMs: 24 * HOUR,
    approvalThresholdMs: null,
    defaultMaxAttempts: 2, // matches canRetryRepair's attempt_count<2
    // NEVER dispatch or requeue a repair from the sweeper: dispatch is
    // gated by the monitor's RECOVERY_BLOCKER semantics
    // (admin_source / admin_capability — the deployed Admin control
    // plane must be source-compatible). Escalate with that reason so an
    // admin sees the strand instead of the monitor deferring silently.
    queuedAction: 'escalate',
    queuedStatus: 'queued',
    failedStatus: 'blocked', // the ledger's own held state; sweeper never writes it
    failureReasonField: 'error_code',
  },
};

export const QUEUE_NAMES = Object.keys(QUEUE_POLICIES);

/** Exponential backoff for the next retry, capped at 6 hours. */
export function backoffMs(attempts, baseMs = 5 * 60_000) {
  const n = Math.max(0, Number.isFinite(attempts) ? attempts : 0);
  return Math.min(baseMs * 2 ** n, 6 * HOUR);
}

function ts(value) {
  const t = typeof value === 'string' || value instanceof Date ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? t : null;
}

/**
 * The timestamp that proves liveness for a row, in priority order:
 * an unexpired lease is proof of life regardless of age; then
 * heartbeat; then updated_at; then started_at/created_at.
 * Returns { alive: true } for a running row holding a live lease.
 */
export function liveness(record, now) {
  const lease = ts(record.lease_expires_at);
  if (lease !== null && lease > now) return { alive: true, since: null };
  const since =
    ts(record.heartbeat_at) ?? ts(record.updated_at) ?? ts(record.started_at) ?? ts(record.created_at);
  return { alive: false, since };
}

/**
 * Classify one row. Returns null when the sweeper must not touch it,
 * else { queue, kind, action, reason, attempts, maxAttempts, nextAttemptAt }.
 * kind: 'queued' | 'running' | 'awaiting' | 'blocked'
 * action: 'retry' | 'reclaim' | 'escalate'
 */
export function classifyRecord(queueName, record, now = Date.now()) {
  const policy = QUEUE_POLICIES[queueName];
  if (!policy || !record || typeof record.status !== 'string') return null;
  const kind = normalizeStatus(record.status);
  if (kind === 'terminal' || kind === 'unknown') return null;

  const attempts = Number.isFinite(record.attempts)
    ? record.attempts
    : Number.isFinite(record.attempt_count)
      ? record.attempt_count
      : Number.isFinite(record.recovery_attempts)
        ? record.recovery_attempts
        : 0;
  const maxAttempts = Number.isFinite(record.max_attempts) && record.max_attempts > 0
    ? record.max_attempts
    : policy.defaultMaxAttempts;

  if (kind === 'awaiting') {
    if (!policy.approvalThresholdMs) return null;
    const since = ts(record.updated_at) ?? ts(record.created_at);
    if (since === null || now - since < policy.approvalThresholdMs) return null;
    // Visibility only — a human gate is never auto-approved or retried.
    return {
      queue: queueName, kind, action: 'escalate', attempts, maxAttempts,
      reason: `${queueName}: awaiting approval for ${Math.floor((now - since) / HOUR)}h with no decision; surfaced for an admin decision, not auto-approved`,
      nextAttemptAt: null,
    };
  }

  if (kind === 'blocked') {
    // Held by another owner (e.g. Paris repair policy, course-build
    // review). The sweeper does not un-hold; Item 12 dispositions the
    // Paris backlog. Nothing to do here.
    return null;
  }

  const threshold = kind === 'queued' ? policy.queuedThresholdMs : policy.runningThresholdMs;
  if (threshold === null || threshold === undefined) return null;

  const { alive, since } = liveness(record, now);
  if (alive) return null; // live lease: healthy in-flight, never touch
  // The dispatcher already sees due jobs. Never postpone a due job on
  // each sweep, or classify planned backoff as a new execution attempt.
  let reference = kind === 'queued' ? (ts(record.created_at) ?? since) : since;
  const workerQueue = queueName === 'ultimate_build_jobs' || queueName === 'agentic_build_tasks';
  if (workerQueue && kind === 'queued') {
    const due = ts(record.available_at ?? record.next_attempt_at);
    reference = Math.max(reference ?? 0, ts(record.updated_at) ?? 0, due ?? 0) || null;
  }
  if (reference === null || now - reference < threshold) return null;

  const ageHours = Math.floor((now - reference) / HOUR);
  const exhausted = attempts >= maxAttempts;

  // Studio's executor owns attempt/token fences and ambiguous provider
  // receipts. Only the older table without worker counters uses the
  // event-derived retry budget. The leased job queues may still reclaim
  // a dead worker, but an already queued job needs no status rewrite.
  if ((queueName === 'ai_tasks' && !record._attemptsVirtual) ||
      (workerQueue && (kind === 'queued' || record.external_execution_id))) {
    return {
      queue: queueName, kind, action: 'escalate', visibilityOnly: true, attempts, maxAttempts,
      reason: `${queueName}: observed ${record.status} for ${ageHours}h at ${attempts}/${maxAttempts} worker attempts; ${exhausted ? 'attempts exhausted' : 'check worker eligibility and receipts'}; execution state unchanged`,
      nextAttemptAt: null,
    };
  }

  if (kind === 'queued') {
    if (policy.queuedAction === 'escalate') {
      return {
        queue: queueName, kind, action: 'escalate', attempts, maxAttempts,
        reason: queueName === 'paris_code_repairs'
          ? `paris_code_repairs: queued for ${ageHours}h without dispatch. Dispatch belongs to the Paris repair monitor, which defers under RECOVERY_BLOCKER (admin_source/admin_capability) while the deployed Admin control plane is not source-compatible with main; the sweeper escalates instead of dispatching so the strand is visible.`
          : `${queueName}: queued for ${ageHours}h; this queue is escalate-only for the sweeper`,
        nextAttemptAt: null,
      };
    }
    if (exhausted) {
      return {
        queue: queueName, kind, action: 'escalate', attempts, maxAttempts,
        reason: `${queueName}: queued for ${ageHours}h and recovery attempts exhausted (${attempts}/${maxAttempts}); failing with reason instead of stranding`,
        nextAttemptAt: null,
      };
    }
    return {
      queue: queueName, kind, action: 'retry', attempts, maxAttempts,
      reason: `${queueName}: queued for ${ageHours}h beyond the ${Math.round(policy.queuedThresholdMs / HOUR)}h threshold; re-stamped claimable`,
      nextAttemptAt: new Date(now + backoffMs(attempts)).toISOString(),
    };
  }

  // kind === 'running' with no live lease / heartbeat inside threshold
  if (queueName === 'paris_code_repairs') {
    return {
      queue: queueName, kind, action: 'escalate', attempts, maxAttempts,
      reason: `paris_code_repairs: in state '${record.status}' for ${ageHours}h, beyond every repair-monitor state timeout; escalated for the monitor/admin — the sweeper does not reclaim repairs`,
      nextAttemptAt: null,
    };
  }
  if (exhausted) {
    return {
      queue: queueName, kind, action: 'escalate', attempts, maxAttempts,
      reason: `${queueName}: running with no live lease/heartbeat for ${ageHours}h and attempts exhausted (${attempts}/${maxAttempts}); failing with reason instead of stranding`,
      nextAttemptAt: null,
    };
  }
  return {
    queue: queueName, kind, action: 'reclaim', attempts, maxAttempts,
    reason: `${queueName}: running with no live lease/heartbeat for ${ageHours}h; lease reclaimed and requeued`,
    nextAttemptAt: new Date(now + backoffMs(attempts)).toISOString(),
  };
}

/**
 * Idempotency signature for one disposition of one row in one stale
 * episode. A second sweep of the same unchanged row produces the same
 * signature, so the event ledger's unique constraint makes a repeat
 * sweep a no-op; a row that changes state (new updated_at / status /
 * attempts) is a new episode and may be dispositioned again.
 */
export function dispositionSignature(queueName, record, disposition) {
  return [
    queueName,
    String(record.id),
    String(record.status),
    String(record.updated_at ?? record.created_at ?? ''),
    String(disposition.attempts),
    disposition.action,
  ].join(':');
}

import {canDispatchParisRepairAttempt} from './code-repair-policy.mjs';

/**
 * Disposition machinery for the blocked PARIS repair backlog.
 *
 * Ground truth (live baseline, Dec 6 2026, live-baseline.md §6): 84 blocked
 * rows in paris_code_repairs, by error_code:
 *   SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED 33
 *   PARIS_PATCH_FAILED / TIME_BUDGET                23
 *   SOURCE_DEPENDENCY_EVIDENCE_REQUIRED            15
 *   PARIS_PATCH_FAILED / no verifiable change        4
 *   PATCH_OR_VALIDATION_FAILED                       3
 *   PARIS_PATCH_FAILED / PLANNING_DEADLINE           2
 *   SOURCE_WORKFLOW_EVIDENCE_INVALID                 2
 *   REPAIR_DISPATCH_FAILED_UNCONFIRMED               1
 *   PARIS_PATCH_FAILED / LOG_READ_404                1
 *
 * This module is the classifier + the disposition-apply routine. It
 * never invents a repair outcome: a disposition is a recorded decision
 * about a blocked row, not a claim that work was fixed. Planning is
 * pure and read-only; applying (recording dispositions and calling the
 * requeue function) happens only through applyBlockedRepairDispositions
 * under an explicit recorded authorization — without one, the apply
 * entry point stays the historical read-only report and touches no
 * database, so classifications alone never move a row.
 *
 * Dispositions:
 *  - archive_candidate: the source incident was superseded by a newer
 *    attempt of the same workflow; this row was never verified. NOTE the
 *    physical-archive constraint: paris_code_repairs_archive /
 *    archive_paris_code_repair (migration 20261123120000) refuse any row
 *    that is not verified with a release_sha, and the deletion gate refuses
 *    it too. So "archive candidate" here means the disposition is RECORDED
 *    on the row (verification.backlogDisposition) and the row stays in the
 *    ledger, blocked, until a future retention migration provides a
 *    blocked-row archive path. Nothing is deleted by this routine.
 *  - requeue_eligible: the failure belongs to the patch-generation family
 *    that failed under the pre-fix planner. The Dec 6 planner audit
 *    (R1/R2 fixes, PR #3162 and fix/paris-planner-target-gaps) changed the
 *    planner, inference budget and completion gates after these rows
 *    failed (blocked Nov 18 – Dec 5), so one bounded requeue under the
 *    current planner is warranted — subject to the per-row rules below.
 *  - write_off: terminal. The row will not be retried; the reason is
 *    recorded. If the underlying defect recurs, the monitor enqueues a NEW
 *    repair from current evidence (that is the re-derivation path, never a
 *    revival of the written-off row).
 *  - manual_review: a human must look before anything moves. Used for the
 *    unconfirmed dispatch (an upstream dispatch may have been accepted —
 *    an automatic retry could duplicate it) and for any error_code this
 *    classifier does not recognise (fail closed, never guess).
 */

export const BACKLOG_DISPOSITION_CLASSIFIER_VERSION = 'paris-backlog-disposition-v1';
export const BACKLOG_REQUEUE_RETRY_REASON = 'backlog-disposition-requeue';
/** The stamp public.requeue_fixed_paris_repairs (migration
 * 20261112190000) appends to attempt_history when IT moves a blocked row
 * back to queued: {error, at, retryReason: 'operator-fixed-error-code'}.
 * Two writers can therefore mark a row's one requeue — this routine's
 * bookkeeping above, and the database function the apply path calls —
 * and a row requeued by the function that blocks again with the same
 * error_code has spent its requeue exactly as a row this routine
 * requeued has. The already-requeued-once guard recognises both stamps
 * (the attempt budget in code-repair-policy still bounds the row either
 * way; this only aligns what counts as the one requeue). */
export const REQUEUE_FIXED_RETRY_REASON = 'operator-fixed-error-code';

const PRIOR_REQUEUE_RETRY_REASONS = new Set([
  BACKLOG_REQUEUE_RETRY_REASON,
  REQUEUE_FIXED_RETRY_REASON,
]);

const SHA = /^[a-f0-9]{40}$/;

/** Live error_codes are recorded both as `PARIS_PATCH_FAILED: <detail>`
 * (the code-repair.ts prepare path) and abbreviated with `/` in reports.
 * Normalise to the detail token so one rule set covers both spellings. */
export function patchFailureDetail(errorCode) {
  const value = String(errorCode ?? '');
  const match = /^PARIS_PATCH_FAILED\s*[:/]\s*(.+)$/.exec(value);
  return match ? match[1].trim() : null;
}

function isZeroWritePlannerCheckpoint(repair) {
  const checkpoint = repair?.candidate?.checkpoint;
  return repair?.candidate?.kind === 'planner-checkpoint' && Boolean(checkpoint) &&
    checkpoint.writes === 0 &&
    Array.isArray(checkpoint.commits) && checkpoint.commits.length === 0 &&
    Array.isArray(checkpoint.changedFiles) && checkpoint.changedFiles.length === 0 &&
    checkpoint.headSha === checkpoint.baseSha && checkpoint.complete === false;
}

function alreadyRequeuedForSameFailure(repair) {
  return (repair?.attempt_history ?? []).some(
    (entry) => PRIOR_REQUEUE_RETRY_REASONS.has(entry?.retryReason) &&
      entry?.error === repair?.error_code);
}

/**
 * Per-row reason rule for the patch-failure family. Returns a decision
 * object; the family-wide default is requeue, and each guard that demotes
 * a row to write_off names its exact reason.
 */
function classifyPatchFailure(repair, detail) {
  const base = {family: 'patch_failure', detail};
  if (repair.release_sha) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_WITH_RELEASE_SHA',
      reason: 'Row already carries a release_sha; its failure is in the deployment/verification phase, not patch generation. Requeueing patch generation cannot address it and could double-release.'};
  }
  if (repair.verification?.reconciliation?.replay === false) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_REPLAY_DISABLED',
      reason: 'Reconciliation has explicitly disabled replay for this repair (verification.reconciliation.replay === false). That recorded decision outranks the backlog requeue.'};
  }
  if (alreadyRequeuedForSameFailure(repair)) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_ALREADY_REQUEUED_ONCE',
      reason: 'This exact error_code was already requeued once by this disposition routine and failed again the same way. One bounded requeue is the budget; a second identical failure is a write-off.'};
  }
  if (!canDispatchParisRepairAttempt(repair)) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_ATTEMPT_BUDGET_EXHAUSTED',
      reason: 'Attempt budget is exhausted under canDispatchParisRepairAttempt (attempt_count >= 2 without an audited recovery receipt, or not a safe integer). The fixed planner gets no further attempt on this row.'};
  }
  if (/LOG_READ_404/.test(detail)) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_LOG_EVIDENCE_GONE',
      reason: 'The workflow log the planner needed returned 404 — the diagnostic evidence itself no longer exists, so a requeue would plan blind. If the failure recurs, the monitor enqueues a new repair against the live run and its readable log.'};
  }
  if (/TIME_BUDGET/.test(detail)) {
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_TIME_BUDGET_PRE_FIX_PLANNER',
      reason: 'Patch generation exhausted its time budget under the pre-fix planner/inference budget. The Dec 6 planner fixes changed that budget and the inspection discipline after this row failed, so one bounded requeue under the current planner is warranted.'};
  }
  if (/no verifiable change/i.test(detail)) {
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_NO_VERIFIABLE_CHANGE_PRE_FIX_PLANNER',
      reason: 'The pre-fix planner produced no verifiable change. Requeue once under the current planner, whose completion gates now refuse to stage a change-free candidate.'};
  }
  if (/PLANNING_DEADLINE/.test(detail)) {
    if (isZeroWritePlannerCheckpoint(repair) || !repair.candidate) {
      return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_PLANNING_DEADLINE_ZERO_WRITE',
        reason: 'Planning deadline reached with a zero-write checkpoint (or no candidate): nothing was committed, so a fresh generation under the current planner risks no duplicate work.'};
    }
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_PLANNING_DEADLINE_WITH_WRITES',
      reason: 'Planning deadline reached AFTER writes were committed to a candidate. Requeueing could duplicate or conflict with that committed work; the candidate stays as evidence and the row is written off.'};
  }
  return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_PRE_FIX_PLANNER',
    reason: `Patch-generation failure (${detail}) recorded under the pre-fix planner. One bounded requeue under the current planner, within the attempt budget.`};
}

/**
 * Classify one blocked row. Pure: no I/O, no mutation.
 * Returns {disposition, reasonCode, reason, family, ...} or a
 * not_blocked decision for rows outside the backlog.
 */
export function classifyBlockedRepair(repair) {
  if (!repair || repair.status !== 'blocked') {
    return {disposition: 'not_blocked', reasonCode: 'ROW_NOT_BLOCKED',
      reason: 'Only status=blocked rows are in the disposition backlog.', family: 'none'};
  }
  const errorCode = String(repair.error_code ?? '');

  if (errorCode === 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED') {
    return {disposition: 'archive_candidate', family: 'superseded',
      reasonCode: 'SOURCE_SUPERSEDED_ARCHIVE_CANDIDATE',
      reason: 'The source workflow failure this repair targeted was superseded by a newer attempt of the same workflow at the same main SHA (the queue-scan disposition that set this error_code), and this repair was never verified. The canonical incident is the newer attempt, not this row. Recorded as an archive candidate; physical archiving is blocked by the verified-only archive guard (see module header) so the row is retained, dispositioned, in the ledger.',
      evidenceRederivable: 'not_applicable'};
  }

  const detail = patchFailureDetail(errorCode);
  if (detail !== null) return classifyPatchFailure(repair, detail);

  if (errorCode === 'PATCH_OR_VALIDATION_FAILED' ||
      errorCode.startsWith('PATCH_OR_VALIDATION_FAILED')) {
    // Same family semantics as canRetryRepair: one evidence-based retry
    // only when a candidate branch exists to learn from, within budget.
    const withCandidate = {...repair, error_code: errorCode};
    if (withCandidate.release_sha) {
      return {disposition: 'write_off', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_WITH_RELEASE_SHA',
        reason: 'Row already carries a release_sha; the failure is post-release, not a patch/validation retry candidate.'};
    }
    if (repair.verification?.reconciliation?.replay === false) {
      return {disposition: 'write_off', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_REPLAY_DISABLED',
        reason: 'The recorded reconciliation explicitly disables replay for this repair.'};
    }
    if (alreadyRequeuedForSameFailure(repair)) {
      return {disposition: 'write_off', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_ALREADY_REQUEUED_ONCE',
        reason: 'This exact validation failure was already requeued once.'};
    }
    if (SHA.test(repair.candidate?.branch?.sha ?? '') && canDispatchParisRepairAttempt(repair)) {
      return {disposition: 'requeue_eligible', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_EVIDENCE_RETRY',
        reason: 'Patch/validation failure with a recorded candidate branch: the existing bounded retry (canRetryRepair semantics) feeds the failed validation evidence and the previous patch back to the current planner exactly once.'};
    }
    return {disposition: 'write_off', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
      reasonCode: 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE',
      reason: 'Patch/validation failure with no candidate branch evidence or no remaining attempt budget: there is nothing verifiable to retry from, so the row is written off. A recurrence enqueues a new repair.'};
  }

  if (errorCode === 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED') {
    return {disposition: 'write_off', family: 'dependency_evidence',
      reasonCode: 'DEPENDENCY_EVIDENCE_WRITE_OFF',
      reason: 'The repair was blocked because the source job\'s dependency evidence was required and absent. That evidence cannot be re-derived from the repair row itself — it lives in the source Course Builder job/build state. Re-derivation path: the monitor\'s queue scan re-evaluates the source job (courseDefectDisposition) and, if the defect is still live, enqueues a NEW repair carrying fresh evidence. Reviving this row would re-plan against stale dependency state.',
      evidenceRederivable: 'via_source_rescan_only__new_repair_not_this_row'};
  }

  if (errorCode === 'SOURCE_WORKFLOW_EVIDENCE_INVALID') {
    return {disposition: 'write_off', family: 'evidence_invalid',
      reasonCode: 'WORKFLOW_EVIDENCE_INVALID_WRITE_OFF',
      reason: 'The goal\'s workflow evidence was invalid (no well-formed failed-check receipt target could be derived from the original task). The evidence cannot be repaired in place: a canonical goal is regenerated by the monitor only for a current failure, as a new row. This row\'s goal can never be trusted as a repair target.',
      evidenceRederivable: 'via_canonical_goal_regeneration__new_repair_not_this_row'};
  }

  if (errorCode === 'REPAIR_DISPATCH_FAILED_UNCONFIRMED') {
    return {disposition: 'manual_review', family: 'dispatch_unconfirmed',
      reasonCode: 'DISPATCH_UNCONFIRMED_MANUAL_REVIEW',
      reason: 'The repair dispatch result was never confirmed: GitHub may have accepted the workflow dispatch. Automatic requeue could duplicate a live repair run. A human must check the paris-code-repair workflow runs for this repair id around dispatched_at before anyone requeues or writes this row off.',
      evidenceRederivable: 'manual_github_run_inspection'};
  }

  return {disposition: 'manual_review', family: 'unknown',
    reasonCode: 'UNRECOGNISED_ERROR_CODE_MANUAL_REVIEW',
    reason: `Error code ${errorCode || '(none)'} is not one of the nine codes in the settled Dec 6 backlog. Fail closed: no automatic disposition is applied to a code this classifier was not built for.`,
    evidenceRederivable: 'manual'};
}

/** The proposed disposition for comparison with recorded decisions. */
export function backlogDispositionRecord(repair, decidedAt) {
  const decision = classifyBlockedRepair(repair);
  return {
    disposition: decision.disposition,
    reasonCode: decision.reasonCode,
    reason: decision.reason,
    family: decision.family,
    errorCode: repair?.error_code ?? null,
    classifierVersion: BACKLOG_DISPOSITION_CLASSIFIER_VERSION,
    decidedAt,
    ...(decision.evidenceRederivable ? {evidenceRederivable: decision.evidenceRederivable} : {}),
  };
}

function sameDisposition(a, b) {
  return Boolean(a) && Boolean(b) &&
    a.disposition === b.disposition && a.reasonCode === b.reasonCode &&
    a.errorCode === b.errorCode && a.classifierVersion === b.classifierVersion;
}

/**
 * Pure plan over a set of blocked rows: one entry per row with the action
 * the routine would take. `action: 'none'` means the row already carries
 * exactly this disposition (idempotency) or is out of scope.
 */
export function planBlockedRepairDispositions(rows, decidedAt = new Date().toISOString()) {
  const decisions = [];
  const counts = {archive_candidate: 0, requeue_eligible: 0, write_off: 0, manual_review: 0, not_blocked: 0};
  for (const repair of rows ?? []) {
    const record = backlogDispositionRecord(repair, decidedAt);
    counts[record.disposition] = (counts[record.disposition] ?? 0) + 1;
    const already = sameDisposition(repair?.verification?.backlogDisposition, record);
    decisions.push({
      id: repair?.id ?? null,
      ...record,
      action: record.disposition === 'not_blocked' || already ? 'none' : 'apply',
    });
  }
  return {decisions, counts};
}

export const BACKLOG_DISPOSITION_APPLY_POLICY = 'paris-backlog-disposition-apply-v1';
export const BACKLOG_DISPOSITION_AUTO_APPROVAL_BASIS = 'paris-corrective-repair-auto-approval-v1';

/**
 * The recorded authorization for one disposition-apply run. Owner policy
 * (Elizabeth Greene, 2026-12-10): corrective PARIS repairs do not wait on
 * a person; the approval is granted BY POLICY and recorded as an
 * automatic approval with its evidence — the run's emitted report, which
 * echoes this record. This helper mints that record; persisting anything
 * still requires passing it explicitly to applyBlockedRepairDispositions.
 * A bare write flag (e.g. {dryRun: false}) is NOT authorization and never
 * has been: historical classifications provide no replay authority, so
 * the apply path opens only for a record of exactly this shape.
 */
export function automaticBacklogDispositionAuthorization(
  {actor = 'paris-repair-backlog-apply', now = new Date().toISOString()} = {},
) {
  return {
    authorized: true,
    approval: 'automatic',
    policy: BACKLOG_DISPOSITION_APPLY_POLICY,
    basis: BACKLOG_DISPOSITION_AUTO_APPROVAL_BASIS,
    authorizedBy: actor,
    authorizedAt: now,
  };
}

export function isBacklogDispositionApplyAuthorization(value) {
  return Boolean(value) && typeof value === 'object' &&
    value.authorized === true && value.approval === 'automatic' &&
    value.policy === BACKLOG_DISPOSITION_APPLY_POLICY &&
    typeof value.authorizedBy === 'string' && value.authorizedBy.length > 0 &&
    typeof value.authorizedAt === 'string' && !Number.isNaN(Date.parse(value.authorizedAt));
}

function dispositionRecordOf(decision) {
  const {id: _id, action: _action, ...record} = decision;
  return record;
}

/**
 * Apply the disposition plan for a set of blocked rows.
 *
 * Without a valid authorization record this is the historical read-only
 * report: it returns the plan with dryRun: true and never touches `db`,
 * including for callers that pass a write flag.
 *
 * With one, the authorized operations routine runs:
 *  1. every decision with action 'apply' is recorded on its row as
 *     verification.backlogDisposition (merged over the row's existing
 *     verification; the write is guarded on the row still being
 *     blocked). Decisions whose disposition is already recorded are
 *     'none' in the plan and are not rewritten (idempotent re-runs).
 *  2. the distinct error_codes of ALL requeue_eligible decisions in the
 *     plan are collected and public.requeue_fixed_paris_repairs(text[])
 *     is called exactly once with that array. Collecting from the whole
 *     plan — not only newly recorded rows — makes a re-run after a crash
 *     between recording and requeueing safe: the function itself only
 *     moves rows still blocked with those codes and reports what it
 *     moved, and the classifier's guards (attempt budget, already-
 *     requeued-once, replay-disabled) keep any row that failed again
 *     after a requeue out of requeue_eligible entirely. manual_review
 *     rows — including every unrecognised error_code, which fails closed
 *     to manual_review — are recorded but NEVER reach the requeue call.
 *  3. the returned report is the run's evidence: plan counts, recorded
 *     count, the requeue code set, how many rows the requeue function
 *     actually moved, any per-row record errors, any requeue error
 *     (e.g. the function's own PARIS_REPAIR_IN_PROGRESS refusal while a
 *     repair is active), and the authorization record.
 *
 * Recording runs before the requeue so a crash between them loses
 * nothing: dispositions are already durable decisions, and step 2's
 * whole-plan collection requeues on the next authorized run.
 */
export async function applyBlockedRepairDispositions(
  db, rows, {authorization = null, now = new Date().toISOString()} = {},
) {
  const plan = planBlockedRepairDispositions(rows, now);
  if (!isBacklogDispositionApplyAuthorization(authorization)) {
    return {...plan, applied: 0, recorded: 0, requeued: 0,
      requeueErrorCodes: [], requeueError: null, recordErrors: [],
      dryRun: true, authorization: null};
  }
  const byId = new Map((rows ?? []).map((repair) => [repair?.id ?? null, repair]));
  let recorded = 0;
  const recordErrors = [];
  for (const decision of plan.decisions) {
    if (decision.action !== 'apply') continue;
    const repair = byId.get(decision.id);
    const verification = {
      ...(repair?.verification ?? {}),
      backlogDisposition: dispositionRecordOf(decision),
    };
    const {error} = await db.from('paris_code_repairs')
      .update({verification})
      .eq('id', decision.id)
      .eq('status', 'blocked');
    if (error) {
      recordErrors.push({id: decision.id, error: String(error.message ?? error)});
      continue;
    }
    recorded += 1;
  }
  const requeueErrorCodes = [...new Set(
    plan.decisions
      .filter((decision) => decision.disposition === 'requeue_eligible')
      .map((decision) => decision.errorCode),
  )].sort();
  let requeued = 0;
  let requeueError = null;
  if (requeueErrorCodes.length > 0) {
    const {data, error} = await db.rpc('requeue_fixed_paris_repairs', {p_error_codes: requeueErrorCodes});
    if (error) requeueError = String(error.message ?? error);
    else requeued = Array.isArray(data) ? data.length : 0;
  }
  return {...plan, applied: recorded, recorded, requeued,
    requeueErrorCodes, requeueError, recordErrors,
    dryRun: false, authorization};
}

export {SHA as BACKLOG_SHA_PATTERN};

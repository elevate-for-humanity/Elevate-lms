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
 * This module is the classifier + the idempotent routine that records each
 * disposition. It never invents a repair outcome: a disposition is a
 * recorded decision about a blocked row, not a claim that work was fixed.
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
    (entry) => entry?.retryReason === BACKLOG_REQUEUE_RETRY_REASON &&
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
    if (repair.candidate?.branch?.sha && canDispatchParisRepairAttempt(repair)) {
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

/** The disposition record written onto verification.backlogDisposition. */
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

/**
 * Idempotent applier. `db` is the Supabase admin client (or a test fake
 * with the same chain shape). Every write is a compare-and-swap on
 * (id, status='blocked', error_code, ledger_revision when present), so a
 * row that moved since the scan is never overwritten — it is reported in
 * `stale` and the next run re-plans from its fresh state.
 *
 * - requeue_eligible rows move to status='queued' with error_code cleared
 *   and the requeue recorded in attempt_history (the original error is
 *   preserved there verbatim). They are NOT dispatched by this routine;
 *   the normal monitor tick owns dispatch and its attempt-budget guard.
 * - every other disposition stays status='blocked'; only
 *   verification.backlogDisposition is written.
 * Running the routine twice over the same rows changes nothing the second
 * time: requeued rows are no longer blocked, and recorded rows plan to
 * action 'none'.
 */
export async function applyBlockedRepairDispositions(db, rows, {now = new Date().toISOString(), dryRun = false} = {}) {
  const {decisions} = planBlockedRepairDispositions(rows, now);
  const byId = new Map((rows ?? []).map((row) => [row.id, row]));
  const summary = {applied: 0, requeued: 0, recorded: 0, skipped: 0, stale: 0, dryRun};
  for (const decision of decisions) {
    if (decision.action === 'none') { summary.skipped++; continue; }
    if (dryRun) { summary.applied++; if (decision.disposition === 'requeue_eligible') summary.requeued++; else summary.recorded++; continue; }
    const repair = byId.get(decision.id);
    const {classifierVersion, decidedAt, ...record} = decision;
    const disposition = {disposition: record.disposition, reasonCode: record.reasonCode, reason: record.reason,
      family: record.family, errorCode: record.errorCode, classifierVersion, decidedAt,
      ...(record.evidenceRederivable ? {evidenceRederivable: record.evidenceRederivable} : {})};
    const values = decision.disposition === 'requeue_eligible'
      ? {status: 'queued', error_code: null,
         attempt_history: [...(repair.attempt_history ?? []),
           {error: repair.error_code, at: repair.updated_at ?? now, retryReason: BACKLOG_REQUEUE_RETRY_REASON}],
         verification: {...(repair.verification ?? {}), backlogDisposition: disposition},
         updated_at: now}
      : {verification: {...(repair.verification ?? {}), backlogDisposition: disposition}, updated_at: now};
    let write = db.from('paris_code_repairs').update(values)
      .eq('id', repair.id).eq('status', 'blocked');
    write = repair.error_code == null ? write.is('error_code', null) : write.eq('error_code', repair.error_code);
    if (Number.isSafeInteger(repair.ledger_revision)) write = write.eq('ledger_revision', repair.ledger_revision);
    const {data, error} = await write.select('id').maybeSingle();
    if (error) throw error;
    if (!data) { summary.stale++; continue; }
    summary.applied++;
    if (decision.disposition === 'requeue_eligible') summary.requeued++; else summary.recorded++;
  }
  return summary;
}

export {SHA as BACKLOG_SHA_PATTERN};

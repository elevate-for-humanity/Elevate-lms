import {countActiveRepairs} from './active-repair-inventory.mjs';
import {queuedWorkflowRepairTarget} from './deployment-repair-events.mjs';
import {canDispatchParisRepairAttempt, maxConcurrentParisRepairs, normaliseRawTransportErrorCode} from './code-repair-policy.mjs';
import {isCourseDependencyFailure} from './course-repair-policy.mjs';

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
 * The operations command records decisions. Only the signed monitor
 * supplies the live branch proof needed to queue a bounded replay.
 * Neither operation certifies a repair.
 *
 * Dispositions:
 *  - archive_candidate: a distinct successful workflow run was recorded
 *    for the superseded source. This row was never verified. NOTE the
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
 *    an automatic retry could duplicate it) and the other named
 *    human-decision families. Since classifier v7 (Dec 31, 2026) it is
 *    NOT used for an error_code this classifier does not recognise:
 *    unrecognised codes are the machinery's own output and take the
 *    bounded ungated requeue in the fall-through below, never a park.
 *
 * Dec 12 2026 extensions (E1–E6, from the row-level triage of the live
 * 98-row backlog — paris-ledger-clearing-20261212, triage.md §7.2). The
 * Dec 6 token spellings drifted as the engine evolved, and five families
 * were reaching the wrong disposition or the wrong reason:
 *  E1 the no-verifiable-change family re-spelled as a message string
 *     ("finished without a verifiable repository change.") gets its own
 *     rule and reason code instead of the generic fall-through.
 *  E2 the settled LOG_READ_404 rule's regex no longer matched the
 *     re-spelled token PARIS_WORKFLOW_LOG_READ_HTTP_404, so a row whose
 *     evidence is gone was wrongly requeue-eligible; the match is widened
 *     to /LOG_READ.*404/ and the designed write-off fires.
 *  E3 the already-requeued guard recognised only this routine's own
 *     stamp; it now recognises ANY prior recovery retry recorded in
 *     attempt_history (an entry carrying a retryReason) whose recorded
 *     error equals the current error_code — such a retry already
 *     consumed the one bounded recovery.
 *  E4 PARIS_PLANNER_BARRED_EDIT_REPEAT gets a dedicated rule: requeue
 *     under the current planner with the checkpoint's barredEdits ledger
 *     carried forward; a second identical block demotes via E3's guard.
 *  E5 provider recovery must respect the dispatch budget and preserve
 *     committed work for the existing recovery controller.
 *  E6 a raw AbortError message stored as error_code is normalised to
 *     PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT (see
 *     normaliseRawTransportErrorCode in code-repair-policy.mjs) and
 *     classified by the patch-failure rules; the prepare-path emitter
 *     now stores the namespaced code in the first place.
 */

// v4 (Dec 28 2026, queue-completion Item 6): the planner gates'
// settles (NO_WRITE_PROGRESS, REPEATED_INVALID_ACTION, NO_PROGRESS,
// DELIVERABLE_INCOMPLETE and its prose spelling, STRATEGY_EXHAUSTED,
// PROHIBITED_EDIT_REPEAT) and PARIS_GITHUB_TRANSPORT_FAILURE get
// named rules instead of the PATCH_FAILURE_UNKNOWN_DETAIL
// fall-through, whose manual_review verdict the auto-advance gate
// turned into an indefinite block for transient and resume-class
// failures. The version bump makes rows already recorded under v3
// re-plan under the new rules (sameDisposition compares the version).
//
// v7 (Dec 31 2026, owner directive — "get rid of the gated"): the
// unknown-code fall-through no longer returns manual_review. An
// error_code this classifier does not recognise is the machinery's
// own output by definition (every code in the ledger was written by
// this system), and parking it for a human froze the Dec 31 proof
// repair at UNRECOGNISED_ERROR_CODE_MANUAL_REVIEW for a code the
// system itself produced (PARIS_INVALID_TRANSITION, before its named
// rule existed). The fall-through now requeues once — the current
// machinery retries the row on its merits — and a second identical
// failure after that recorded requeue writes the row off, with a
// recurrence enqueueing a fresh repair generation. Named
// manual_review rules for known families (dispatch-unconfirmed,
// attempt budget, release ownership, source state) are unchanged:
// those are recorded human-decision holds, not unrecognised codes.
export const BACKLOG_DISPOSITION_CLASSIFIER_VERSION = 'paris-backlog-disposition-v8';
// Evidence age for the REPAIR_INPROCESS_RUN_FAILED gate release
// (Dec 28, 2026, queue-completion Item 3): the settle itself already
// proved the run failed; one hour keeps a just-settled row gated
// through a full detector cycle.
export const REPAIR_INPROCESS_RUN_FAILED_EVIDENCE_AGE_MS = 3600 * 1000;
// Paris in-process run ids start at this floor (PARIS_INPROCESS_RUN_ID_FLOOR
// in code-repair.ts); GitHub workflow run ids sit far below it.
export const PARIS_INPROCESS_RUN_ID_FLOOR = 9000000000000;
function inProcessRunIdEvidence(runId) {
  return Number.isSafeInteger(runId) && runId >= PARIS_INPROCESS_RUN_ID_FLOOR;
}
export const BACKLOG_REQUEUE_RETRY_REASON = 'backlog-disposition-requeue';
// Historical RPC stamps also consume the retry allowance.
export const REQUEUE_FIXED_RETRY_REASON = 'operator-fixed-error-code';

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
    SHA.test(checkpoint.baseSha ?? '') && checkpoint.headSha === checkpoint.baseSha && checkpoint.complete === false;
}

// Normalise raw and namespaced error spellings to one comparison key.
function failureKey(code) {
  const normalised = normaliseRawTransportErrorCode(code) ?? code;
  return patchFailureDetail(normalised) ?? normalised;
}

/**
 * E3 (Dec 12 2026): the one bounded recovery for a failure is consumed by
 * ANY recorded recovery retry, not only by this routine's own requeue.
 * attempt_history entries that carry a retryReason are recovery retries
 * by construction (the disposition routine's backlog-disposition-requeue,
 * the requeue function's operator-fixed-error-code, and the engine's
 * recovery stamps such as zero-write-planner-v2 all record one; original
 * attempts and ledger events do not). A retry whose recorded error
 * equals the current error_code means this exact failure already had its
 * recovery attempt and blocked again the same way.
 */
function alreadyRequeuedForSameFailure(repair) {
  return (repair?.attempt_history ?? []).some(
    (entry) => typeof entry?.retryReason === 'string' && entry.retryReason !== '' &&
      failureKey(entry.error) === failureKey(repair.error_code));
}

/** Prior attempts that settled under the SAME failure key as the
 * current error_code, whether or not a recovery retry stamped them.
 * The blocked-scan redrive re-claims rows without leaving the backlog
 * requeue's retryReason, so the E3 guard above cannot see those
 * cycles; this count can. */
function priorIdenticalSettles(repair) {
  return (repair?.attempt_history ?? []).filter(
    (entry) => typeof entry?.error === 'string' &&
      failureKey(entry.error) === failureKey(repair.error_code)).length;
}

/**
 * Per-row reason rule for the patch-failure family. Returns a decision
 * object; unknown details take the bounded ungated requeue (classifier
 * v7, Dec 31, 2026), and each guard that demotes a row to write_off
 * names its exact reason.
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
    // Fresh-generation law (owner order, Jan 1, 2027: "none of the
    // repairs die instead of landing" — a failed generation re-enters
    // as a fresh cycle automatically instead of ending at the
    // one-recovery write-off; attempt counts never cap claims, Dec 26,
    // 2026). The consumed recovery is recorded, not terminal: the row
    // re-enters under the current planner as a new generation. The
    // release-safety write-offs (committed release, recorded
    // no-replay) are decided by their own branches above and stand.
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION',
      reason: 'This exact error_code already consumed a recovery retry (recorded in attempt_history) and failed again the same way. Under the fresh-generation law the row re-enters as a new generation under the current planner instead of being written off; the queue and the concurrency cap pace the cycles.'};
  }
  if (detail === 'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE') {
    // Provider recovery needs live health and source evidence from the signed monitor.
    // An exhausted or modified checkpoint cannot start another patch attempt.
    if (!canDispatchParisRepairAttempt(repair) || (repair.candidate && !isZeroWritePlannerCheckpoint(repair))) {
      return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_INFERENCE_OUTAGE_CHECKPOINT_REVIEW',
        reason: 'Provider outage. Preserve the checkpoint and review committed work and dispatch budget before recovery.'};
    }
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_PROVIDER_PREFLIGHT_REQUIRED',
      reason: 'Only the signed provider recovery path may retry after provider and source health checks.'};
  }
  if (detail === 'PARIS_GITHUB_TRANSPORT_FAILURE') {
    // Item 6 (Dec 28 2026): a GitHub transport exhaustion is transient
    // (the phase classifier marks it resumable, 503), but as an
    // unlisted detail it fell through to PATCH_FAILURE_UNKNOWN_DETAIL
    // and the auto-advance gate held the row blocked indefinitely.
    // Like the inference outage above, only the signed provider
    // recovery path may retry it — after its health/identity
    // preflight — so the backlog disposition names that wait instead
    // of an unrecognised-detail review.
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_GITHUB_TRANSPORT_PREFLIGHT_REQUIRED',
      reason: 'GitHub transport failure. Only the signed provider recovery path may retry after provider and GitHub identity health checks.'};
  }
  if (!canDispatchParisRepairAttempt(repair)) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_ATTEMPT_BUDGET_EXHAUSTED',
      reason: 'The row is claim-inadmissible under canDispatchParisRepairAttempt only because it carries a committed release, a recorded no-replay disposition, or a malformed attempt count. Attempt counts no longer cap claims (owner directive, Dec 26, 2026), so the fixed planner gets no further attempt on this row for one of those named reasons alone.'};
  }
  if (/^(?:LOG_READ_404|PARIS_WORKFLOW_LOG_READ_HTTP_404)$/.test(detail)) {
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_LOG_EVIDENCE_GONE',
      reason: 'The workflow log the planner needed returned 404 — the diagnostic evidence itself no longer exists, so a requeue would plan blind. If the failure recurs, the monitor enqueues a new repair against the live run and its readable log.'};
  }
  if (/^(?:PARIS_REPAIR_TURN_EXCEEDS_)?TIME_BUDGET$/.test(detail)) {
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_TIME_BUDGET_PRE_FIX_PLANNER',
      reason: 'Patch generation exhausted its time budget under the pre-fix planner/inference budget. The Dec 6 planner fixes changed that budget and the inspection discipline after this row failed, so one bounded requeue under the current planner is warranted.'};
  }
  if (detail === 'PARIS_REPAIR_TIMEOUT') {
    // E6 companion (Dec 12 2026): the namespaced transport-timeout code —
    // stored natively by the fixed prepare emitter, and the code raw
    // AbortError messages normalise to in classifyBlockedRepair.
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_REPAIR_TIMEOUT_TRANSIENT',
      reason: 'The attempt died on a transport timeout before producing a patch — a transient failure, not a patch outcome. One bounded requeue under the current planner.'};
  }
  if (/^Internal engineering finished without a verifiable (repository )?change[.]?$/i.test(detail)) {
    // E1 (Dec 12 2026): the message-string spelling of the
    // no-verifiable-change family ("Internal engineering finished
    // without a verifiable repository change."), which the settled
    // regex below does not match. Same semantics, own reason code, so
    // the ledger records the family's true reason instead of the
    // generic fall-through's.
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_WITHOUT_VERIFIABLE_CHANGE_PRE_FIX_PLANNER',
      reason: 'The pre-fix engine finished without a verifiable repository change (message-string spelling of the no-verifiable-change family). Requeue once under the current planner, whose completion gates now refuse to stage a change-free candidate.'};
  }
  if (/^no verifiable change$/i.test(detail)) {
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_NO_VERIFIABLE_CHANGE_PRE_FIX_PLANNER',
      reason: 'The pre-fix planner produced no verifiable change. Requeue once under the current planner, whose completion gates now refuse to stage a change-free candidate.'};
  }
  if (/^(?:PLANNING_DEADLINE|PARIS_REPAIR_PLANNING_DEADLINE_REACHED)$/.test(detail)) {
    if (isZeroWritePlannerCheckpoint(repair) || !repair.candidate) {
      return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_PLANNING_DEADLINE_ZERO_WRITE',
        reason: 'Planning deadline reached with a zero-write checkpoint (or no candidate): nothing was committed, so a fresh generation under the current planner risks no duplicate work.'};
    }
    return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_PLANNING_DEADLINE_WITH_WRITES',
      reason: 'Planning deadline reached AFTER writes were committed to a candidate. Requeueing could duplicate or conflict with that committed work; the candidate stays as evidence and the row is written off.'};
  }
  if (detail === 'PARIS_PLANNER_REPEATED_INSPECTION') {
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_REPEATED_INSPECTION',
      reason: 'The planner exhausted its inspection budget. Preserve the checkpoint and verify source discovery, current workflow evidence and serving build through the dedicated planner recovery path.'};
  }
  if (detail === 'PARIS_PLANNER_BARRED_EDIT_REPEAT') {
    // E4 (Dec 12 2026): the pre-fix planner repeated an edit the engine
    // had already barred and was stopped with zero writes. The Dec 10
    // planner fixes (attempt ledger + strategy rotation) are the
    // remedy, and prepareParisRepair already carries a checkpoint's
    // barredEdits ledger forward across a rebase — the requeue must run
    // under the current planner with that ledger intact, so the barred
    // edit stays barred. A second identical block is demoted by the
    // already-recovered guard above (E3).
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_BARRED_EDIT_REPEAT_CURRENT_PLANNER',
      reason: 'The pre-fix planner repeated a barred edit and was stopped with zero writes. Requeue once under the current planner (Dec 10 attempt ledger + strategy rotation), with the checkpoint\'s barredEdits ledger carried forward so the barred edit stays barred. A second identical block on this row demotes to write-off via the already-recovered guard.'};
  }
  if (/^PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE(?::\s|$)/.test(detail)) {
    // Terminal home for a sustained no-change verdict on a state signal
    // (Dec 29, 2026): when the repair's own recorded diagnostic is a
    // dependency/state-class signal (course-repair-policy's pattern —
    // source revision, successor-required, authorization, owner pause)
    // the planner's "no justified change exists" is the CORRECT final
    // answer, and it was already given once: a prior attempt settled
    // under this same failure key. A second identical settle writes
    // the row off terminally instead of requeueing it into the same
    // loop (the 32 source-revision rows cycled Dec 23–29 with no exit).
    // The planner's stated reason is preserved verbatim in this
    // record's reason and in the row's error_code — the ledger must
    // forever show the answer was "no justified change exists," never
    // a bare failure stamp. Genuine code diagnostics keep the bounded
    // requeue below unchanged.
    if ((isCourseDependencyFailure(repair?.goal) || isCourseDependencyFailure(detail)) &&
        priorIdenticalSettles(repair) >= 1) {
      const plannerReason = detail.replace(/^PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE(?::\s*)?/, '').trim();
      return {...base, disposition: 'write_off', reasonCode: 'PATCH_FAILURE_PLANNER_NO_CHANGE_DEPENDENCY_WRITE_OFF',
        reason: 'Terminal write-off: the diagnostic on this repair is a dependency/state signal, not a code defect, and the planner has now returned the same no-change verdict on it more than once. The planner\'s stated reason, preserved verbatim: "' + plannerReason + '" The remedy is source reconciliation through the dependency path; if the underlying failure recurs as a genuine code defect, the monitor enqueues a fresh repair against the live evidence.'};
    }
    // (Dec 13 2026): the named settle the current engine records when a
    // planner completes with zero writes a second time — after the one
    // corrective turn the completion contract now grants. The detail
    // may carry the planner's stated reason after the code; the reason
    // is preserved evidence, not a different failure. This is NOT the
    // pre-fix generic no-verifiable-change string: the zero-write
    // resume class (canResumeZeroWritePlannerRepair) admits this code,
    // and the corrective-turn contract is the remedy for the behaviour,
    // so one bounded requeue under the current planner is warranted.
    // A second identical block on this row demotes via the
    // already-recovered guard above.
    return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_PLANNER_COMPLETED_WITHOUT_CHANGE',
      reason: 'The planner completed with zero writes after its corrective turn and the attempt settled under the named PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE code, with the planner\'s stated reason preserved in the recorded error. The zero-write resume class admits this code; requeue once under the current planner, whose completion contract now refuses to settle a zero-write completion silently.'};
  }
  if (detail === 'PARIS_PLANNER_NO_WRITE_PROGRESS' ||
      detail === 'PARIS_PLANNER_REPEATED_INVALID_ACTION' ||
      detail === 'PARIS_PLANNER_NO_PROGRESS') {
    // Item 6 (Dec 28 2026): the planner gates' own settles. Each fires
    // only on a session that committed nothing the gate governs (the
    // write-progress gate and the no-progress cutoff settle sessions
    // whose durable evidence never grew; the invalid-action settle
    // fires on consecutive unparseable proposals), and the zero-write
    // resume class now admits all three codes on its immutable
    // zero-write checkpoint terms. As unlisted details they previously
    // fell through to PATCH_FAILURE_UNKNOWN_DETAIL and the auto-
    // advance gate held the rows blocked indefinitely. One bounded
    // requeue under the current planner; the generic guards above
    // this classifier (attempt count, non-zero-write candidate) still
    // demote any row whose checkpoint is not the zero-write shape,
    // and a second identical block demotes via the already-recovered
    // guard (E3).
    const reasonCode = detail === 'PARIS_PLANNER_NO_WRITE_PROGRESS'
      ? 'PATCH_FAILURE_NO_WRITE_PROGRESS_CURRENT_PLANNER'
      : detail === 'PARIS_PLANNER_REPEATED_INVALID_ACTION'
        ? 'PATCH_FAILURE_REPEATED_INVALID_ACTION_CURRENT_PLANNER'
        : 'PATCH_FAILURE_NO_PROGRESS_CURRENT_PLANNER';
    return {...base, disposition: 'requeue_eligible', reasonCode,
      reason: 'The planner settled under its own named gate (' + detail + ') with no committed change the gate governs. The zero-write resume class admits this code; requeue once under the current planner. A second identical block on this row demotes to write-off via the already-recovered guard.'};
  }
  if (detail === 'Repair requires an application correction and a regression test before independent validation.') {
    // The deliverables gate's prose spelling (the session-end settle
    // the deliverable-gate resume class matches verbatim). Same
    // family as PARIS_PLANNER_DELIVERABLE_INCOMPLETE below: the live
    // class owns eligible rows; a row reaching this classifier was
    // not admitted and needs the same named review instead of the
    // unrecognised-detail fall-through.
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_DELIVERABLE_INCOMPLETE_REVIEW',
      reason: 'The session ended at the deliverables gate (prose spelling) and the deliverable-gate resume class did not admit this row. Preserve the checkpoint branch as evidence and review the stranded correction before any further attempt.'};
  }
  if (detail === 'PARIS_PLANNER_DELIVERABLE_INCOMPLETE') {
    // The deliverable gate's settle: a correction is committed and
    // stranded on the checkpoint branch. The live deliverable-gate
    // resume class owns eligible rows (committed correction, no test,
    // serving-build proof, single marker); a row reaching the backlog
    // classifier is one that class did not admit, so it needs named
    // review — not the unrecognised-detail fall-through it previously
    // received.
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_DELIVERABLE_INCOMPLETE_REVIEW',
      reason: 'The planner committed a source correction but never created the regression test, and the deliverable-gate resume class did not admit this row. Preserve the checkpoint branch as evidence and review the stranded correction before any further attempt.'};
  }
  if (detail === 'PARIS_PLANNER_STRATEGY_EXHAUSTED') {
    // The strategy breaker's settle. The only automatic resume is the
    // deliberately fingerprint-scoped, serving-build-gated attempt-3
    // class for one audited proof row; every other row with this code
    // is an owner decision, named here instead of the generic
    // unrecognised-detail bucket.
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_STRATEGY_EXHAUSTED_REVIEW',
      reason: 'The planner exhausted its strategy breaker (repeated edits the budget had already stopped). Outside the one fingerprint-scoped audited resume class, this row is an owner decision. Preserve the checkpoint and its barred-edit ledger.'};
  }
  if (detail === 'PARIS_PLANNER_PROHIBITED_EDIT_REPEAT') {
    // The planner kept proposing an edit at a safeguard-prohibited
    // path after the attempt ledger's bounded refusals. The refusal is
    // final for that path by design; the row is terminal for its
    // recorded goal shape unless a human re-scopes the repair. Named
    // review, not the unrecognised-detail bucket.
    return {...base, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_PROHIBITED_EDIT_REPEAT',
      reason: 'The planner repeatedly proposed an edit at a safeguard-prohibited path and the attempt ledger escalated. The safeguard refusal is final; re-scope the repair by hand or write it off — never relax the path guard to admit it.'};
  }
  // Ungated unknown-detail fall-through (owner directive, Dec 31,
  // 2026 — classifier v7): an unlisted planner detail is still the
  // machinery's own output, so it takes the same bounded requeue as
  // the named transient details instead of a manual-review park. The
  // guards above and in the caller keep the bound: a second identical
  // failure is written off by the already-requeued guard at this
  // function's head, a non-zero-write candidate still demotes to the
  // checkpoint review that preserves committed work, and a third
  // generic attempt still demotes to the specialized-recovery review.
  return {...base, disposition: 'requeue_eligible', reasonCode: 'PATCH_FAILURE_UNKNOWN_DETAIL',
    reason: 'Unrecognised patch failure detail: no named rule covers it, and it is not parked for human review — the row requeues once under the current planner, with the evidence preserved on the row for diagnosis.'};
}

// The queue uses the same supersession code for failed, missing and
// successful replacements. Only a documented success merits archive review.
function classifySupersededWorkflow(repair) {
  const evidence = repair.verification?.queuedWorkflowEvidence;
  const source = queuedWorkflowRepairTarget(repair.goal);
  const review = {family: 'superseded', disposition: 'manual_review'};
  const incomplete = {...review, reasonCode: 'SOURCE_SUCCESSOR_RECEIPT_REQUIRED',
    reason: 'The source or replacement evidence is incomplete or contradictory. Reconcile the workflow receipts.'};
  if (!source || evidence?.sourceRunId !== source.runId || evidence.verified !== false ||
      !SHA.test(evidence.currentMainSha ?? '')) return incomplete;
  const receipt = {sourceRunId: source.runId, checkedMainSha: evidence.currentMainSha};
  if (evidence.state === 'superseded-no-current-execution') {
    if (evidence.currentRunId != null || evidence.currentConclusion != null ||
        evidence.currentMainSha === source.sha) return incomplete;
    return {...review, ...receipt, reasonCode: 'SOURCE_SUCCESSOR_MISSING',
      reason: 'No replacement run was recorded. Check the current workflow before considering archive.'};
  }
  if (!Number.isSafeInteger(evidence.currentRunId) || evidence.currentRunId < 1 ||
      evidence.currentRunId === source.runId) return incomplete;
  const successor = {...receipt, successorRunId: evidence.currentRunId, successorSha: evidence.currentMainSha};
  if (evidence.state === 'superseded-current-failure' && evidence.currentConclusion === 'failure' &&
      evidence.currentMainSha !== source.sha) {
    return {...review, ...successor, reasonCode: 'SOURCE_SUCCESSOR_FAILED',
      reason: 'The replacement workflow failed. Reconcile its incident and latest outcome before considering archive.'};
  }
  if (evidence.state !== 'superseded-current-success' || evidence.currentConclusion !== 'success') return incomplete;
  return {...successor, disposition: 'archive_candidate', family: 'superseded',
    reasonCode: 'SOURCE_SUPERSEDED_ARCHIVE_CANDIDATE',
    reason: 'The recorded replacement succeeded. Verify its run and revision independently. The archive guard retains this blocked repair as unverified.'};
}

/**
 * Classify one blocked row. Pure: no I/O, no mutation.
 * Returns {disposition, reasonCode, reason, family, ...} or a
 * not_blocked decision for rows outside the backlog.
 */
/**
 * The terminal settle for an archive_candidate row (hard-gate audit
 * 4.1, Dec 29, 2026). The classifier reaches archive_candidate only on
 * complete, successful successor evidence, so the row's work is done —
 * by its replacement. The physical archive RPC refuses the row (it
 * requires a verified release of its own, which a superseded row by
 * construction never has) and no retention path exists, so the
 * stage-one terminal write-off is the row's terminal path, with the
 * successor evidence carried into the terminal record. Returns null
 * for any other row. Pure: no I/O, no mutation.
 */
export function archiveCandidateSettle(repair) {
  const decision = classifyBlockedRepair(repair);
  if (decision.disposition !== 'archive_candidate') return null;
  return {
    errorCode: 'SOURCE_SUPERSEDED_ARCHIVE_CANDIDATE',
    reason: 'A verified successor completed this repair\'s work (identity recorded in the archiveCandidate evidence). The row is the terminal record of the superseded attempt; the physical archive RPC requires a verified release of its own, which a superseded row by construction never has.',
    retryPath: 'No retry: the successor run recorded in the evidence is the live execution of this work. A recurrence of the underlying failure enqueues a fresh repair generation.',
    evidence: {
      sourceRunId: decision.sourceRunId ?? null,
      successorRunId: decision.successorRunId ?? null,
      successorSha: decision.successorSha ?? null,
      checkedMainSha: decision.checkedMainSha ?? null,
    },
  };
}

export function classifyBlockedRepair(repair) {
  if (!repair || repair.status !== 'blocked') {
    return {disposition: 'not_blocked', reasonCode: 'ROW_NOT_BLOCKED',
      reason: 'Only status=blocked rows are in the disposition backlog.', family: 'none'};
  }
  const errorCode = String(repair.error_code ?? '');

  if (errorCode === 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED') {
    return classifySupersededWorkflow(repair);
  }
  if (errorCode === 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED') {
    return {disposition: 'manual_review', family: 'attempt_budget', reasonCode: 'REPAIR_ATTEMPT_LIMIT_REVIEW',
      reason: 'Review prior attempts and correct the repeated failure before reconsidering the source. Preserve the attempt budget.'};
  }
  if (errorCode === 'ORIGINAL_RELEASE_OWNER_UNVERIFIED') {
    return {disposition: 'manual_review', family: 'release_owner', reasonCode: 'RELEASE_OWNERSHIP_REVIEW',
      reason: 'Reconcile the protected release and its lock receipt before admitting another owner.'};
  }
  if (errorCode === 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE') {
    return {disposition: 'manual_review', family: 'source_state', reasonCode: 'SOURCE_STATE_REVIEW',
      reason: 'Recheck the latest source job and its terminal outcome before deciding eligibility.'};
  }

  if (!Array.isArray(repair.attempt_history ?? [])) {
    return {disposition: 'manual_review', family: 'unknown', reasonCode: 'INVALID_ATTEMPT_HISTORY',
      reason: 'Cannot verify previous recovery attempts.'};
  }
  const detail = patchFailureDetail(normaliseRawTransportErrorCode(errorCode) ?? errorCode);
  if (detail !== null) {
    const decision = classifyPatchFailure(repair, detail);
    // The former attempt_count >= 2 conversion to
    // PATCH_FAILURE_SPECIALIZED_RECOVERY_REQUIRED manual review is
    // REMOVED (owner law: Dec 26, 2026 no attempt ceiling; Jan 1, 2027
    // fresh-generation re-entry). A requeue_eligible decision now
    // stands on its merits at any attempt count; the checkpoint
    // preservation review below is the only conversion that remains,
    // and it protects committed work, not a count.
    if (decision.disposition === 'requeue_eligible' && repair.candidate && !isZeroWritePlannerCheckpoint(repair)) {
      return {...decision, disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_CHECKPOINT_REVIEW',
        reason: 'Candidate is complete, modified or lacks zero-write evidence. Preserve it for review.'};
    }
    return decision;
  }

  if (errorCode === 'PATCH_OR_VALIDATION_FAILED' ||
      errorCode === 'PATCH_OR_VALIDATION_FAILED_SEE_WORKFLOW') {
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
      return {disposition: 'requeue_eligible', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_REQUEUED_FRESH_GENERATION',
        reason: 'This exact validation failure already consumed a recovery retry (recorded in attempt_history). Under the fresh-generation law (Jan 1, 2027) the row re-enters as a new generation instead of being written off.'};
    }
    if (SHA.test(repair.candidate?.branch?.sha ?? '') && canDispatchParisRepairAttempt(repair)) {
      return {disposition: 'requeue_eligible', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_EVIDENCE_RETRY',
        reason: 'Patch/validation failure with a recorded candidate branch: the existing bounded retry (canRetryRepair semantics) feeds the failed validation evidence and the previous patch back to the current planner exactly once.'};
    }
    if (!canDispatchParisRepairAttempt(withCandidate)) {
      return {disposition: 'write_off', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
        reasonCode: 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE',
        reason: 'Patch/validation failure the row is claim-inadmissible for: a committed release, a recorded no-replay disposition, or a malformed attempt count (the named reasons canDispatchParisRepairAttempt refuses). Those named holds stand; attempt counts alone never refuse.'};
    }
    return {disposition: 'requeue_eligible', family: 'patch_failure', detail: 'PATCH_OR_VALIDATION_FAILED',
      reasonCode: 'VALIDATION_FAILURE_FRESH_GENERATION',
      reason: 'Patch/validation failure with no candidate branch evidence to retry from: under the fresh-generation law (Jan 1, 2027) the row re-enters as a new generation planned from the goal and current source instead of being written off.'};
  }

  if (errorCode === 'PARIS_INPROCESS_CANDIDATE_CI_FAILED') {
    // CI-correction bound (Dec 30, 2026): the cure pass re-engages the
    // planner on the same branch exactly once for a candidate the CI
    // Required Gate failed, stamping attempt_history with retryReason
    // 'candidate-ci-correction'. Before that stamp exists the row is
    // the correction's to take, so it reads as a named pending state,
    // never the unrecognised-code fallback. With the stamp present the
    // correction was consumed and the gate failed again: the row
    // re-enters as a fresh generation (fresh-generation law, Jan 1,
    // 2027), with the candidate branch and its landing pull request
    // preserved as the evidence record.
    if (!(repair.attempt_history ?? []).some((entry) => entry?.retryReason === 'candidate-ci-correction')) {
      return {disposition: 'manual_review', family: 'candidate_ci', reasonCode: 'INPROCESS_CANDIDATE_CI_CORRECTION_PENDING',
        reason: 'Independent validation failed this candidate at the CI Required Gate. The cure pass\u2019s one bounded CI-correction re-engagement (planner re-engaged on the same branch with the gate evidence, on a current-main rebase) has not run for this row yet; it owns the next step.'};
    }
    return {disposition: 'requeue_eligible', family: 'candidate_ci', reasonCode: 'INPROCESS_CANDIDATE_CI_FRESH_GENERATION',
      reason: 'Independent validation failed this candidate at the CI Required Gate, the row consumed its one bounded CI-correction re-engagement (recorded in attempt_history), and the gate failed again. The candidate branch and its landing pull request remain as the evidence record. Under the fresh-generation law (Jan 1, 2027) the row re-enters as a new generation on current main instead of being written off.'};
  }

  if (errorCode === 'PARIS_INVALID_TRANSITION') {
    // The execution guard refused a write the drive attempted — the
    // machinery's own state-machine code, produced by the machinery
    // itself (Dec 31, 2026: proof repair 6c9d2907 landed convergence
    // and built its candidate, then the validator's first pending-CI
    // wait stamp was refused because the guard's in-process evidence
    // leg did not admit the Dec-30 validation keys; the drive settled
    // blocked under this code and the fall-through below parked it in
    // manual review as "unrecognised"). A code the system itself
    // produces is never unrecognised to the system. When the row
    // still carries a valid candidate awaiting validation and no
    // committed release, the repair resumes: the cure pass's
    // blocked-redrive requeues it, prepare recognises the completed
    // candidate, and validation re-runs under the fixed guard. The
    // resume is bounded to once per this failure (the redrive stamp
    // is the record); a second refusal under the same code is a
    // named manual review, not a loop. Without the resume evidence
    // the row fails closed to manual review with its own reason.
    const candidate = repair.candidate ?? {};
    const resumable = SHA.test(candidate?.branch?.sha ?? '')
      && SHA.test(candidate?.base_sha ?? '')
      && candidate?.release?.status === 'pending-validation'
      && repair?.verification?.inProcessValidation?.status !== 'failed'
      && canDispatchParisRepairAttempt(repair);
    if (!resumable) {
      return {disposition: 'manual_review', family: 'guard_transition', reasonCode: 'INVALID_TRANSITION_NO_RESUME_EVIDENCE',
        reason: 'The execution guard refused a transition this drive attempted, and the row carries no valid candidate awaiting validation to resume from (no 40-hex candidate head/base in pending-validation, or a committed release, a no-replay disposition, or a recorded failed validation verdict owns the row). A human reviews the guard refusal against the row\u2019s driveError receipt.'};
    }
    if (alreadyRequeuedForSameFailure(repair)) {
      return {disposition: 'manual_review', family: 'guard_transition', reasonCode: 'INPROCESS_VALIDATION_RESUME_EXHAUSTED',
        reason: 'The execution guard refused a transition, the row already consumed its one bounded resume for this failure (recorded in attempt_history), and the refusal recurred. The candidate branch and its pull request remain as the evidence record; a human reviews why the resumed drive was refused again.'};
    }
    return {disposition: 'requeue_eligible', family: 'guard_transition', reasonCode: 'INPROCESS_VALIDATION_RESUME',
      reason: 'The execution guard refused a transition the in-process drive attempted, but the row still carries a valid candidate in pending-validation with no committed release and no failed validation verdict. The machinery resumes it: requeue, re-claim, and re-enter validation from the landed convergence and candidate records.'};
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

  if (errorCode === 'REPAIR_INPROCESS_RUN_FAILED') {
    // Named evidence hold (Dec 28, 2026 pattern, named in the
    // classifier at v7): the auto-advance gate releases this code only
    // on its full evidence pattern (in-process run id, no live worker
    // lease, no release, no no-replay disposition, settle aged past
    // one detector cycle). Until that pattern is complete the row
    // stays under review — a live lease can mean a worker still owns
    // the run. This rule names what the unknown-code fall-through
    // previously supplied for this code, so the v7 ungating of
    // unrecognised codes does not silently release the evidence hold.
    return {disposition: 'manual_review', family: 'inprocess_run',
      reasonCode: 'INPROCESS_RUN_FAILED_EVIDENCE_REVIEW',
      reason: 'The in-process run failed and the row is held until its evidence pattern completes (in-process run id recorded, no live worker lease, no release, no recorded no-replay disposition, settle aged past one detector cycle) — the auto-advance gate releases it on that pattern alone.',
      evidenceRederivable: 'via_gate_evidence_pattern'};
  }

  if (errorCode === 'REPAIR_TIMEOUT_REVIEW_REQUIRED') {
    // Named evidence hold (Dec 28, 2026 pattern, named in the
    // classifier at v7): the stall escalation's default code. The
    // auto-advance gate releases it only with its REPAIR_STALL_ESCALATED
    // attempt-history stamp plus the no-live-work pattern aged past
    // 48 hours. Until then the row stays under review. Named here so
    // the v7 ungating of unrecognised codes does not silently release
    // the evidence hold.
    return {disposition: 'manual_review', family: 'stall_review',
      reasonCode: 'TIMEOUT_REVIEW_EVIDENCE_REVIEW',
      reason: 'The repair stalled and settled under the stall escalation. The row is held until its evidence pattern completes (REPAIR_STALL_ESCALATED stamp in attempt_history, no live worker lease, no release, no recorded no-replay disposition, settle aged past 48 hours) — the auto-advance gate releases it on that pattern alone.',
      evidenceRederivable: 'via_gate_evidence_pattern'};
  }

  if (errorCode === 'REPAIR_DISPATCH_FAILED_UNCONFIRMED') {
    return {disposition: 'manual_review', family: 'dispatch_unconfirmed',
      reasonCode: 'DISPATCH_UNCONFIRMED_MANUAL_REVIEW',
      reason: 'The repair dispatch result was never confirmed: GitHub may have accepted the workflow dispatch. Automatic requeue could duplicate a live repair run. A human must check the paris-code-repair workflow runs for this repair id around dispatched_at before anyone requeues or writes this row off.',
      evidenceRederivable: 'manual_github_run_inspection'};
  }

  if (errorCode === 'PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE') {
    // Named rule (Jan 2, 2027): the protected-merge observation settled
    // this row because the dispatched merge workflow completed without
    // recording merge evidence. That code is the merge machinery's own
    // output, not a verdict on the repair: the refusal that produced it
    // is recorded on the row (verification.protectedMergeResult), the
    // candidate branch and its pull request still exist, and the merge
    // can be re-driven under the current policy contract (the monitor
    // rotates the dispatch nonce for a recorded refusal and dispatches
    // again). The row requeues once under the current machinery; a
    // second settle under the same code demotes to a named manual
    // review — never the ungated write-off, which destroyed repair
    // bf8bcf5a's closure record on a policy technicality: the merge
    // driver had refused the merge because the acceptance contract
    // demanded a GitHub-named review/check policy this repository
    // positively does not carry (protection here is platform-carried
    // by owner ruling).
    if (alreadyRequeuedForSameFailure(repair)) {
      return {disposition: 'manual_review', family: 'protected_merge',
        reasonCode: 'PROTECTED_MERGE_EVIDENCE_RESUME_EXHAUSTED',
        reason: 'The protected-merge observation settled this row for a completed merge run without merge evidence, the row already consumed its one bounded requeue for this failure (recorded in attempt_history), and the observation recurred. The candidate branch and its pull request remain as the evidence record; review the merge machinery\u2019s recorded refusal (verification.protectedMergeResult) before any further drive.',
        evidenceRederivable: 'via_recorded_merge_refusal'};
    }
    return {disposition: 'requeue_eligible', family: 'protected_merge',
      reasonCode: 'PROTECTED_MERGE_EVIDENCE_REQUEUE',
      reason: 'The protected-merge observation settled this row because the dispatched merge workflow completed without recording merge evidence. The refusal is recorded on the row and the merge machinery can be re-driven under the current policy contract: the row requeues once and the current machinery retries the merge on its merits.',
      evidenceRederivable: 'via_requeue'};
  }

  // Ungated fall-through (owner directive, Dec 31, 2026 — classifier
  // v7): an error_code with no named rule is the machinery's own
  // output, and it is never parked in manual review for being
  // unrecognised — that park froze the Dec 31 proof repair behind
  // UNRECOGNISED_ERROR_CODE_MANUAL_REVIEW for PARIS_INVALID_TRANSITION
  // before that code gained its named rule above. The row requeues
  // once under the current machinery (the redrive stamp is the
  // record, via alreadyRequeuedForSameFailure); if it fails again
  // under the same unrecognised code, the row is written off and a
  // recurrence of the underlying failure enqueues a fresh repair
  // generation — the same bounded shape the PATCH_OR_VALIDATION_FAILED
  // family uses. A row the claim machinery cannot admit is settled
  // terminally by the cure pass's ordinary arbitration, never parked.
  if (alreadyRequeuedForSameFailure(repair)) {
    return {disposition: 'write_off', family: 'unknown',
      reasonCode: 'UNRECOGNISED_ERROR_CODE_RECOVERY_EXHAUSTED',
      reason: `Error code ${errorCode || '(none)'} has no named rule in this classifier, and this exact failure already consumed its one ungated requeue (recorded in attempt_history). The row is written off; a recurrence of the underlying failure enqueues a fresh repair generation under the then-current machinery.`,
      evidenceRederivable: 'via_recurrence__new_repair_not_this_row'};
  }
  return {disposition: 'requeue_eligible', family: 'unknown',
    reasonCode: 'UNRECOGNISED_ERROR_CODE_REQUEUE',
    reason: `Error code ${errorCode || '(none)'} has no named rule in this classifier. It is the machinery's own output, so it is not parked for human review: the row requeues once and the current machinery retries it on its merits.`,
    evidenceRederivable: 'via_requeue'};
}

/**
 * The auto-advance gate (Dec 24, 2026): the rows no automatic path may
 * move — not the monitor's cure remainder pass, not any future sweep.
 * A row is gated when a human or a recorded decision owns its next step:
 *
 *  - it carries an unclaimed-release observation: the row is evidence
 *    for the protected release's owner, not a repair that can execute
 *    (its goal IS the ownership question). It never enters the queue,
 *    whatever its current error_code — the observation marker outranks
 *    the error the row happens to be resting under.
 *  - its settled backlog disposition is manual_review (a human must
 *    look before anything moves — REPAIR_DISPATCH_FAILED_UNCONFIRMED is
 *    the canonical case: an upstream dispatch may have been accepted, so
 *    an automatic requeue could duplicate a live run) or
 *    archive_candidate (its disposition is recorded and it stays in the
 *    ledger until a retention path exists; executing it would revive
 *    work a verified successor already superseded).
 *
 * Proven live on Dec 24, 2026: the gated release-ownership repair
 * d94c4c8d rested blocked/manual_review, the tick's remainder pass
 * re-drove it to queued on claim-admissibility alone, the queue scan
 * claimed it into the single active slot, and the owner-directed proof
 * dispatch of an unrelated repair died on the slot it occupied. The
 * gate is the remainder pass's missing consultation of this classifier.
 * Returns the gate descriptor, or null when the row is free to move
 * through the ordinary paths (recovery classes, bounded re-drive,
 * terminal settle). Pure: no I/O, no mutation.
 */
export function parisRepairAutoAdvanceGate(repair) {
  if (repair?.verification?.unclaimedReleaseObservation) {
    return {gate: 'release-owner-observation', disposition: 'manual_review',
      reasonCode: 'RELEASE_OWNERSHIP_REVIEW',
      reason: 'The row records an unclaimed release failure as evidence for the protected release owner. It is not executable work: it stays gated until release ownership resolves through the claim/controller machinery, and its own record is then settled by that path — never by automatic dispatch.'};
  }
  if (!repair || repair.status !== 'blocked') return null;
  // Owner priority (Elizabeth Greene, Dec 25, 2026 — "it finishes priority
  // first"): for the dispatch-unconfirmed code, the owner's designation
  // recorded on the row IS the human review this gate exists to obtain —
  // the same exemption both settle writers already apply at settle time
  // (reportParisDispatchFailure and expireUnclaimedRepairDispatch fail a
  // priority row forward to queued instead of parking it). A priority
  // row that settled blocked BEFORE that exemption deployed would
  // otherwise stay gated forever: no settle event will ever re-fire for
  // it. The exemption is scoped to this one code; every other
  // manual-review ground still gates a priority row, and the
  // unclaimed-release observation above still outranks it. The claim
  // CAS/lease remains the arbitration against a late-starting original
  // run.
  if (repair.priority === true && repair.error_code === 'REPAIR_DISPATCH_FAILED_UNCONFIRMED') return null;
  // Dispatch-never-landed (Dec 27, 2026): the manual review this gate
  // exists to obtain asks one question — did GitHub accept the workflow
  // dispatch? A row with NO workflow_run_id recorded, whose dispatch is
  // more than 48 hours old, answers it from the record: a landed
  // dispatch records its run id within minutes, and the workflow
  // handoff that could have accepted one was retired on Dec 26, 2026,
  // so no run for this row can exist or start now. The exemption is
  // scoped to this one code and this evidence pattern; a row WITH a
  // run id, or a dispatch still inside its confirmation window, stays
  // gated. What follows is the cure pass's ordinary arbitration —
  // claim-admissible rows requeue under the in-process claim CAS/lease,
  // the rest settle terminally with their reason recorded.
  if (repair.error_code === 'REPAIR_DISPATCH_FAILED_UNCONFIRMED' &&
      repair.workflow_run_id == null &&
      Number.isFinite(Date.parse(repair.dispatched_at ?? '')) &&
      Date.now() - Date.parse(repair.dispatched_at) > 48 * 3600 * 1000) return null;
  // NOTE (Dec 28, 2026): UNCONFIRMED rows with dispatched_at NULL are
  // deliberately NOT released here. dispatched_at is the dispatch
  // evidence the Dec 27 exemption keys on; updated_at cannot substitute
  // for it — it is a generic write stamp that the cure pass's own
  // gate-note refreshes, so it cannot prove a dispatch's age. Those
  // rows stay gated until a parent ledger run supplies the missing
  // dispatch evidence (see findings-a.md, Item 4).
  // In-process run already reconciled (Dec 28, 2026):
  // REPAIR_INPROCESS_RUN_FAILED is written by requeueTimedOutRepair
  // ONLY after the run evidence was read — the in-process run row was
  // already 'failed', or it still said in_progress with a dead worker
  // lease and was closed as failed by that same pass before the block
  // was written. The row therefore carries its evidence on its face:
  // the blocked code itself, a Paris in-process run id (on
  // workflow_run_id or verification.inProcessRunId — the in-process
  // floor is 9000000000000, see PARIS_INPROCESS_RUN_ID_FLOOR in
  // code-repair.ts), NO live worker lease, NO release, NO recorded
  // no-replay disposition, and a settle more than an hour old (a
  // just-settled row stays gated through one full detector cycle).
  // What follows the release is the cure pass's ordinary arbitration:
  // claim-admissible rows requeue under the claim RPC, which itself
  // reconciles any orphaned in_progress run before claiming (migration
  // 20261227090000) — the release cannot resurrect a live run, because
  // a live run holds a lease and a leased row never meets this pattern.
  if (repair.error_code === 'REPAIR_INPROCESS_RUN_FAILED' &&
      repair.release_sha == null &&
      repair.verification?.reconciliation?.replay !== false &&
      (repair.worker_lease_until == null || !(Date.parse(repair.worker_lease_until) > Date.now())) &&
      Number.isFinite(Date.parse(repair.updated_at ?? '')) &&
      Date.now() - Date.parse(repair.updated_at) > REPAIR_INPROCESS_RUN_FAILED_EVIDENCE_AGE_MS &&
      (inProcessRunIdEvidence(repair.workflow_run_id) || inProcessRunIdEvidence(repair.verification?.inProcessRunId))) return null;
  // Stall escalation already aged out (Dec 28, 2026):
  // REPAIR_TIMEOUT_REVIEW_REQUIRED is the default code of the stall
  // escalation in requeueTimedOutRepair: the repair stopped progressing
  // and had no live workflow run when it was settled, and the settle
  // stamped attempt_history with REPAIR_STALL_ESCALATED:<status>. The
  // evidence pattern that releases it is that stamp PLUS the same
  // no-live-work pattern as above: no release, no recorded no-replay
  // disposition, no live worker lease, and a settle more than 48 hours
  // old — by then any run that could have owned the repair has itself
  // timed out under IN_FLIGHT_REPAIR_TIMEOUT, and the claim path
  // re-validates source evidence before executing. A row without the
  // stall stamp, or still inside the window, stays gated.
  if (repair.error_code === 'REPAIR_TIMEOUT_REVIEW_REQUIRED' &&
      repair.release_sha == null &&
      repair.verification?.reconciliation?.replay !== false &&
      (repair.worker_lease_until == null || !(Date.parse(repair.worker_lease_until) > Date.now())) &&
      Number.isFinite(Date.parse(repair.updated_at ?? '')) &&
      Date.now() - Date.parse(repair.updated_at) > 48 * 3600 * 1000 &&
      (repair.attempt_history ?? []).some((entry) =>
        typeof entry?.error === 'string' && entry.error.startsWith('REPAIR_STALL_ESCALATED:'))) return null;
  const decision = classifyBlockedRepair(repair);
  if (decision.disposition === 'manual_review' || decision.disposition === 'archive_candidate') {
    return {gate: decision.disposition === 'manual_review' ? 'manual-review' : 'archive-candidate',
      disposition: decision.disposition, reasonCode: decision.reasonCode, reason: decision.reason};
  }
  return null;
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
    ...(decision.sourceRunId ? {sourceRunId: decision.sourceRunId, checkedMainSha: decision.checkedMainSha} : {}),
    ...(decision.successorRunId ? {successorRunId: decision.successorRunId, successorSha: decision.successorSha} : {}),
    ...(decision.evidenceRederivable ? {evidenceRederivable: decision.evidenceRederivable} : {}),
  };
}

function sameDisposition(a, b) {
  return Boolean(a) && Boolean(b) &&
    a.disposition === b.disposition && a.reasonCode === b.reasonCode &&
    a.errorCode === b.errorCode && a.classifierVersion === b.classifierVersion &&
    a.sourceRunId === b.sourceRunId && a.checkedMainSha === b.checkedMainSha &&
    a.successorRunId === b.successorRunId && a.successorSha === b.successorSha;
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

// The receipt identifies the policy owner. It does not confer authority.
export function automaticBacklogDispositionAuthorization({actor = '', now = new Date().toISOString()} = {}) {
  return {authorized: true, approval: 'automatic', policy: BACKLOG_DISPOSITION_APPLY_POLICY,
    basis: BACKLOG_DISPOSITION_AUTO_APPROVAL_BASIS, authorizedBy: actor, authorizedAt: now};
}

export function isBacklogDispositionApplyAuthorization(value) {
  return value?.authorized === true && value.approval === 'automatic' &&
    value.policy === BACKLOG_DISPOSITION_APPLY_POLICY && value.basis === BACKLOG_DISPOSITION_AUTO_APPROVAL_BASIS &&
    typeof value.authorizedBy === 'string' && Boolean(value.authorizedBy.trim()) &&
    typeof value.authorizedAt === 'string' && Number.isFinite(Date.parse(value.authorizedAt));
}

export async function backlogPolicyOwner(db) {
  const policy = await db.from('paris_autopilot_policy').select('enabled,actor_id').eq('id', true).maybeSingle();
  if (policy.error) throw policy.error;
  const actor = policy.data?.actor_id;
  if (policy.data?.enabled !== true || !actor) throw Error('PARIS_BACKLOG_POLICY_DISABLED');
  const owner = await db.from('profiles').select('role').eq('id', actor).maybeSingle();
  if (owner.error) throw owner.error;
  if (!['admin', 'super_admin'].includes(owner.data?.role)) throw Error('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
  return actor;
}

// Validation failures need the monitor's dedicated failed-job evidence path.
// Never promote a previous candidate directly back into validation.
export function backlogRetryCheckpoint(repair) {
  // The generic backlog cannot borrow a prior category-specific receipt to
  // authorize a third attempt. The dedicated recovery controllers own that decision.
  if (repair?.attempt_count !== 1 || !isZeroWritePlannerCheckpoint(repair) ||
      !Array.isArray(repair.attempt_history) ||
      !/^studio\/[a-z0-9-]+$/.test(repair.candidate.checkpoint.branch ?? '') ||
      classifyBlockedRepair(repair).disposition !== 'requeue_eligible') return null;
  // The retry stamp itself participates in source-linked attempt checks.
  const attempt_history = [...repair.attempt_history,
    {error: repair.error_code, retryReason: BACKLOG_REQUEUE_RETRY_REASON}];
  return canDispatchParisRepairAttempt({...repair, attempt_history}) ? repair.candidate.checkpoint : null;
}

// Preserve FIFO within each group. A recovered row's original creation
// date may predate an incident that arrived during the GitHub ref read.
// Owner priority (Elizabeth Greene, Dec 25, 2026 — "it finishes priority
// first"): a row the owner designated priority on its record
// (paris_code_repairs.priority, set through the Dev Studio admin path
// with the designation recorded in priority_designation) is selected
// ahead of every non-priority row, including recovered rows; FIFO is
// preserved inside the priority group.
/** Unpicked-aging threshold (owner order, Jan 1, 2027: build the
 * standing scan for unpicked repairs — anything queued and untouched
 * gets surfaced and picked up; "We don't need a queue, we need it
 * finished"). A queued row that has NEVER been dispatched (no
 * attempts, no dispatch stamp) and has waited past this age is
 * promoted ahead of the regular FIFO group, behind only designated
 * priority rows: starvation is a defect, and age is the cure the
 * dispatcher itself applies every tick — no separate scanner, no
 * human arbitration. Rows without a readable created_at keep their
 * plain FIFO place. */
export const UNPICKED_AGING_MS = 2 * 60 * 60 * 1000;

export function dispatchOrder(rows, now = new Date()) {
  const priority = [], aged = [], regular = [], recovered = [];
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  for (const row of rows) {
    if (row?.priority === true) { priority.push(row); continue; }
    const createdMs = Date.parse(row?.created_at ?? '');
    if ((row?.attempt_count ?? 0) === 0 && !row?.dispatched_at &&
        Number.isFinite(createdMs) && Number.isFinite(nowMs) &&
        nowMs - createdMs >= UNPICKED_AGING_MS) { aged.push(row); continue; }
    const last = Array.isArray(row.attempt_history) ? row.attempt_history.at(-1) : null;
    (last?.retryReason === BACKLOG_REQUEUE_RETRY_REASON ? recovered : regular).push(row);
  }
  return [...priority, ...aged, ...regular, ...recovered];
}

export async function queuedWorkExists(db) {
  const {data, error} = await db.from('paris_code_repairs').select('id').eq('status', 'queued').limit(1);
  if (error) throw error;
  if (!Array.isArray(data) || data.length > 1 || (data.length && !data[0]?.id))
    throw Error('PARIS_QUEUE_INVENTORY_INVALID');
  return data.length > 0;
}

// Compare the ledger revision on every write, including recording-only writes.
// Decision, retry stamp and queue transition are one atomic update of one row.
// The ordinary queue scan still validates the source and claims the attempt.
export async function applyBlockedRepairDispositions(db, rows, options = {}) {
  const {authorization = null, now = new Date().toISOString(), verifyCheckpoint} = options;
  const plan = planBlockedRepairDispositions(rows, now);
  const report = {...plan, applied: 0, recorded: 0, requeued: 0, requeuedIds: [], queueOccupied: false,
    requeueErrorCodes: [], requeueError: null, recordErrors: [], dryRun: true, authorization: null};
  if (!isBacklogDispositionApplyAuthorization(authorization) || authorization.authorizedAt !== now) return report;
  const actor = await backlogPolicyOwner(db);
  if (authorization.authorizedBy !== actor) throw Error('PARIS_BACKLOG_OWNER_MISMATCH');
  report.dryRun = false;
  report.authorization = authorization;
  for (const [index, decision] of plan.decisions.entries()) {
    if (decision.disposition === 'not_blocked') continue;
    const row = rows[index];
    if (row.actor_id !== actor || !row.id || !Number.isSafeInteger(row.ledger_revision) || row.ledger_revision < 0 ||
        (row.verification != null && (typeof row.verification !== 'object' || Array.isArray(row.verification)))) {
      report.recordErrors.push({id: decision.id, error: 'PARIS_BACKLOG_INVALID_SNAPSHOT', outcome: 'invalid'});
      continue;
    }
    const checkpoint = verifyCheckpoint && !report.requeued && !report.queueOccupied && !report.requeueError && backlogRetryCheckpoint(row);
    let queue = false;
    if (checkpoint && await verifyCheckpoint(checkpoint) === true) {
      // Bounded parallelism (Dec 24, 2026): the requeue waits only when
      // the house is actually full, not when any repair is active.
      if ((await countActiveRepairs(db)) >= maxConcurrentParisRepairs()) report.requeueError = 'PARIS_REPAIR_IN_PROGRESS';
      // Recheck after the remote branch lookup. A later arrival still
      // takes precedence in the dispatcher before the final claim.
      else if (await queuedWorkExists(db)) report.queueOccupied = true;
      else queue = true;
    }
    if (decision.action === 'none' && !queue) continue;
    const {id, action, ...record} = decision;
    const verification = {...row.verification, backlogDisposition: action === 'none'
      ? row.verification.backlogDisposition : {...record, authorization}};
    const patch = {verification};
    if (queue) {
      const stamp = {error: row.error_code, at: now, retryReason: BACKLOG_REQUEUE_RETRY_REASON,
        checkpointHeadSha: checkpoint.headSha, authorization};
      Object.assign(patch, {status: 'queued', error_code: null, updated_at: now,
        attempt_history: [...row.attempt_history, stamp]});
    }
    const {data, error} = await db.from('paris_code_repairs').update({...patch,transition_guard:{id:row.id,revision:row.ledger_revision,from:row.status,run:row.workflow_run_id??null,kind:'monitor'}})
      .eq('id', id).eq('actor_id', actor).eq('ledger_revision', row.ledger_revision)
      .eq('status', 'blocked').eq('attempt_count', row.attempt_count)
      .select('id,status,ledger_revision').maybeSingle();
    // An empty successful CAS response proves no row matched. An error or
    // inconsistent readback does not prove that no mutation occurred.
    if (!error && data === null) {
      report.recordErrors.push({id, error: 'PARIS_BACKLOG_SNAPSHOT_CHANGED', outcome: 'stale'});
      continue;
    }
    if (error || data?.id !== id || data?.status !== (queue ? 'queued' : 'blocked') ||
        data?.ledger_revision !== row.ledger_revision + 1) {
      report.recordErrors.push({id, error: 'PARIS_BACKLOG_WRITE_UNCERTAIN', outcome: 'uncertain'});
      break;
    }
    if (action === 'apply') report.recorded++;
    if (queue) {
      report.requeued++;
      report.requeuedIds.push(id);
      report.requeueErrorCodes.push(row.error_code);
    }
  }
  report.applied = report.recorded;
  return report;
}

export {SHA as BACKLOG_SHA_PATTERN};

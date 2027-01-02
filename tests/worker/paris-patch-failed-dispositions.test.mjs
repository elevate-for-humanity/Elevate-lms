import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyParisPhaseError} from '../../lib/devstudio/paris-phase-error.mjs';
import {classifyRepairPhaseFailure} from '../../lib/ai/runtime/repair-phase-queue.mjs';
import {canResumeZeroWritePlannerRepair, canRetryHealthyProviderRepair} from '../../lib/ai/runtime/code-repair-policy.mjs';
import {classifyBlockedRepair, parisRepairAutoAdvanceGate} from '../../lib/ai/runtime/repair-backlog-disposition.mjs';

// Queue-completion Item 6 (Dec 28, 2026): every planner settle code the
// patch path can produce must survive every classification layer under
// its own name, and every blocked row carrying one must have a named
// disposition — a live recovery class, a bounded requeue, or a named
// review — never the generic bucket / unknown-detail fall-through
// whose manual_review verdict the auto-advance gate turned into an
// indefinite block.

const PLANNER_SETTLE_CODES = [
  'PARIS_PLANNER_REPEATED_INSPECTION',
  'PARIS_PLANNER_PROHIBITED_EDIT_REPEAT',
  'PARIS_PLANNER_NO_WRITE_PROGRESS',
  'PARIS_PLANNER_DELIVERABLE_INCOMPLETE',
  'PARIS_PLANNER_STRATEGY_EXHAUSTED',
  'PARIS_PLANNER_REPEATED_INVALID_ACTION',
  'PARIS_PLANNER_NO_PROGRESS',
  'PARIS_REPAIR_PLANNING_DEADLINE_REACHED',
  'PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT',
  'PARIS_WORKFLOW_FAILED_JOB_REQUIRED',
];

test('the route classifier names every planner settle code at 422', () => {
  for (const code of PLANNER_SETTLE_CODES) {
    assert.deepEqual(classifyParisPhaseError(new Error(`PARIS_PATCH_FAILED: ${code}`)),
      {errorCode: code, status: 422}, code);
  }
});

test('the phase-job classifier preserves the deliverable and no-progress codes', () => {
  for (const code of ['PARIS_PLANNER_DELIVERABLE_INCOMPLETE', 'PARIS_PLANNER_NO_PROGRESS',
    'PARIS_PLANNER_NO_WRITE_PROGRESS', 'PARIS_PLANNER_STRATEGY_EXHAUSTED']) {
    assert.equal(classifyRepairPhaseFailure(new Error(`PARIS_PATCH_FAILED: ${code}`)).errorCode, code, code);
  }
});

const zeroWriteCheckpoint = {writes: 0, commits: [], changedFiles: [], headSha: 'base', baseSha: 'base', complete: false};
const serving = {sha: 'a'.repeat(40), comparisonStatus: 'ahead'};
function zeroWriteRepair(error_code) {
  return {status: 'blocked', attempt_count: 1, source_job_id: null, release_sha: null,
    candidate: {kind: 'planner-checkpoint', checkpoint: {...zeroWriteCheckpoint}},
    attempt_history: [], error_code, verification: {}};
}

test('the zero-write resume class admits the gate settles that share its checkpoint shape', () => {
  for (const code of ['PARIS_PLANNER_NO_WRITE_PROGRESS', 'PARIS_PLANNER_REPEATED_INVALID_ACTION', 'PARIS_PLANNER_NO_PROGRESS']) {
    assert.equal(canResumeZeroWritePlannerRepair(zeroWriteRepair(`PARIS_PATCH_FAILED: ${code}`), serving), true, code);
  }
  // Every guard still applies to the newly admitted codes.
  const repair = zeroWriteRepair('PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS');
  assert.equal(canResumeZeroWritePlannerRepair({...repair, attempt_count: 3}, serving), false);
  assert.equal(canResumeZeroWritePlannerRepair({...repair, attempt_history: [{retryReason: 'zero-write-planner-v2'}]}, serving), false);
  assert.equal(canResumeZeroWritePlannerRepair({...repair,
    candidate: {kind: 'planner-checkpoint', checkpoint: {...zeroWriteCheckpoint, writes: 1}}}, serving), false);
  assert.equal(canResumeZeroWritePlannerRepair(repair, {sha: 'a'.repeat(40), comparisonStatus: 'behind'}), false);
});

test('the healthy-provider recovery class admits a GitHub transport failure on its existing terms', () => {
  const base = {status: 'blocked', attempt_count: 1, source_job_id: null, release_sha: null, candidate: null,
    error_code: 'PARIS_PATCH_FAILED: PARIS_GITHUB_TRANSPORT_FAILURE', verification: {}};
  assert.equal(canRetryHealthyProviderRepair(base), true);
  assert.equal(canRetryHealthyProviderRepair({...base, attempt_count: 2}), false);
  assert.equal(canRetryHealthyProviderRepair({...base, candidate: {branch: {sha: 'b'.repeat(40)}}}), false);
  assert.equal(canRetryHealthyProviderRepair({...base, release_sha: 'c'.repeat(40)}), false);
  // A suffixed/free-text variant is not the named transient code.
  assert.equal(canRetryHealthyProviderRepair({...base,
    error_code: 'PARIS_PATCH_FAILED: PARIS_GITHUB_TRANSPORT_FAILURE: GET /repos/x'}), false);
});

function blockedRow(error_code, extra = {}) {
  return {status: 'blocked', attempt_count: 1, attempt_history: [], release_sha: null,
    candidate: null, verification: {}, error_code, ...extra};
}

test('backlog classifier: the gate settles are requeue-eligible, not unknown-detail reviews', () => {
  const cases = [
    ['PARIS_PLANNER_NO_WRITE_PROGRESS', 'PATCH_FAILURE_NO_WRITE_PROGRESS_CURRENT_PLANNER'],
    ['PARIS_PLANNER_REPEATED_INVALID_ACTION', 'PATCH_FAILURE_REPEATED_INVALID_ACTION_CURRENT_PLANNER'],
    ['PARIS_PLANNER_NO_PROGRESS', 'PATCH_FAILURE_NO_PROGRESS_CURRENT_PLANNER'],
  ];
  for (const [code, reasonCode] of cases) {
    const decision = classifyBlockedRepair(blockedRow(`PARIS_PATCH_FAILED: ${code}`));
    assert.equal(decision.disposition, 'requeue_eligible', code);
    assert.equal(decision.reasonCode, reasonCode, code);
    // And the auto-advance gate no longer holds the row: it is free
    // to move through the ordinary requeue path.
    assert.equal(parisRepairAutoAdvanceGate(blockedRow(`PARIS_PATCH_FAILED: ${code}`)), null, code);
  }
});

test('backlog classifier: the checkpoint guard still binds; attempt counts and consumed recoveries no longer demote (v8)', () => {
  // A second attempt is a generic requeue on its merits — the former
  // specialised-recovery demotion at attempt_count >= 2 was removed
  // by classifier v8 under the fresh-generation law (Jan 1, 2027).
  const second = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS', {attempt_count: 2}));
  assert.equal(second.disposition, 'requeue_eligible');
  // A non-zero-write candidate is preserved for review.
  const withWrites = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_PLANNER_NO_WRITE_PROGRESS', {
    candidate: {kind: 'planner-checkpoint', checkpoint: {writes: 1, commits: ['c'], changedFiles: ['lib/x.ts'],
      baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40), complete: false}},
  }));
  assert.equal(withWrites.disposition, 'manual_review');
  assert.equal(withWrites.reasonCode, 'PATCH_FAILURE_CHECKPOINT_REVIEW');
  // A consumed recovery (E3) re-enters as a fresh generation instead
  // of the former write-off.
  const repeated = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS', {
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS', retryReason: 'backlog-disposition-requeue'}],
  }));
  assert.equal(repeated.disposition, 'requeue_eligible');
  assert.equal(repeated.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

test('backlog classifier: transient and terminal patch causes get named dispositions', () => {
  const transport = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_GITHUB_TRANSPORT_FAILURE'));
  assert.equal(transport.disposition, 'manual_review');
  assert.equal(transport.reasonCode, 'PATCH_FAILURE_GITHUB_TRANSPORT_PREFLIGHT_REQUIRED');

  for (const spelling of ['PARIS_PATCH_FAILED: PARIS_PLANNER_DELIVERABLE_INCOMPLETE',
    'PARIS_PATCH_FAILED: Repair requires an application correction and a regression test before independent validation.']) {
    const decision = classifyBlockedRepair(blockedRow(spelling));
    assert.equal(decision.disposition, 'manual_review', spelling);
    assert.equal(decision.reasonCode, 'PATCH_FAILURE_DELIVERABLE_INCOMPLETE_REVIEW', spelling);
  }

  const strategy = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED'));
  assert.equal(strategy.disposition, 'manual_review');
  assert.equal(strategy.reasonCode, 'PATCH_FAILURE_STRATEGY_EXHAUSTED_REVIEW');

  const prohibited = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_PLANNER_PROHIBITED_EDIT_REPEAT'));
  assert.equal(prohibited.disposition, 'manual_review');
  assert.equal(prohibited.reasonCode, 'PATCH_FAILURE_PROHIBITED_EDIT_REPEAT');

  // A genuinely unrecognised detail is no longer parked: classifier
  // v7 (owner directive, Dec 31, 2026) gives it the bounded ungated
  // requeue under the same reason code; the named reviews above are
  // unchanged.
  const unknown = classifyBlockedRepair(blockedRow('PARIS_PATCH_FAILED: PARIS_SOMETHING_UNLISTED'));
  assert.equal(unknown.disposition, 'requeue_eligible');
  assert.equal(unknown.reasonCode, 'PATCH_FAILURE_UNKNOWN_DETAIL');
});

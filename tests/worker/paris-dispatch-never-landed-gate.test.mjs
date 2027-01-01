import test from 'node:test';
import assert from 'node:assert/strict';
import { parisRepairAutoAdvanceGate } from '../../lib/ai/runtime/repair-backlog-disposition.mjs';

// Dispatch-never-landed exemption (Dec 27, 2026): the manual-review gate
// for REPAIR_DISPATCH_FAILED_UNCONFIRMED exists to answer one question —
// did GitHub accept the workflow dispatch? The live backlog carried 79
// such rows, every one with workflow_run_id NULL and dispatched in the
// week of Dec 21, 2026: no run was ever recorded, and the workflow
// handoff that could have accepted a dispatch was retired Dec 26, 2026.
// Those rows are exempt from the gate so the cure pass can arbitrate
// them (requeue if claim-admissible, settle terminally otherwise). A
// row with a run id, or a dispatch still inside its confirmation
// window, stays gated — the duplicate-dispatch risk the gate guards is
// untouched for both.
const base = {
  status: 'blocked',
  error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED',
  workflow_run_id: null,
  dispatched_at: new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString(),
  attempt_history: [],
  attempt_count: 1,
};

test('an old unconfirmed dispatch with no recorded run is not gated', () => {
  assert.equal(parisRepairAutoAdvanceGate({ ...base }), null);
});

test('a row WITH a recorded run id stays gated', () => {
  const gate = parisRepairAutoAdvanceGate({ ...base, workflow_run_id: 123456789 });
  assert.ok(gate, 'expected a gate');
  assert.equal(gate.reasonCode, 'DISPATCH_UNCONFIRMED_MANUAL_REVIEW');
});

test('a fresh unconfirmed dispatch stays gated inside its window', () => {
  const gate = parisRepairAutoAdvanceGate({
    ...base,
    dispatched_at: new Date(Date.now() - 3600 * 1000).toISOString(),
  });
  assert.ok(gate, 'expected a gate');
  assert.equal(gate.reasonCode, 'DISPATCH_UNCONFIRMED_MANUAL_REVIEW');
});

test('other named manual-review codes are unaffected; unrecognised codes are ungated (v7)', () => {
  const gate = parisRepairAutoAdvanceGate({
    ...base,
    error_code: 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED',
  });
  assert.ok(gate, 'expected a gate');
  assert.equal(gate.disposition, 'manual_review');
  // Classifier v7 (owner directive, Dec 31, 2026): an unrecognised
  // code is the machinery's own output and no longer parks behind
  // this gate — it requeues once under the current machinery.
  assert.equal(parisRepairAutoAdvanceGate({
    ...base,
    error_code: 'SOME_UNRECOGNISED_CODE',
  }), null);
});

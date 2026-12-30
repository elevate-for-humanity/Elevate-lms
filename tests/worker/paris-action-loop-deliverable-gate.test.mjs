import test from 'node:test';
import assert from 'node:assert/strict';
import {
  plannerDeliverableGate,
  plannerDeliverableMode,
  deliverableActionConstraint,
  missingDeliverable,
  MAX_FORCED_DELIVERABLE_TURNS,
  PARIS_PLANNER_DELIVERABLE_INCOMPLETE,
} from '../../lib/devstudio/paris-action-loop.mjs';

// Patch-gate starvation cure, 2026-12-27: nine production checkpoints
// (aafb28ee and siblings) reached turn 40 with 38 inspections, 1 write
// (the source correction) and 0 regression tests, then settled blocked
// at the deliverables gate. The write-progress gate disengages at
// writes > 0, so after the correction nothing closed inspection again.
// This gate is the second progress gate: while the regression test is
// the only missing deliverable, inspection stops executing.
const CORRECTION = ['lib/ultimate-course-builder/instructional/google-lesson-author.ts'];
const TEST = 'tests/worker/google-lesson-author-regression.test.mjs';
const withTest = [...CORRECTION, TEST];
const testSet = new Set([TEST]);

test('missing deliverable names the phase exactly', () => {
  assert.equal(missingDeliverable([], new Set()), 'correction');
  assert.equal(missingDeliverable(['tests/unit/existing.test.ts'], new Set()), 'correction');
  assert.equal(missingDeliverable(CORRECTION, new Set()), 'regression-test');
  // A test path in changedFiles that was not newly created does not count.
  assert.equal(missingDeliverable(withTest, new Set()), 'regression-test');
  assert.equal(missingDeliverable(withTest, testSet), null);
});

test('gate is inactive before any correction and once both deliverables exist', () => {
  for (const actionType of ['search', 'list', 'read', 'workflow_log']) {
    assert.equal(plannerDeliverableGate({changedFiles: [], newRegressionTests: new Set(), forcedDeliverableTurns: MAX_FORCED_DELIVERABLE_TURNS, actionType}).decision, 'inspect', actionType);
    assert.equal(plannerDeliverableGate({changedFiles: withTest, newRegressionTests: testSet, forcedDeliverableTurns: MAX_FORCED_DELIVERABLE_TURNS, actionType}).decision, 'inspect', actionType);
  }
});

test('after the correction, inspection is force-deliverable, not executed', () => {
  for (const actionType of ['search', 'list', 'read', 'workflow_log']) {
    const gate = plannerDeliverableGate({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: 0, actionType});
    assert.equal(gate.decision, 'force-deliverable', actionType);
    assert.equal(gate.missing, 'regression-test');
  }
});

test('forced turns exhausted with the test still missing settles with the distinct reason', () => {
  const gate = plannerDeliverableGate({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: MAX_FORCED_DELIVERABLE_TURNS, actionType: 'read'});
  assert.equal(gate.decision, 'settle');
  assert.equal(PARIS_PLANNER_DELIVERABLE_INCOMPLETE, 'PARIS_PLANNER_DELIVERABLE_INCOMPLETE');
});

test('write and complete actions are never gated', () => {
  for (const actionType of ['replace', 'create', 'complete']) {
    const gate = plannerDeliverableGate({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: MAX_FORCED_DELIVERABLE_TURNS, actionType});
    assert.equal(gate.decision, 'inspect', actionType);
  }
});

test('deliverable mode follows the forced counter and the extension, only while the test is missing', () => {
  assert.equal(plannerDeliverableMode({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: 0, extensionActive: false}), false);
  assert.equal(plannerDeliverableMode({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: 1, extensionActive: false}), true);
  assert.equal(plannerDeliverableMode({changedFiles: CORRECTION, newRegressionTests: new Set(), forcedDeliverableTurns: 0, extensionActive: true}), true);
  assert.equal(plannerDeliverableMode({changedFiles: withTest, newRegressionTests: testSet, forcedDeliverableTurns: 1, extensionActive: true}), false);
  assert.equal(plannerDeliverableMode({changedFiles: [], newRegressionTests: new Set(), forcedDeliverableTurns: 1, extensionActive: true}), false);
});

test('deliverable constraint names the committed correction and closes inspection', () => {
  const constraint = deliverableActionConstraint(CORRECTION);
  assert.match(constraint, /google-lesson-author\.ts/);
  assert.match(constraint, /MUST be create for a NEW regression test under tests\//);
  assert.match(constraint, /Inspection is CLOSED/);
  assert.ok(!/read only one/.test(constraint), 'no contradictory read offer');
});

// Record-integrity bound (Dec 29, 2026): a no-progress settle over a
// checkpoint that already holds both deliverables misrecords the
// session. plannerSettleRefusal refuses it once (offer-answer); the
// settle proceeds only after the offer was spent, and never applies
// to an incomplete checkpoint.
import {plannerSettleRefusal, MAX_CONSECUTIVE_NO_PROGRESS_TURNS} from '../../lib/devstudio/paris-action-loop.mjs';

test('settle refusal: complete checkpoint at the cutoff is offered its answer, not settled', () => {
  const d = plannerSettleRefusal({noProgressTurns: MAX_CONSECUTIVE_NO_PROGRESS_TURNS, deliverablesComplete: true, answerOffered: false});
  assert.equal(d.decision, 'offer-answer');
});

test('settle refusal: spent offer at the cutoff settles under the ordinary gate', () => {
  const d = plannerSettleRefusal({noProgressTurns: MAX_CONSECUTIVE_NO_PROGRESS_TURNS, deliverablesComplete: true, answerOffered: true});
  assert.equal(d.decision, 'settle');
});

test('settle refusal: incomplete checkpoint at the cutoff settles immediately', () => {
  const d = plannerSettleRefusal({noProgressTurns: MAX_CONSECUTIVE_NO_PROGRESS_TURNS, deliverablesComplete: false, answerOffered: false});
  assert.equal(d.decision, 'settle');
});

test('settle refusal: below the cutoff the session continues regardless', () => {
  assert.equal(plannerSettleRefusal({noProgressTurns: 3, deliverablesComplete: true, answerOffered: false}).decision, 'continue');
  assert.equal(plannerSettleRefusal({noProgressTurns: 0}).decision, 'continue');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseReleaseQuarantineRegistry,
  planReleaseQuarantineIntake,
  releaseQuarantineRepairFingerprint,
} from '../../lib/ai/runtime/release-quarantine-intake.mjs';

const sha = 'a'.repeat(40);
const entry = (overrides = {}) => ({
  id: 'ci-preflight-ci-preflight',
  area: 'CI Preflight — CI Preflight',
  job: 'CI Preflight',
  failureSignature: 'CI Preflight',
  since: '2026-12-31T04:21:29.539Z',
  provedRedBy: { runId: 52899038036, sha },
  introducedBy: null,
  surfacesHeld: [],
  investigation: { name: 'Release quarantine — per-surface admission (owner ruling, Dec 30, 2026)', ref: 'gate-train/promotion-policy-fix-20261230.md' },
  fix: { state: 'in-motion', detail: 'Registered under per-surface admission.', lastMovementAt: '2026-12-31T04:21:29.539Z' },
  maxAgeHoursWithoutMovement: 24,
  ...overrides,
});

test('the register parses only from a readable registry payload', () => {
  assert.deepEqual(parseReleaseQuarantineRegistry(JSON.stringify({ version: 1, entries: [entry()] })), [entry()]);
  assert.equal(parseReleaseQuarantineRegistry('not json'), null);
  assert.equal(parseReleaseQuarantineRegistry(''), null);
  assert.equal(parseReleaseQuarantineRegistry(null), null);
  assert.equal(parseReleaseQuarantineRegistry(JSON.stringify({ version: 1 })), null);
  assert.equal(parseReleaseQuarantineRegistry(JSON.stringify({ entries: 'nope' })), null);
});

test('one priority plan per standing entry, fingerprinted by the entry — never by a run', () => {
  const plans = planReleaseQuarantineIntake([entry()]);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].entryId, 'ci-preflight-ci-preflight');
  assert.equal(plans[0].fingerprint, 'release-quarantine:ci-preflight-ci-preflight');
  assert.equal(plans[0].fingerprint, releaseQuarantineRepairFingerprint('ci-preflight-ci-preflight'));
  assert.ok(plans[0].priorityDesignation.includes('release quarantine register'));
  // The goal names the entry, its job and its proving run + SHA.
  assert.ok(plans[0].goal.includes('entry ci-preflight-ci-preflight'));
  assert.ok(plans[0].goal.includes('"CI Preflight"'));
  assert.ok(plans[0].goal.includes('52899038036'));
  assert.ok(plans[0].goal.includes(sha));
  // A shared check holds nothing; the goal says so.
  assert.ok(plans[0].goal.includes('holds no surface'));
});

test('the goal must never take the run-level intake form the supersede disposition keys on', () => {
  // queuedWorkflowRepairTarget (deployment-repair-events.mjs) parses
  // only goals of the run-level form and its disposition settles those
  // repairs as superseded when main advances — the exact kill that
  // left tonight's directed reds unworked. A register repair's
  // subject is the standing entry, which survives main advancing.
  for (const plan of planReleaseQuarantineIntake([entry()])) {
    assert.equal(plan.goal.startsWith('Diagnose and correct failed production release'), false);
    assert.equal(plan.fingerprint.startsWith('deployment:'), false);
  }
});

test('a surface-holding entry names the surfaces it holds', () => {
  const plans = planReleaseQuarantineIntake([entry({
    id: 'chw-programschema-ts2740-admin',
    job: 'TypeScript — admin',
    failureSignature: 'TypeScript — admin',
    surfacesHeld: ['admin'],
    introducedBy: 'e494e4e2e0d9f8a1b2c3d4e5f6a7b8c9d0e1f2a3',
  })]);
  assert.equal(plans.length, 1);
  assert.ok(plans[0].goal.includes('holds these surfaces at their current build: admin'));
  assert.ok(plans[0].goal.includes('introduced by e494e4e2e0d9f8a1b2c3d4e5f6a7b8c9d0e1f2a3'));
});

test('entries missing the register identity file nothing', () => {
  assert.deepEqual(planReleaseQuarantineIntake([]), []);
  assert.deepEqual(planReleaseQuarantineIntake(null), []);
  assert.deepEqual(planReleaseQuarantineIntake([entry({ id: '' })]), []);
  assert.deepEqual(planReleaseQuarantineIntake([entry({ job: '' })]), []);
  assert.deepEqual(planReleaseQuarantineIntake([entry({ provedRedBy: null })]), []);
  assert.deepEqual(planReleaseQuarantineIntake([entry({ provedRedBy: { runId: 'x', sha } })]), []);
  assert.deepEqual(planReleaseQuarantineIntake([entry({ provedRedBy: { runId: 1, sha: 'short' } })]), []);
});

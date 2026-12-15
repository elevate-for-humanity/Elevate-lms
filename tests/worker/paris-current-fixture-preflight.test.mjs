import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {failedLearnerPreflight} from '../../lib/devstudio/paris-action-loop.mjs';

const provision = 'Provision and attest a disposable PARIS learner';
const cleanup = "Remove and verify only this attempt's drafts, chat and disposable learner";
const oldStep = 'Attest the synthetic account and cleanup access before writes';
const mismatch = '2026-12-15T10:30:21.2074913Z PARIS_QA_PROFILE_MISMATCH';
const failure = name => ({name, conclusion:'failure'});

test('current production provisioning and cleanup failures are classified as protected identity preflight', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/registered-apprenticeship-e2e.yml', import.meta.url), 'utf8');
  for (const name of [provision, cleanup]) {
    assert.ok(workflow.includes('- name: ' + name), 'fixture step must match the live workflow contract');
    assert.equal(failedLearnerPreflight([failure(name)], mismatch), true);
    assert.equal(failedLearnerPreflight([failure(name)], mismatch.replace('2074913', '5974149')), true);
    assert.equal(failedLearnerPreflight([failure(name)], 'PARIS_QA_PROFILE_MISMATCH\r\n'), true);
  }
});

test('legacy attestation failures remain supported', () => {
  for (const log of ['PARIS_QA_LEARNER_ATTESTATION_FAILED',
    '2026-12-14T12:53:57.3409753Z PARIS_QA_LEARNER_ATTESTATION_FAILED']) {
    assert.equal(failedLearnerPreflight([failure(oldStep)], log), true);
  }
});

test('a matching symbol cannot replace proof that the corresponding trusted step failed', () => {
  for (const steps of [[], null, [failure('Run unrelated browser assertions')],
    [{name:provision, conclusion:'success'}, failure('Run browser')],
    [{name:cleanup, conclusion:'skipped'}], [failure(oldStep)]]) {
    assert.equal(failedLearnerPreflight(steps, mismatch), false);
  }
  assert.equal(failedLearnerPreflight([failure(provision)], 'PARIS_QA_LEARNER_ATTESTATION_FAILED'), false);
});

test('quoted code, commands, diagnostic prefixes and lookalike symbols do not trigger the protected handoff', () => {
  for (const text of [
    'echo PARIS_QA_PROFILE_MISMATCH',
    "console.error('PARIS_QA_PROFILE_MISMATCH')",
    '2026-12-15T10:30:21.2074913Z ##[group]Run echo PARIS_QA_PROFILE_MISMATCH',
    '2026-12-15T10:30:21.2074913Z expected PARIS_QA_PROFILE_MISMATCH',
    'PARIS_QA_PROFILE_MISMATCH_EXTRA',
    'PARIS_QA_PROFILE_MISMATCH fake',
    '2026-12-15T' + '0'.repeat(10000) + 'Z PARIS_QA_PROFILE_MISMATCH',
    null, undefined, {message:'PARIS_QA_PROFILE_MISMATCH'},
  ]) {
    assert.equal(failedLearnerPreflight([failure(provision), failure(cleanup)], text), false);
  }
});

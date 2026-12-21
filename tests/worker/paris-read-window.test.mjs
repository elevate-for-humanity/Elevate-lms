import test from 'node:test';
import assert from 'node:assert/strict';
import * as loop from '../../lib/devstudio/paris-action-loop.mjs';
import {rememberVerifiedRepairSource} from '../../lib/devstudio/paris-source-evidence.mjs';

test('single-turn checkpoints retain verified progress beyond the two-excerpt window', () => {
  let saved = {verifiedSourceExcerpts: []};
  for (const path of ['lib/a.ts','lib/b.ts','tests/unit/a.test.ts','lib/c.ts','lib/a.ts','lib/d.ts','lib/e.ts','lib/f.ts']) {
    assert.equal(loop.plannerProgressGate({...saved, actionType:'read'}).decision, 'inspect');
    const verifiedSourceExcerpts = rememberVerifiedRepairSource(saved.verifiedSourceExcerpts,
      {path, sha:'a'.repeat(40), excerpt:'export const value = 1;'});
    const verifiedReadPaths = loop.rememberApplicationReads(saved.verifiedReadPaths, verifiedSourceExcerpts);
    saved = JSON.parse(JSON.stringify({verifiedSourceExcerpts, verifiedReadPaths}));
  }
  assert.equal(saved.verifiedSourceExcerpts.length, 2);
  assert.deepEqual(loop.plannerProgressGate({...saved, actionType:'search'}), {decision:'force-write', verifiedReads:6});
  assert.equal(loop.plannerProgressGate({...saved, actionType:'replace'}).decision, 'inspect');
  assert.equal(loop.plannerProgressGate({...saved, actionType:'read', forcedWriteTurns:3}).decision, 'settle');
});

test('protected learner preflight requires the failed step and the actual diagnostic', () => {
  const step = {name:'Attest the synthetic account and cleanup access before writes', conclusion:'failure'};
  const log = '2026-12-14T12:53:57.3409753Z PARIS_QA_LEARNER_ATTESTATION_FAILED';
  assert.equal(loop.failedLearnerPreflight([step], log), true);
  assert.equal(loop.failedLearnerPreflight([{...step, conclusion:'success'}], log), false);
  assert.equal(loop.failedLearnerPreflight([step], 'echo PARIS_QA_LEARNER_ATTESTATION_FAILED'), false);
});

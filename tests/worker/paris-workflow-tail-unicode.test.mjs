import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

test('unannotated workflow tail never starts with half of a surrogate pair', () => {
  const log = 'ordinary diagnostic '+ '😀'.repeat(1000) + '\nlast diagnostic token=fixture-secret';
  for (let limit=500; limit<510; limit++) {
    const evidence=failedWorkflowLogExcerpt(log,limit);
    assert.equal(evidence.isWellFormed(),true);
    assert.ok(evidence.length<=limit);
    assert.match(evidence,/last diagnostic credential=\[redacted\]$/);
    assert.doesNotMatch(evidence,/fixture-secret/);
  }
});

test('ASCII tail and recognized failure selection retain their existing behavior', () => {
  const plain='x'.repeat(1000)+'\nfinal diagnostic';
  assert.equal(failedWorkflowLogExcerpt(plain,500),plain.slice(-500));
  const diagnostic='lib/example.ts(1,2): error TS2322: mismatch';
  const evidence=failedWorkflowLogExcerpt(diagnostic+'\n'+ 'cleanup\n'.repeat(100)+'##[error]Process completed with exit code 1.',500);
  assert.match(evidence,/lib\/example.ts\(1,2\): error TS2322/);
  assert.match(evidence,/Process completed with exit code 1/);
});

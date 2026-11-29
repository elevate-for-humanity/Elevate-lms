import test from 'node:test';
import assert from 'node:assert/strict';
import {nextRepairActionConstraint,hasApplicationSourceCorrection,assertCommittedWriteReadback} from '../../lib/devstudio/paris-action-loop.mjs';
import {missingRepairDeliverables} from '../../lib/devstudio/paris-repair-deliverables.mjs';

const source='lib/producer.ts';
const regression='tests/worker/producer.test.mjs';
test('after a source and regression write, request completion rather than another test',()=>{
  for (const path of [regression,'tests/unit/producer.test.ts','tests/unit/producer.test.tsx']) {
    const guidance=nextRepairActionConstraint(['read:'+source],2,[source,path]);
    assert.match(guidance,/NEXT JSON action should be complete/);
    assert.match(guidance,/independent validation/);
    assert.doesNotMatch(guidance,/Create a new independent regression test/);
  }
});
test('test-only or source-only changes retain their existing repair guidance',()=>{
  assert.match(nextRepairActionConstraint([],1,[regression]),/Only non-application changes/);
  for(const paths of [[source],[source,'tests/helpers/guard.ts'],[source,'tests/worker/producer.spec.ts'],[source,'lib/producer.test.ts']]) {
    assert.match(nextRepairActionConstraint([],paths.length,paths),/Create a new independent regression test/);
  }
  assert.equal(hasApplicationSourceCorrection([regression]),false);
});
test('completion guidance does not change independent deliverable and readback gates',()=>{
  assert.equal(missingRepairDeliverables(new Set([source,regression]),new Set()),true);
  assert.equal(missingRepairDeliverables(new Set([regression]),new Set([regression])),true);
  assert.equal(missingRepairDeliverables(new Set([source,regression]),new Set([regression])),false);
  const sha='a'.repeat(40),blob='b'.repeat(40);
  const receipt={expectedContent:'fixed',observedContent:'fixed',commitSha:sha,branchSha:sha,expectedBlobSha:blob,observedBlobSha:blob};
  assert.equal(assertCommittedWriteReadback(receipt).verified,true);
  assert.throws(()=>assertCommittedWriteReadback({...receipt,observedContent:'old'}),/PARIS_SOURCE_WRITE_READBACK_MISMATCH/);
});

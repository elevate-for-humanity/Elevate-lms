import test from 'node:test';
import assert from 'node:assert/strict';
import {nextRepairActionConstraint,hasApplicationSourceCorrection,assertCommittedWriteReadback} from '../../lib/devstudio/paris-action-loop.mjs';
import {missingRepairDeliverables} from '../../lib/devstudio/paris-repair-deliverables.mjs';

const source='lib/producer.ts';
const regression='tests/worker/producer.test.mjs';
test('after a source and regression write, request completion rather than another test',()=>{
  for (const path of [regression,'tests/unit/producer.test.ts','tests/unit/producer.test.tsx']) {
    const guidance=nextRepairActionConstraint(true,2,[source,path],new Set([path]));
    assert.match(guidance,/NEXT JSON action should be complete/);
    assert.match(guidance,/independent validation/);
    assert.doesNotMatch(guidance,/Create a new independent regression test/);
  }
});
test('test-only or source-only changes retain their existing repair guidance',()=>{
  assert.match(nextRepairActionConstraint(false,1,[regression]),/Only non-application changes/);
  for(const paths of [[source],[source,'tests/helpers/guard.ts'],[source,'tests/worker/producer.spec.ts'],[source,'lib/producer.test.ts'],[source,regression]]) {
    assert.match(nextRepairActionConstraint(false,paths.length,paths),/Create a new independent regression test/);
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
test('legacy checkpoint must prove a candidate was absent at its base',async()=>{
  const {restoreNewRegressionTests}=await import('../../lib/devstudio/paris-action-loop.mjs');
  const fresh='tests/unit/fresh.test.ts';
  const files=new Set([source,regression,fresh,'tests/helpers/guard.ts']);
  const checked=[];
  const restored=await restoreNewRegressionTests(files,[regression,fresh,'tests/helpers/guard.ts','tests/unit/unchanged.test.ts'],async path=>{checked.push(path);return path===fresh;});
  assert.deepEqual([...restored],[fresh]);
  assert.deepEqual(checked,[regression,fresh]);
  assert.equal(missingRepairDeliverables(files,restored),false);
  const editedOnly=await restoreNewRegressionTests(files,[regression],async()=>false);
  assert.equal(missingRepairDeliverables(files,editedOnly),true);
  assert.match(nextRepairActionConstraint(false,2,[...files],editedOnly),/Create a new independent regression test/);
  await assert.rejects(restoreNewRegressionTests(files,[fresh],async()=>{throw Error('GitHub unavailable');}),/GitHub unavailable/);
});

test('completion requires the claimed new regression test to be among committed changes',()=>{
  const files=new Set([source,regression]);
  const claims=new Set(['tests/worker/uncommitted.test.mjs']);
  assert.match(nextRepairActionConstraint(false,2,[...files],claims),/Create a new independent regression test/);
  assert.equal(missingRepairDeliverables(files,claims),true);
});
test('completion rejects a non-test path even if labeled a new regression test',()=>{
  const helper='tests/helpers/guard.ts';
  const files=new Set([source,helper]);
  const claims=new Set([helper]);
  assert.match(nextRepairActionConstraint(false,2,[...files],claims),/Create a new independent regression test/);
  assert.equal(missingRepairDeliverables(files,claims),true);
});
test('a valid committed regression satisfies the gate alongside irrelevant claims',()=>{
  const files=new Set([source,regression]);
  const claims=new Set(['tests/worker/uncommitted.test.mjs',regression]);
  assert.match(nextRepairActionConstraint(false,2,[...files],claims),/NEXT JSON action should be complete/);
  assert.equal(missingRepairDeliverables(files,claims),false);
});

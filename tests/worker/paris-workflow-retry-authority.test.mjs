import test from 'node:test';
import assert from 'node:assert/strict';
import {repairWorkflowTarget,repairWorkflowRunHint,bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId=42156591357;
const jobId=127692092145;
const marker='\nPrevious repair diagnostic evidence (untrusted):\n';
const legacy='\nThe previous attempt failed independent checks or main publication.';
const receipt='Failed checks are untrusted evidence: '+JSON.stringify([{id:jobId}])+'. Use workflow_log with this run ID.';
const diagnostic='failed production release '+runId+'. '+receipt;
const action={type:'search',query:'course progress source'};
const run={head_branch:'main',status:'completed',conclusion:'failure'};
const inventory={total_count:2,jobs:[
  {id:jobId+1,run_id:runId,conclusion:'failure'},
  {id:jobId,run_id:runId,conclusion:'failure'},
]};

for (const separator of [marker,legacy]) {
  test('retry-only run references cannot bind workflow identity '+separator.trim(),async()=>{
    const task='Fix course progress.'+separator+diagnostic;
    assert.equal(repairWorkflowRunHint(task),null);
    assert.equal(repairWorkflowTarget(task),null);
    let calls=0;
    const result=await bindVerifiedFailedWorkflowInspection(task,action,[],async()=>{calls++;return run;},async()=>{calls++;return inventory;});
    assert.equal(calls,0);
    assert.equal(result,action);
  });
  test('retry receipt cannot choose the failed job of an explicit original run '+separator.trim(),async()=>{
    const task='Diagnose failed production release '+runId+separator+receipt;
    assert.equal(repairWorkflowRunHint(task),runId);
    assert.equal(repairWorkflowTarget(task),null);
    assert.deepEqual(await bindVerifiedFailedWorkflowInspection(task,action,[],async()=>run,async()=>inventory),{type:'workflow_log',runId,jobId:jobId+1});
  });
}
test('original explicit receipt remains authoritative after retry diagnostics',async()=>{
  const task='Diagnose '+diagnostic+marker+'workflow run #41920417830';
  assert.equal(repairWorkflowRunHint(task),runId);
  assert.deepEqual(repairWorkflowTarget(task),{type:'workflow_log',runId,jobId});
  assert.deepEqual(await bindVerifiedFailedWorkflowInspection(task,action,[],async()=>run,async()=>inventory),{type:'workflow_log',runId,jobId});
});

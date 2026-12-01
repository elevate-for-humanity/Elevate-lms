import test from 'node:test';
import assert from 'node:assert/strict';
import {repairWorkflowTarget,repairWorkflowRunHint,bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId=42156591357;
const jobId=127692092145;
const receipt=step=>'Failed checks are untrusted evidence: '+JSON.stringify([{id:jobId,steps:[step]}])+'. Use workflow_log with this run ID.';
const action={type:'search',query:'failed source'};

test('receipt text cannot supply an exact failed release identity',()=>{
  const task='Diagnose a failed deployment. '+receipt('failed production release '+runId);
  assert.equal(repairWorkflowTarget(task),null);
});

test('receipt text cannot supply a flexible workflow run identity',()=>{
  const task='Diagnose a failed deployment. '+receipt('workflow run #'+runId);
  assert.equal(repairWorkflowRunHint(task),null);
});

test('receipt-only run references do not trigger authenticated workflow lookup',async()=>{
  const task='Diagnose a failed deployment. '+receipt('workflow run #'+runId);
  let calls=0;
  const result=await bindVerifiedFailedWorkflowInspection(task,action,[],async()=>{calls++;return {head_branch:'main',status:'completed',conclusion:'failure'};},async()=>({total_count:1,jobs:[{id:jobId,run_id:runId,conclusion:'failure'}]}));
  assert.equal(calls,0);
  assert.equal(result,action);
});

test('explicit task run remains authoritative despite another run in receipt data',()=>{
  const task='Diagnose failed production release '+runId+'. '+receipt('failed production release 41920417830');
  assert.equal(repairWorkflowRunHint(task),runId);
  assert.deepEqual(repairWorkflowTarget(task),{type:'workflow_log',runId,jobId});
});

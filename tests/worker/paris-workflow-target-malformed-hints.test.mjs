import test from 'node:test';
import assert from 'node:assert/strict';
import {repairWorkflowTarget,bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId=42156591357;
const jobId=127692092145;
const task=entries=>`Diagnose failed production release ${runId}. Failed checks are untrusted evidence: ${JSON.stringify(entries)}. Use workflow_log with this run ID`;
const discovery={type:'search',query:'source of failed check'};
const run={head_branch:'main',status:'completed',conclusion:'failure'};
const inventory={total_count:1,jobs:[{id:jobId,run_id:runId,conclusion:'failure'}]};

test('null entries cannot crash parsing of untrusted incident evidence',()=>{
  assert.equal(repairWorkflowTarget(task([null])),null);
  assert.equal(repairWorkflowTarget(task([null,{id:jobId}])),null);
});

test('mixed valid and malformed entries are ambiguous, not an exact target',()=>{
  for(const entries of [[{id:jobId},{}],[{id:jobId},{id:'123'}],[{id:jobId},{id:-1}],[{id:jobId},false]]) {
    assert.equal(repairWorkflowTarget(task(entries)),null);
  }
});

test('malformed exact evidence falls back to the verified run/job API',async()=>{
  let runReads=0,jobReads=0;
  const result=await bindVerifiedFailedWorkflowInspection(task([null]),discovery,[],async id=>{
    assert.equal(id,runId);runReads++;return run;
  },async id=>{assert.equal(id,runId);jobReads++;return inventory;});
  assert.deepEqual(result,{type:'workflow_log',runId,jobId});
  assert.equal(runReads,1);assert.equal(jobReads,1);
});

test('mixed hints cannot choose a job when authenticated API says the run is not a failure',async()=>{
  const result=await bindVerifiedFailedWorkflowInspection(task([{id:jobId},{}]),discovery,[],async()=>({...run,conclusion:'success'}),async()=>{throw Error('unexpected job read');});
  assert.equal(result,discovery);
});

test('valid single-job evidence still binds the supplied diagnostic target',()=>{
  assert.deepEqual(repairWorkflowTarget(task([{id:jobId}])),{type:'workflow_log',runId,jobId});
});

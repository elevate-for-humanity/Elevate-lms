import test from 'node:test';
import assert from 'node:assert/strict';
import {bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId=42156591255;
const task=`Diagnose failed production release ${runId}.`;
const run={head_branch:'main',status:'completed',conclusion:'failure'};
const job={id:127694806127,run_id:runId,conclusion:'failure'};
const search={type:'search',query:'failed release source'};
const inspect=inventory=>bindVerifiedFailedWorkflowInspection(task,search,[],async()=>run,async()=>inventory);

test('partial inventories below the page limit do not bind incomplete evidence',async()=>{
  assert.equal(await inspect({total_count:2,jobs:[job]}),search);
});

test('missing, inconsistent or nonnumeric counts are not complete inventories',async()=>{
  for(const total_count of [undefined,0,'1',NaN,-1,1.5]) {
    assert.equal(await inspect({total_count,jobs:[job]}),search);
  }
});

test('complete authenticated inventories still bind a real failed job',async()=>{
  assert.deepEqual(await inspect({total_count:1,jobs:[job]}),{type:'workflow_log',runId,jobId:job.id});
  assert.equal(await inspect({total_count:0,jobs:[]}),search);
});

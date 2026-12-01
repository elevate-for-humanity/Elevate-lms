import test from 'node:test';
import assert from 'node:assert/strict';
import {bindVerifiedFailedWorkflowInspection,isCompleteWorkflowJobInventory} from '../../lib/devstudio/paris-workflow-target.mjs';
import {formatFailedReleaseChecks} from '../../lib/ai/runtime/deployment-repair-events.mjs';

const runId=42156591255;
const task='Diagnose failed production release '+runId+'.';
const action={type:'search',query:'failed source'};
const run={head_branch:'main',status:'completed',conclusion:'failure'};
const job={id:10,run_id:runId,conclusion:'failure'};
const inspect=inventory=>bindVerifiedFailedWorkflowInspection(task,action,[],async()=>run,async()=>inventory);

test('a mixed-run response is not a complete inventory even if count and job IDs match',async()=>{
 const inventory={total_count:2,jobs:[job,{id:11,run_id:99,conclusion:'failure'}]};
 assert.equal(isCompleteWorkflowJobInventory(inventory,runId),false);
 assert.equal(await inspect(inventory),action);
 assert.equal(formatFailedReleaseChecks(inventory,runId),'null');
});
test('a missing or string run membership cannot occupy a slot in the inventory',async()=>{
 for(const run_id of [undefined,null,String(runId),0]){
  const inventory={total_count:2,jobs:[job,{id:11,run_id,conclusion:'success'}]};
  assert.equal(isCompleteWorkflowJobInventory(inventory,runId),false);
  assert.equal(await inspect(inventory),action);
 }
});
test('an entirely foreign inventory or invalid requested run cannot be certified',()=>{
 const inventory={total_count:1,jobs:[{...job,run_id:99}]};
 assert.equal(isCompleteWorkflowJobInventory(inventory,runId),false);
 for(const invalid of [undefined,null,0,'42156591255'])
  assert.equal(isCompleteWorkflowJobInventory({total_count:1,jobs:[job]},invalid),false);
});
test('a complete exact-run inventory remains actionable',async()=>{
 const inventory={total_count:2,jobs:[job,{id:11,run_id:runId,conclusion:'success'}]};
 assert.equal(isCompleteWorkflowJobInventory(inventory,runId),true);
 assert.deepEqual(await inspect(inventory),{type:'workflow_log',runId,jobId:10});
 assert.deepEqual(JSON.parse(formatFailedReleaseChecks(inventory,runId)),[{id:10,name:'',steps:[]}]);
});

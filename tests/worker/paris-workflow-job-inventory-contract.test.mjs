import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindVerifiedFailedWorkflowInspection,isCompleteWorkflowJobInventory} from '../../lib/devstudio/paris-workflow-target.mjs';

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


test('shared inventory contract rejects null, incomplete, invalid and over-limit inputs',()=>{
  for(const inventory of [null,undefined,{}, {jobs:null,total_count:0},
    {jobs:[job]}, {jobs:[job],total_count:'1'}, {jobs:[job],total_count:2},
    {jobs:[],total_count:-1}, {jobs:[job],total_count:1.5},
    {jobs:Array(101).fill(job),total_count:101}]) {
    assert.equal(Boolean(isCompleteWorkflowJobInventory(inventory,runId)),false);
  }
  assert.equal(isCompleteWorkflowJobInventory({jobs:[job],total_count:1},runId),true);
  assert.equal(isCompleteWorkflowJobInventory({jobs:[],total_count:0},runId),true);
  assert.equal(isCompleteWorkflowJobInventory({jobs:Array.from({length:100},(_,i)=>({...job,id:job.id+i})),total_count:100},runId),true);
});

test('duplicate jobs cannot conceal missing entries despite matching counts',async()=>{
  const inventory={total_count:2,jobs:[job,{...job}]};
  assert.equal(isCompleteWorkflowJobInventory(inventory,runId),false);
  assert.equal(await inspect(inventory),search);
});

test('malformed job identities cannot occupy a slot in a complete inventory',async()=>{
  for(const invalid of [null,{}, {...job,id:0}, {...job,id:'123'}, {...job,id:NaN},
    {...job,id:1.5}, {...job,id:Number.MAX_SAFE_INTEGER+1}]) {
    const inventory={total_count:2,jobs:[job,invalid]};
    assert.equal(isCompleteWorkflowJobInventory(inventory,runId),false);
    assert.equal(await inspect(inventory),search);
  }
});

test('direct workflow log execution uses the same inventory contract before job selection',()=>{
  const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
  const importLine="import {bindRepairWorkflowInspection,bindVerifiedFailedWorkflowInspection,isCompleteWorkflowJobInventory} from './paris-workflow-target.mjs';";
  const inventoryRead="const inventory=await githubJson('/actions/runs/'+action.runId+'/jobs?per_page=100');";
  const guard="if(!isCompleteWorkflowJobInventory(inventory, action.runId))";
  const rejection="throw Error('PARIS_WORKFLOW_JOB_INVENTORY_INCOMPLETE');";
  const selection="const job=inventory.jobs.find";
  assert.ok(source.includes(importLine));
  const start=source.indexOf(inventoryRead);
  assert.ok(start>=0);
  const end=source.indexOf(selection,start);
  assert.ok(end>start);
  assert.equal(source.slice(start,end).split(/\s+/).join(' '),[inventoryRead,guard,rejection,''].join(' '));
});

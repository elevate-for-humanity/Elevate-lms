import test from 'node:test';
import assert from 'node:assert/strict';
import {recordFailedRepairWorkflow,expireUnclaimedRepairDispatch,repairDispatchValues} from '../../lib/ai/runtime/repair-workflow-reconciliation.mjs';

function database(row,{error=null}={}) {
  const state={...row};
  let mutations=0;
  return {state,mutations:()=>mutations,async rpc(name,args){
    assert.equal(name,'reconcile_paris_unbound_dispatch');
    if(error)return {data:null,error};
    if(state.id!==args.p_repair_id||state.status!=='dispatched'||state.workflow_run_id!==null||
        state.ledger_revision!==args.p_revision||state.attempt_count!==args.p_attempt||state.updated_at!==args.p_updated_at)
      return {data:'stale',error:null};
    Object.assign(state,{status:'blocked',error_code:'REPAIR_DISPATCH_FAILED_UNCONFIRMED'});mutations++;
    return {data:'blocked',error:null};
  },from(table){
    assert.equal(table,'paris_code_repairs');
    return {update(values){
      const filters=[];
      const query={eq(key,value){filters.push([key,value]);return query;},is(key,value){filters.push([key,value]);return query;},select(){return query;},
        async maybeSingle(){
          if(error)return {data:null,error};
          if(!filters.every(([key,value])=>state[key]===value))return {data:null,error:null};
          Object.assign(state,values);mutations++;return {data:{id:state.id},error:null};
        }};
      return query;
    }};
  }};
}
const snapshot={id:'repair',status:'patching',updated_at:'2026-11-07T14:10:00Z',workflow_run_id:7,ledger_revision:9,attempt_count:1};
const failed={id:7,status:'completed',conclusion:'failure',path:'.github/workflows/paris-code-repair.yml',event:'workflow_dispatch',head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'}};
test('a late failed-workflow observation preserves a newer precise planner diagnosis',async()=>{
  const db=database({...snapshot,status:'blocked',updated_at:'2026-11-07T14:11:00Z',error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION'});
  assert.equal(await recordFailedRepairWorkflow(db,snapshot,failed),false);
  assert.equal(db.state.error_code,'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION');
});
test('matching active snapshot records an actual failure, while a newer same-state checkpoint survives',async()=>{
  const db=database(snapshot);
  assert.equal(await recordFailedRepairWorkflow(db,snapshot,failed),true);
  assert.equal(db.state.error_code,'REPAIR_WORKFLOW_failure');
  const changed=database({...snapshot,updated_at:'2026-11-07T14:11:00Z'});
  assert.equal(await recordFailedRepairWorkflow(changed,snapshot,failed),false);
  assert.equal(changed.state.status,'patching');
});
test('a successful or active workflow cannot block a repair',async()=>{
  for(const run of [{...failed,conclusion:'success'},{...failed,status:'in_progress',conclusion:null}]) {
    const db=database(snapshot);
    assert.equal(await recordFailedRepairWorkflow(db,snapshot,run),false);
    assert.equal(db.state.status,'patching');
  }
});
for(const [name,change] of Object.entries({wrong_id:{id:8},missing_id:{id:undefined},wrong_workflow:{path:'.github/workflows/ci.yml'},wrong_event:{event:'push'},wrong_branch:{head_branch:'other'},wrong_repository:{head_repository:{full_name:'other/repo'}}}))test(name+' cannot block a repair',async()=>{
 const db=database(snapshot);assert.equal(await recordFailedRepairWorkflow(db,snapshot,{...failed,...change}),false);assert.equal(db.mutations(),0);
});
for(const [name,change] of Object.entries({new_revision:{ledger_revision:10},new_run:{workflow_run_id:8},new_attempt:{attempt_count:2}}))test(name+' fences a stale snapshot even with identical timestamps',async()=>{
 const db=database({...snapshot,...change});assert.equal(await recordFailedRepairWorkflow(db,snapshot,failed),false);assert.equal(db.mutations(),0);
});
test('invalid revision or missing workflow binding cannot authorize a failure receipt',async()=>{
 for(const change of [{ledger_revision:undefined},{ledger_revision:-1},{ledger_revision:1.5},{workflow_run_id:null},{attempt_count:undefined}]){
  const row={...snapshot,...change};const db=database(row);assert.equal(await recordFailedRepairWorkflow(db,row,failed),false);assert.equal(db.mutations(),0);
 }
});
const unclaimed={...snapshot,status:'dispatched',workflow_run_id:null};
const later=Date.parse('2026-11-07T15:00:00Z');
test('unclaimed dispatch expiry records uncertainty once and preserves attempt history',async()=>{
 const db=database({...unclaimed,attempt_history:[{error:'prior'}]});assert.equal(await expireUnclaimedRepairDispatch(db,unclaimed,later),true);
 assert.equal(db.state.error_code,'REPAIR_DISPATCH_FAILED_UNCONFIRMED');assert.equal(db.state.attempt_count,1);assert.deepEqual(db.state.attempt_history,[{error:'prior'}]);assert.equal(await expireUnclaimedRepairDispatch(db,unclaimed,later),false);
});
test('expiry cannot overwrite a newer ledger revision or newly associated workflow',async()=>{
 for(const change of [{ledger_revision:10},{workflow_run_id:7},{attempt_count:2}]){
 const db=database({...unclaimed,...change});assert.equal(await expireUnclaimedRepairDispatch(db,unclaimed,later),false);assert.equal(db.mutations(),0);
 }
});
test('expiry with unknown revision or attempt is ineligible',async()=>{
 for(const change of [{ledger_revision:undefined},{ledger_revision:-1},{attempt_count:undefined},{attempt_count:-1}]){
 const row={...unclaimed,...change};const db=database(row);assert.equal(await expireUnclaimedRepairDispatch(db,row,later),false);assert.equal(db.mutations(),0);
 }
});
test('database failures still propagate and do not become success',async()=>{
 const err=Error('database unavailable');await assert.rejects(recordFailedRepairWorkflow(database(snapshot,{error:err}),snapshot,failed),/database unavailable/);await assert.rejects(expireUnclaimedRepairDispatch(database(unclaimed,{error:err}),unclaimed,later),/database unavailable/);
});
test('dispatch payload retains history and increments exactly once',()=>{
 const values=repairDispatchValues({...snapshot,attempt_history:[{error:'prior'}]},'2026-11-07T15:00:00Z');assert.equal(values.attempt_count,2);assert.equal(values.workflow_run_id,null);
 // Prior entry, the retired-association record, and the claim's own
 // trace entry (Dec 24, 2026) — the claim never leaves the row without
 // a history record of the transition.
 assert.equal(values.attempt_history.length,3);
 assert.deepEqual(values.attempt_history[2],{event:'dispatch-claimed',attempt:2,at:'2026-11-07T15:00:00Z'});
});
test('release-owned or protected merge repairs stay with their dedicated reconciler',async()=>{
 for(const change of [{release_sha:'a'.repeat(40)},{verification:{pullRequest:{number:42}}}]){
  const row={...snapshot,...change};const db=database(row);assert.equal(await recordFailedRepairWorkflow(db,row,failed),false);assert.equal(db.mutations(),0);
  const dispatched={...unclaimed,...change};const db2=database(dispatched);assert.equal(await expireUnclaimedRepairDispatch(db2,dispatched,later),false);assert.equal(db2.mutations(),0);
 }
});

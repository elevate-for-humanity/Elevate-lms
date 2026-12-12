import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordOwnedParisPrepareFailure} from './paris-owned-transition.mjs';

const now='2026-12-12T12:00:00Z';
const args={id:'repair',runId:7,errorCode:'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT',rawMessage:'The operation was aborted.',now};
function fixture({beforeWrite,readError,writeError,invalidReadback=false,verification={older:true}}={}) {
  const state={row:{id:'repair',workflow_run_id:7,status:'patching',ledger_revision:4,verification},reads:0,writes:0};
  const db={from(table){
    assert.equal(table,'paris_code_repairs');
    const filters={};let patch;
    const query={select(){return query;},eq(key,value){filters[key]=value;return query;},update(value){patch=value;return query;},async maybeSingle(){
      const matches=()=>Object.entries(filters).every(([k,v])=>state.row[k]===v);
      if (!patch) {state.reads++;return {data:matches()?structuredClone(state.row):null,error:readError};}
      state.writes++;beforeWrite?.(state);
      if (writeError) return {data:null,error:writeError};
      if (!matches()) return {data:null,error:null};
      state.row={...state.row,...patch,ledger_revision:state.row.ledger_revision+1};
      return {data:{id:state.row.id,ledger_revision:invalidReadback?0:state.row.ledger_revision},error:null};
    }};return query;
  }};
  return {db,state};
}

test('prepare failure merges current verification and keeps its original diagnostic',async()=>{
  const {db,state}=fixture({verification:{newer:{release:'evidence'}}});
  assert.equal(await recordOwnedParisPrepareFailure(db,args),true);
  assert.deepEqual(state.row.verification,{newer:{release:'evidence'},prepareErrorDetail:{message:args.rawMessage,at:now}});
  assert.equal(state.row.status,'blocked');assert.equal(state.row.error_code,args.errorCode);
});
test('revision race retries from fresh owned evidence rather than replacing it',async()=>{
  const {db,state}=fixture({beforeWrite(s){if(s.writes===1){s.row.ledger_revision++;s.row.verification={...s.row.verification,newer:true};}}});
  assert.equal(await recordOwnedParisPrepareFailure(db,args),true);
  assert.equal(state.row.verification.newer,true);assert.equal(state.writes,2);assert.equal(state.reads,2);
});
test('a newer workflow or state wins without any stale diagnostic write',async()=>{
  for (const change of [{workflow_run_id:8},{status:'validating'}]) {
    const {db,state}=fixture({beforeWrite(s){Object.assign(s.row,change);s.row.ledger_revision++;}});
    assert.equal(await recordOwnedParisPrepareFailure(db,args),false);
    assert.deepEqual(state.row.verification,{older:true});assert.equal(state.writes,1);
  }
});
test('persistent revision contention is bounded and does not discard evidence',async()=>{
  const {db,state}=fixture({beforeWrite(s){s.row.ledger_revision++;}});
  await assert.rejects(recordOwnedParisPrepareFailure(db,args),/SNAPSHOT_STALE/);
  assert.equal(state.writes,3);assert.equal(state.row.status,'patching');
});
test('database errors are propagated, malformed verification and readback fail closed',async()=>{
  for (const options of [{readError:Error('read failure')},{writeError:Error('write failure')},{verification:[]},{invalidReadback:true}]) {
    const {db,state}=fixture(options);
    await assert.rejects(recordOwnedParisPrepareFailure(db,args),/failure|SNAPSHOT_INVALID|READBACK_INVALID/);
    assert.ok(state.writes<=1);
  }
});
test('already canonical errors do not rewrite verification at all',async()=>{
  const {db,state}=fixture({beforeWrite(s){s.row.verification={newer:true};s.row.ledger_revision++;}});
  assert.equal(await recordOwnedParisPrepareFailure(db,{...args,rawMessage:args.errorCode}),true);
  assert.deepEqual(state.row.verification,{newer:true});assert.equal(state.reads,0);
});

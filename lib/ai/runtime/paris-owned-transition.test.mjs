import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordOwnedParisPrepareFailure} from './paris-owned-transition.mjs';

const now='2026-12-12T12:00:00Z';
const args={id:'repair',runId:7,revision:4,errorCode:'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT',rawMessage:'The operation was aborted.',now};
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
test('revision race preserves newer evidence and stops the stale writer',async()=>{
  const {db,state}=fixture({beforeWrite(s){if(s.writes===1){s.row.ledger_revision++;s.row.verification={...s.row.verification,newer:true};}}});
  assert.equal(await recordOwnedParisPrepareFailure(db,args),false);
  assert.equal(state.row.verification.newer,true);assert.equal(state.writes,1);assert.equal(state.reads,2);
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
  assert.equal(await recordOwnedParisPrepareFailure(db,args),false);
  assert.equal(state.writes,1);assert.equal(state.row.status,'patching');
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
  assert.equal(await recordOwnedParisPrepareFailure(db,{...args,rawMessage:args.errorCode}),false);
  assert.deepEqual(state.row.verification,{newer:true});assert.equal(state.reads,0);
});

import {canDeferOwnedInference} from './paris-owned-transition.mjs';
import {describeParisPhaseFailure} from '../../devstudio/paris-phase-error.mjs';
import {readFileSync} from 'node:fs';
const saved={branch:'studio/8d87db1e-example',complete:false,writes:0,changedFiles:[],commits:[],
  headSha:'a'.repeat(40),baseSha:'a'.repeat(40),inferenceStrikes:1};
const response={status:503,provider:'elevate',checkpoint:saved,
  body:{error:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',reason:'upstream_request_unconfirmed',
    inference_strikes:1,branch:{name:saved.branch}}};
test('only one saved inference deferral retains the signed prepare claim',()=>{
  assert.equal(canDeferOwnedInference(response),true);
  for(const patch of [{provider:'other'},{status:502},{checkpoint:undefined},
    {body:{...response.body,reason:'unknown'}},{body:{...response.body,inference_strikes:2}},
    {body:{...response.body,branch:{name:'studio/other'}}},{body:{error:'PARIS_GITHUB_HTTP_503'}}])
    assert.equal(canDeferOwnedInference({...response,...patch}),false);
  for(const patch of [{writes:1},{changedFiles:['a']},{commits:['b']},{complete:true},
    {inferenceStrikes:2},{headSha:'b'.repeat(40)}])
    assert.equal(canDeferOwnedInference({...response,checkpoint:{...saved,...patch}}),false);
});
test('the first cooldown precedes settlement and a settled claim never tells the worker to retry',()=>{
  const src=readFileSync(new URL('./code-repair.ts',import.meta.url),'utf8');
  const prepare=src.slice(src.indexOf('export async function prepareParisRepair('),src.indexOf('type MergeWorkflowIdentity'));
  assert.match(prepare,/if\(!saved.data\)throw[^;]+;\s*claimed\.ledger_revision=saved\.data\.ledger_revision;\s*savedCheckpoint=checkpoint;/);
  assert.match(prepare,/if\(!fallbackRecovered && canDeferOwnedInference\([\s\S]*?checkpoint:savedCheckpoint[\s\S]*?throw deferredInference;/);
  assert.match(prepare,/if\(deferredInference && error===deferredInference\)throw error;[\s\S]*?await recordOwnedParisPrepareFailure/);
  assert.match(prepare,/prior\?\.inferenceStrikes===1[\s\S]*?await probeOwnedModel[\s\S]*?if\(!health\.verified\)\{[\s\S]*?if\(transient\)\{deferredInference=Error\('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'\);throw deferredInference;\}[\s\S]*?if\(!prepareProviderFallback\)throw Error\('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY'\)/);
  assert.equal(describeParisPhaseFailure(Error(response.body.error)).status,503);
  assert.equal(describeParisPhaseFailure(Error('PARIS_INFERENCE_CONTINUATION_CLOSED')).status,422);
});

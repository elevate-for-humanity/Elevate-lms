import assert from 'node:assert/strict';
import test from 'node:test';
import { RESERVED_PROOF_ID, activeOwnerProofGrant, consumeOwnerProofGrant, requestReservedProof, reservedProofOffer } from './reserved-proof.mjs';

const now=Date.UTC(2026,11,7,14);
const owner='proof-owner';
const checkpointSha='a'.repeat(40);
const ref={ref:'refs/heads/studio/a7e8d23d-proof',object:{type:'commit',sha:checkpointSha}};
const serving={sha:'b'.repeat(40),comparisonStatus:'ahead'};
const intent={repairId:RESERVED_PROOF_ID,attempt:3,revision:7};

function fixture(){
  const row={id:RESERVED_PROOF_ID,actor_id:owner,status:'blocked',source_job_id:null,release_sha:null,
    attempt_count:2,ledger_revision:7,updated_at:new Date(now-1000).toISOString(),
    fingerprint:'proof:business-admin-video-queue-claim-20261203',
    error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED',
    candidate:{kind:'planner-checkpoint',checkpoint:{branch:'studio/a7e8d23d-proof',baseSha:checkpointSha,headSha:checkpointSha,
      complete:false,writes:0,commits:[],changedFiles:[],strategyStop:{stops:3}}},
    attempt_history:[{retryReason:'zero-write-planner-v2'}],verification:{keep:'evidence'}};
  const mutations=[];
  const db={from(table){
    assert.equal(table,'paris_code_repairs');const filters=new Map();let patch;
    return {
      update(values){patch=values;return this},eq(key,value){filters.set(key,value);return this},
      select(){return this},async maybeSingle(){
        assert.deepEqual([...filters.keys()].sort(),['id','actor_id','status','attempt_count','ledger_revision'].sort());
        if([...filters].some(([key,v])=>row[key]!==v))return {data:null,error:null};
        Object.assign(row,patch);row.ledger_revision++;mutations.push(patch);
        return {data:{id:row.id,ledger_revision:row.ledger_revision},error:null};
      }
    };
  }};
  return {row,db,mutations};
}

test('a scheduled tick with no owner grant cannot use the last attempt',async()=>{
  const {row,db,mutations}=fixture();
  assert.equal(await consumeOwnerProofGrant(db,row,owner,serving,ref,true,now),false);
  assert.equal(mutations.length,0);
});

test('owner grant pins the proof, row revision, owner, attempt, build and real checkpoint',async()=>{
  const {row,db,mutations}=fixture();
  for(const changed of [{id:'other'},{actor_id:'other'},{status:'queued'},{attempt_count:1},{source_job_id:'linked'},
    {fingerprint:'other'},{ledger_revision:8},{candidate:{...row.candidate,checkpoint:{...row.candidate.checkpoint,headSha:null}}}]){
    assert.equal(await requestReservedProof(db,{...row,...changed},owner,intent,serving.sha,now),false);
  }
  for(const changed of [{repairId:'other'},{attempt:2},{revision:6}]){
    assert.equal(await requestReservedProof(db,row,owner,{...intent,...changed},serving.sha,now),false);
  }
  assert.equal(mutations.length,0);
  const old=structuredClone(row);
  assert.equal(await requestReservedProof(db,old,owner,intent,serving.sha,now),true);
  assert.equal(await requestReservedProof(db,old,owner,intent,serving.sha,now),false);
  assert.equal(row.status,'blocked');assert.equal(row.attempt_count,2);
  assert.equal(reservedProofOffer(row,owner,serving.sha,now).pending,true);
  assert.equal(activeOwnerProofGrant(row,'other',serving.sha,now),false);
  assert.equal(activeOwnerProofGrant(row,owner,'c'.repeat(40),now),false);
  assert.equal(activeOwnerProofGrant({...row,ledger_revision:9},owner,serving.sha,now),false);
  assert.equal(activeOwnerProofGrant(row,owner,serving.sha,now+30*60_000),false);
  assert.equal(activeOwnerProofGrant(row,owner,serving.sha,now-1),false);
  assert.equal(await requestReservedProof(db,row,owner,{...intent,revision:8},serving.sha,now),false);
});

test('signed worker preflights and one CAS must succeed, and the same consent cannot be replayed',async()=>{
  const {db,row,mutations}=fixture();
  assert.equal(await requestReservedProof(db,row,owner,intent,serving.sha,now),true);
  const snapshot=structuredClone(row);
  for(const args of [[{...serving,comparisonStatus:'behind'},ref,true],[serving,{...ref,ref:'refs/heads/other'},true],
    [serving,undefined,true],[serving,ref,false],[serving,{...ref,object:{type:"tag",sha:checkpointSha}},true]]){
    assert.equal(await consumeOwnerProofGrant(db,snapshot,owner,...args,now),false);
  }
  assert.equal(mutations.length,1);
  assert.deepEqual(await Promise.all([1,2].map(()=>consumeOwnerProofGrant(db,snapshot,owner,serving,ref,true,now+1))),[true,false]);
  assert.equal(row.status,'queued');assert.equal(row.attempt_count,2);assert.equal(row.verification.keep,'evidence');
  assert.equal(row.verification.ownerProofGrant.actorId,owner);assert.ok(row.verification.ownerProofGrant.consumedAt);
  assert.equal(row.attempt_history.at(-1).retryReason,'strategy-exhausted-targeting-v3');
  assert.equal(row.verification.targetingRecoveryPreflight.servingBuildSha,serving.sha);
  assert.equal(activeOwnerProofGrant(row,owner,serving.sha,now+2),false);
});

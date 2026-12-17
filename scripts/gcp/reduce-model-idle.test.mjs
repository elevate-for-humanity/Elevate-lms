import test from 'node:test';
import assert from 'node:assert/strict';
import {reduceModelIdle} from './reduce-model-idle.mjs';
function state(service='1',template='1') {return {metadata:{name:'elevate-owned-cpu-llm',annotations:{'run.googleapis.com/minScale':service}},spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':template}},spec:{containers:[{image:'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@sha256:'+'a'.repeat(64),resources:{limits:{cpu:'8',memory:'16Gi'}}}]}}},status:{url:'https://elevate-owned-cpu-llm-test.run.app',latestReadyRevisionName:'model-1',latestCreatedRevisionName:'model-1',traffic:[{revisionName:'model-1',percent:100}],conditions:[{type:'Ready',status:'True'}]}};}
function applyMinimums(current){return (service,template)=>{current.metadata.annotations['run.googleapis.com/minScale']=service;current.spec.template.metadata.annotations['autoscaling.knative.dev/minScale']=template;};}
test('warm service (service and template minScale 1) scales both levels to zero',async()=>{
 let current=state(),calls=0;const updates=[];
 const update=(service,template)=>{updates.push([service,template]);applyMinimums(current)(service,template);};
 const result=await reduceModelIdle({read:()=>structuredClone(current),update,accept:async()=>{calls++;return {passed:true};}});
 assert.equal(calls,2);assert.deepEqual(updates,[['0','0']]);
 assert.equal(result.minimumInstances,0);assert.equal(result.previousServiceMinimumInstances,1);assert.equal(result.previousTemplateMinimumInstances,1);
 assert.equal(result.removedReservedMemoryGiB,16);assert.equal(result.imageUnchanged,true);assert.equal(result.functionalAcceptance,true);
});
test('mixed minimums scale to zero and a new revision from the template update is accepted',async()=>{
 let current=state('1','0');
 const update=(service,template)=>{applyMinimums(current)(service,template);current.status.latestReadyRevisionName='model-2';current.status.latestCreatedRevisionName='model-2';current.status.traffic=[{revisionName:'model-2',percent:100}];};
 const result=await reduceModelIdle({read:()=>structuredClone(current),update,accept:async()=>({passed:true})});
 assert.equal(result.minimumInstances,0);assert.equal(current.status.latestReadyRevisionName,'model-2');
});
test('already zero at both levels is unchanged after acceptance',async()=>{
 const result=await reduceModelIdle({read:()=>state('0','0'),update:()=>assert.fail(),accept:async()=>({passed:true})});
 assert.equal(result.unchanged,true);assert.equal(result.minimumInstances,0);
});
test('unproven inference or unexpected topology never changes model capacity',async()=>{
 await assert.rejects(reduceModelIdle({read:()=>state(),update:()=>assert.fail(),accept:async()=>({passed:false})}),/FUNCTIONAL_ACCEPTANCE_REQUIRED/);
 const wrong=state();wrong.spec.template.spec.containers[0].image='unverified';
 await assert.rejects(reduceModelIdle({read:()=>wrong,update:()=>assert.fail(),accept:()=>assert.fail()}),/TOPOLOGY_UNVERIFIED/);
 const unexpected=state('2','1');
 await assert.rejects(reduceModelIdle({read:()=>unexpected,update:()=>assert.fail(),accept:()=>assert.fail()}),/TOPOLOGY_UNVERIFIED/);
});
test('cold post-change acceptance failure is recorded, not rolled back into warm billing',async()=>{
 let current=state(),calls=0;const updates=[];
 const update=(service,template)=>{updates.push([service,template]);applyMinimums(current)(service,template);};
 const result=await reduceModelIdle({read:()=>structuredClone(current),update,accept:async()=>({passed:++calls===1})});
 assert.deepEqual(updates,[['0','0']]);assert.equal(result.minimumInstances,0);
 assert.equal(result.postChangeAcceptance,false);assert.equal(result.functionalAcceptance,false);
});
test('readback failure restores the exact original minimums and verifies rollback',async()=>{
 let current=state('1','1');const updates=[];
 const update=(service,template)=>{updates.push([service,template]);if(updates.length===1){current.metadata.annotations['run.googleapis.com/minScale']='0';}else{applyMinimums(current)(service,template);}};
 await assert.rejects(reduceModelIdle({read:()=>structuredClone(current),update,accept:async()=>({passed:true})}),/CHANGE_ROLLED_BACK/);
 assert.deepEqual(updates,[['0','0'],['1','1']]);
});
test('concurrent spec change during update is not rolled back over',async()=>{
 let current=state();
 const update=(service,template)=>{applyMinimums(current)(service,template);current.spec.template.spec.containers[0].image='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@sha256:'+'b'.repeat(64);};
 await assert.rejects(reduceModelIdle({read:()=>structuredClone(current),update,accept:async()=>({passed:true})}),/CONCURRENT_CHANGE_REQUIRES_REVIEW/);
});

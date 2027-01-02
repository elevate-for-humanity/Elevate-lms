import test from 'node:test';
import assert from 'node:assert/strict';
import {runWarmSequence, runWarmArrivalProof, modelsProbe} from './exercise-warm-on-arrival.mjs';

// Contract tests for the warm-on-arrival proof driver: the sequence
// is the app warm-up's own two legs (readiness poll, then a real
// 1-token generation), the cold verdict is a timing verdict (a warm
// pool answering instantly is reported NOT cold, never rounded up),
// and verify mode claims nothing the external arrival did not do.

const TOKEN='x'.repeat(32);
const HOUSE='http://127.0.0.1:18080';
const CUSTOMER='http://127.0.0.1:18081';

function response({ok=true,status,json}={}) {
 return {
  ok,
  status:status??(ok?200:503),
  json:async()=>json??{},
  body:{cancel:async()=>undefined},
 };
}

/** A scripted worker: /v1/models answers 503 for the first
 * `coldProbes` probes, then lists the served model; generations
 * always succeed with content. Latencies are ~0 (fake time is real
 * time here — the poll interval is injected in milliseconds). */
function fakeWorker({coldProbes=0}={}) {
 let probes=0;
 return async (url)=>{
  const path=new URL(url).pathname;
  if(path==='/v1/models'){
   probes+=1;
   if(probes<=coldProbes)return response({ok:false,status:503});
   return response({json:{data:[{id:'elevate-admin-runtime'}]}});
  }
  if(path==='/v1/chat/completions'){
   return response({json:{choices:[{message:{content:'4'}}],usage:{completion_tokens:1}}});
  }
  throw new Error('unexpected path '+path);
 };
}

test('modelsProbe requires the served model to be listed, not just any 200', async () => {
 const wrongModel=async()=>response({json:{data:[{id:'other-model'}]}});
 const probe=await modelsProbe({base:CUSTOMER,token:TOKEN,request:wrongModel,timeoutMs:1000});
 assert.equal(probe.ready,false);
});

test('the warm sequence polls through a cold load, then generates once for real', async () => {
 const warm=await runWarmSequence({base:CUSTOMER,token:TOKEN,request:fakeWorker({coldProbes:3}),pollIntervalMs:1,probeTimeoutMs:1000});
 assert.equal(warm.ready,true);
 assert.equal(warm.probes,4);
 assert.equal(warm.warmGenerationOk,true);
});

test('self mode proves a cold start by timing — and refuses to call a warm pool cold', async () => {
 // Fake clock: each poll sleep advances it 40s, so two cold probes
 // put timeToReadyMs past the 30s cold threshold without real waiting.
 let t=0;
 const clock={now:()=>t,sleepMs:async(ms)=>{t+=ms;}};
 const cold=await runWarmArrivalProof({customerBase:CUSTOMER,houseBase:HOUSE,token:TOKEN,request:fakeWorker({coldProbes:2}),mode:'self',pollIntervalMs:40000,probeTimeoutMs:1000,...clock});
 assert.equal(cold.coldProven,true);
 assert.equal(cold.warmArrivalProven,true);

 const warm=await runWarmArrivalProof({customerBase:CUSTOMER,houseBase:HOUSE,token:TOKEN,request:fakeWorker({coldProbes:0}),mode:'self',pollIntervalMs:1,probeTimeoutMs:1000});
 assert.equal(warm.coldProven,false);
 assert.equal(warm.warmArrivalProven,false);
});

test('verify mode passes only on warm-class serving', async () => {
 const report=await runWarmArrivalProof({customerBase:CUSTOMER,houseBase:HOUSE,token:TOKEN,request:fakeWorker({coldProbes:0}),mode:'verify'});
 assert.equal(report.warm,null);
 assert.equal(report.warmArrivalProven,true);
});

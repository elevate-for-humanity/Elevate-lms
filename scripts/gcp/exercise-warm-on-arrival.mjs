import {pathToFileURL} from 'node:url';
import {exerciseCall, EXERCISE_BACKOFFS_MS} from './exercise-owned-cpu-pools.mjs';

// Warm-on-arrival live proof (owner ruling, Dec 29, 2026, 5:50 p.m.
// ET — "Warm-on-arrival only — $0 added"): the Invicta customer CPU
// pool keeps min 0, and a customer arrival starts its warm in the
// background (lib/invicta/customer-pool-warmup.ts). This exercise
// proves that trade end-to-end against the live pools, reached
// through `gcloud run services proxy` exactly as the contention
// exercise reaches them.
//
// mode=self — the machinery proof: starting from a COLD customer
// pool, run the arrival warm-up's own sequence (poll /v1/models
// until the served model is listed, then one real 1-token
// generation — the same two legs, in the same order, as the app
// module) and then show a customer-shaped call finding a warm seat.
// The cold is proven by the timing itself: a warm pool answers the
// first readiness probe in about a second, a cold one takes minutes
// (the pool deploy's readiness budget is 240s), so timeToReadyMs
// under the 30s threshold is reported as NOT cold and the verdict
// fails honestly rather than claiming a cold start that never
// happened.
//
// mode=verify — the product proof: an EXTERNAL arrival (a real
// studio page load, triggered by the parent while the workflow's
// monitoring leg watches the pool's instance count out-of-band)
// was supposed to warm the pool. This mode fires no warm-up of its
// own: it shows the customer-shaped calls serving in the warm class
// (a short call answered in seconds with zero slot retries) and the
// house pool untouched. A proxied request would start the pool
// itself, which is why the observation leg lives in the workflow's
// Cloud Monitoring reads, not here.
//
// House probes bracket the exercise: the house pool — the platform's
// own engine room — must answer instantly with zero slot retries
// before and after, exactly as the contention exercise requires.
const fail=code=>{throw Error('WARM_ON_ARRIVAL_'+code);};
const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));

export const WARM_MODEL='elevate-admin-runtime';
const SHORT_PROMPT='What is 2 plus 2? Answer with the number only.';
const LONG_PROMPT='Write a detailed, richly specific essay of at least nine hundred words about the history of lighthouses on the Great Lakes: their keepers, storms, shipwrecks, Fresnel lenses, automation, and preservation. Keep writing until the essay is complete; do not summarize or stop early.';
/** A warm pool's first readiness answer is ~1s; a cold load is
 * minutes. 30s separates the classes with room on both sides. */
export const COLD_READY_THRESHOLD_MS=30000;

function authorizeOrigin(base,token){
 let origin;try{origin=new URL(base);}catch{fail('ORIGIN_REQUIRED');}
 if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||origin.pathname!=='/'||origin.search||origin.hash)fail('ORIGIN_NOT_AUTHORIZED');
 if(typeof token!=='string'||token.length<24||/\s/.test(token))fail('AUTHENTICATION_REQUIRED');
 return origin;
}

export async function modelsProbe({base,token,request=fetch,timeoutMs=20000}={}) {
 const origin=authorizeOrigin(base,token);
 const started=Date.now();
 try{
  const response=await request(new URL('/v1/models',origin),{
   method:'GET',redirect:'error',
   headers:{Authorization:'Bearer '+token},
   signal:AbortSignal.timeout(timeoutMs),
  });
  if(!response.ok){await response.body?.cancel().catch(()=>undefined);return {ready:false,status:response.status,latencyMs:Date.now()-started};}
  const body=await response.json().catch(()=>null);
  const ready=Array.isArray(body?.data)&&body.data.some(model=>model?.id===WARM_MODEL);
  return {ready,status:response.status,latencyMs:Date.now()-started};
 }catch(error){
  return {ready:false,error:'REQUEST_FAILED',latencyMs:Date.now()-started};
 }
}

/** One generation whose success is the worker's HTTP 200 — a warm-up
 * generation's single token may be a partial word, so unlike
 * exerciseCall this does not demand non-empty content. The 429 slot
 * schedule is the provider's own, shared with the exercise. */
export async function generationCall({base,token,request=fetch,prompt,maxTokens,timeoutMs=290000}={}) {
 const origin=authorizeOrigin(base,token);
 const started=Date.now();
 let slotRetries=0;
 for(let attempt=0;;attempt+=1){
  let response;
  try{
   response=await request(new URL('/v1/chat/completions',origin),{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({model:WARM_MODEL,messages:[{role:'user',content:prompt}],temperature:0,max_tokens:maxTokens}),
    signal:AbortSignal.timeout(timeoutMs),
   });
  }catch(error){
   return {ok:false,error:'REQUEST_FAILED',slotRetries,latencyMs:Date.now()-started};
  }
  if(response.status===429&&attempt<EXERCISE_BACKOFFS_MS.length){
   slotRetries+=1;
   await response.body?.cancel().catch(()=>undefined);
   await sleep(EXERCISE_BACKOFFS_MS[attempt]);
   continue;
  }
  await response.body?.cancel().catch(()=>undefined);
  return {ok:response.ok,status:response.status,slotRetries,latencyMs:Date.now()-started};
 }
}

/** The arrival warm-up's own sequence, run from outside the app:
 * poll readiness until the served model is listed, then one real
 * 1-token generation. Mirrors lib/invicta/customer-pool-warmup.ts.
 * `now`/`sleepMs` are injectable so the contract tests can run the
 * cold-load timing on a fake clock. */
export async function runWarmSequence({base,token,request=fetch,pollIntervalMs=5000,probeTimeoutMs=20000,budgetMs=360000,now=Date.now,sleepMs=sleep}={}) {
 const started=now();
 let probes=0;
 let firstProbeMs=null;
 for(;;){
  const probe=await modelsProbe({base,token,request,timeoutMs:probeTimeoutMs});
  probes+=1;
  if(firstProbeMs===null)firstProbeMs=probe.latencyMs;
  if(probe.ready){
   const timeToReadyMs=now()-started;
   const generation=await generationCall({base,token,request,prompt:'ok',maxTokens:1});
   return {ready:true,probes,firstProbeMs,timeToReadyMs,warmGenerationOk:generation.ok,warmGenerationMs:generation.latencyMs,totalWarmMs:now()-started};
  }
  if(now()-started>=budgetMs)return {ready:false,probes,firstProbeMs,timeToReadyMs:now()-started};
  await sleepMs(pollIntervalMs);
 }
}

export async function runWarmArrivalProof({customerBase,houseBase,token,request=fetch,mode='self',pollIntervalMs,probeTimeoutMs,now,sleepMs}={}) {
 if(mode!=='self'&&mode!=='verify')fail('MODE_UNVERIFIED');
 const startedAt=new Date().toISOString();
 const houseBefore=await exerciseCall({base:houseBase,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:120000});
 let warm=null;
 if(mode==='self')warm=await runWarmSequence({base:customerBase,token,request,pollIntervalMs,probeTimeoutMs,now,sleepMs});
 const customerShort=await exerciseCall({base:customerBase,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:290000});
 const customerLong=await exerciseCall({base:customerBase,token,request,prompt:LONG_PROMPT,maxTokens:350,timeoutMs:290000});
 const houseAfter=await exerciseCall({base:houseBase,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:120000});
 const houseOk=probe=>probe.ok&&probe.slotRetries===0;
 let coldProven=null;
 let proven;
 if(mode==='self'){
  coldProven=Boolean(warm?.ready&&warm.timeToReadyMs>=COLD_READY_THRESHOLD_MS);
  proven=Boolean(coldProven&&warm.warmGenerationOk&&customerShort.ok&&customerLong.ok&&houseOk(houseBefore)&&houseOk(houseAfter));
 }else{
  // The pool was warmed by the external arrival, not by this script:
  // the calls must show the warm class — seconds, no slot contention —
  // where a cold first call would take minutes or die at its window.
  proven=Boolean(customerShort.ok&&customerShort.slotRetries===0&&customerShort.latencyMs<COLD_READY_THRESHOLD_MS&&customerLong.ok&&houseOk(houseBefore)&&houseOk(houseAfter));
 }
 return {
  mode,startedAt,finishedAt:new Date().toISOString(),coldProven,warm,
  customerShort,customerLong,
  houseProbes:{before:houseBefore,after:houseAfter},
  warmArrivalProven:proven,
 };
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 runWarmArrivalProof({
  customerBase:process.env.POOL_CUSTOMER_URL,
  houseBase:process.env.POOL_HOUSE_URL,
  token:process.env.LLM_WORKER_SECRET,
  mode:process.env.WARM_PROOF_MODE??'self',
 }).then(report=>{
  console.log(JSON.stringify(report,null,2));
  if(!report.warmArrivalProven)process.exitCode=1;
 }).catch(error=>{console.error(JSON.stringify({operation:'warm_on_arrival_proof',code:error.message?.startsWith('WARM_ON_ARRIVAL_')?error.message:error.code||'proof_failed'}));process.exitCode=1;});
}

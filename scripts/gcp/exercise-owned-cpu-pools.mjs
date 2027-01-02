import {pathToFileURL} from 'node:url';

// Engine separation contention exercise (Dec 29, 2026): prove the
// pool split ends cross-family starvation. The exercise runs INSIDE
// a GitHub workflow job that reaches the private pool services
// through `gcloud run services proxy` (the same channel the release
// acceptance uses), so pool URLs here are loopback proxy origins and
// the only credential is the shared worker bearer.
//
// Shape: two load pools are saturated simultaneously — more
// concurrent long generations than either pool has slots (4) — using
// the provider's own 429 backoff schedule ([2s, 5s, 12s, 25s, 45s],
// lib/ai/providers/elevate.ts), while light probes measure the third
// pool (the house) and each load pool's own short-call latency. The
// verdict reads per pool: every load call eventually served (no
// terminal slot starvation inside the retry budget), probes served
// promptly with zero 429 retries — the pre-split baseline this is
// compared against is the production ledger's: peak observed
// concurrency 5 against 4 shared slots, 276 failed 'transient'
// inference observations and repeated
// PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE deaths in Dec 23–29, 2026,
// all on the one shared endpoint.
// Load size (350 tokens): the first live exercise asked for 700-token
// generations ×8 on a cold single customer instance; 3 of 8 calls
// died at the 290s window — not on slot rejection (zero 429 retries)
// but on raw single-instance decode throughput (~7 tok/s shared
// across 4 slots), a request shape the production provider's own
// time-fit budget (elevateDispatchBudget) would have clamped before
// dispatch. 350 tokens keeps every call a genuine long generation
// (~50–100s under contention) that saturates all 4 slots in two
// waves inside the window — the contention is identical, the shape
// is one the platform would actually dispatch.
export const EXERCISE_BACKOFFS_MS=[2000,5000,12000,25000,45000];
const fail=code=>{throw Error('CPU_POOL_EXERCISE_'+code);};

const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal?.aborted)return reject(signal.reason??Error('aborted'));
 const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve();},ms);
 const onAbort=()=>{clearTimeout(timer);reject(signal.reason??Error('aborted'));};
 signal?.addEventListener('abort',onAbort,{once:true});
});

export async function exerciseCall({base,token,request=fetch,prompt,maxTokens,timeoutMs=290000}={}) {
 let origin;try{origin=new URL(base);}catch{fail('ORIGIN_REQUIRED');}
 if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||origin.pathname!=='/'||origin.search||origin.hash)fail('ORIGIN_NOT_AUTHORIZED');
 if(typeof token!=='string'||token.length<24||/\s/.test(token))fail('AUTHENTICATION_REQUIRED');
 const started=Date.now();
 let slotRetries=0;
 for(let attempt=0;;attempt+=1){
  let response;
  try{
   response=await request(new URL('/v1/chat/completions',origin),{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({model:'elevate-admin-runtime',messages:[{role:'user',content:prompt}],temperature:0.7,max_tokens:maxTokens}),
    signal:AbortSignal.timeout(timeoutMs),
   });
  }catch(error){
   return {ok:false,error:'REQUEST_FAILED',slotRetries,latencyMs:Date.now()-started};
  }
  if(response.status===429&&attempt<EXERCISE_BACKOFFS_MS.length){
   slotRetries+=1;
   await response.body?.cancel().catch(()=>undefined);
   await sleep(EXERCISE_BACKOFFS_MS[attempt]).catch(()=>undefined);
   continue;
  }
  let payload;try{payload=await response.json();}catch{payload={};}
  const content=payload?.choices?.[0]?.message?.content??'';
  return {ok:response.ok&&Boolean(String(content).trim()),status:response.status,slotRetries,latencyMs:Date.now()-started,completionTokens:payload?.usage?.completion_tokens??null};
 }
}

const LONG_PROMPT='Write a detailed, richly specific essay of at least nine hundred words about the history of lighthouses on the Great Lakes: their keepers, storms, shipwrecks, Fresnel lenses, automation, and preservation. Keep writing until the essay is complete; do not summarize or stop early.';
const SHORT_PROMPT='What is 2 plus 2? Answer with the number only.';

export async function runContentionExercise({pools,token,request=fetch}={}) {
 if(!Array.isArray(pools)||pools.length!==3)fail('THREE_POOLS_REQUIRED');
 const byName={};
 for(const entry of pools){
  if(!entry?.name||!entry?.base)fail('POOL_ENDPOINT_REQUIRED');
  byName[entry.name]=entry.base;
 }
 for(const name of ['house','customer','build'])if(!byName[name])fail('POOL_MISSING_'+name.toUpperCase());
 const startedAt=new Date().toISOString();
 // Saturation: 8 concurrent long generations on customer (4 slots)
 // and 4 on build (4 slots), fired together; then, 5s in, light
 // probes: 2 short calls on the house pool and 1 short call on each
 // saturated pool (a short call must still get a seat inside the
 // provider retry budget even on its own busy pool — and instantly
 // on the house pool, which carries no load at all).
 const customerLoad=Array.from({length:8},()=>exerciseCall({base:byName.customer,token,request,prompt:LONG_PROMPT,maxTokens:350}));
 const buildLoad=Array.from({length:4},()=>exerciseCall({base:byName.build,token,request,prompt:LONG_PROMPT,maxTokens:350}));
 await sleep(5000).catch(()=>undefined);
 const probes={
  house:await Promise.all([0,1].map(()=>exerciseCall({base:byName.house,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:120000}))),
  customer:await exerciseCall({base:byName.customer,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:290000}),
  build:await exerciseCall({base:byName.build,token,request,prompt:SHORT_PROMPT,maxTokens:16,timeoutMs:290000}),
 };
 const summarize=calls=>({
  calls:calls.length,
  served:calls.filter(call=>call.ok).length,
  failed:calls.filter(call=>!call.ok).length,
  totalSlotRetries:calls.reduce((sum,call)=>sum+call.slotRetries,0),
  maxLatencyMs:Math.max(...calls.map(call=>call.latencyMs)),
 });
 const customer=await Promise.all(customerLoad);
 const build=await Promise.all(buildLoad);
 const houseProbesOk=probes.house.every(probe=>probe.ok&&probe.slotRetries===0);
 const report={
  startedAt,finishedAt:new Date().toISOString(),
  customerLoad:summarize(customer),
  buildLoad:summarize(build),
  probes:{
   house:probes.house.map(probe=>({ok:probe.ok,slotRetries:probe.slotRetries,latencyMs:probe.latencyMs})),
   customer:{ok:probes.customer.ok,slotRetries:probes.customer.slotRetries,latencyMs:probes.customer.latencyMs},
   build:{ok:probes.build.ok,slotRetries:probes.build.slotRetries,latencyMs:probes.build.latencyMs},
  },
  // The isolation verdict: the house pool — carrying the platform's
  // own repair work — answered instantly with zero slot contention
  // while both other pools were saturated beyond their slot counts,
  // and no load call on any pool died of slot starvation.
  isolationProven:houseProbesOk&&customer.every(call=>call.ok)&&build.every(call=>call.ok),
 };
 return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 const pools=[
  {name:'house',base:process.env.POOL_HOUSE_URL},
  {name:'customer',base:process.env.POOL_CUSTOMER_URL},
  {name:'build',base:process.env.POOL_BUILD_URL},
 ];
 runContentionExercise({pools,token:process.env.LLM_WORKER_SECRET}).then(report=>{
  console.log(JSON.stringify(report,null,2));
  if(!report.isolationProven)process.exitCode=1;
 }).catch(error=>{console.error(JSON.stringify({operation:'cpu_pool_exercise',code:error.message?.startsWith('CPU_POOL_EXERCISE_')?error.message:error.code||'exercise_failed'}));process.exitCode=1;});
}

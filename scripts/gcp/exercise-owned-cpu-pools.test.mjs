import test from 'node:test';
import assert from 'node:assert/strict';
import {EXERCISE_BACKOFFS_MS,exerciseCall,runContentionExercise} from './exercise-owned-cpu-pools.mjs';

const token='x'.repeat(32);
const jsonResponse=(status,payload)=>({status,ok:status>=200&&status<300,json:async()=>payload,body:{cancel:async()=>{}}});

test('the exercise uses the provider\u2019s own slot-retry schedule',()=>{
 assert.deepEqual(EXERCISE_BACKOFFS_MS,[2000,5000,12000,25000,45000]);
});

test('exerciseCall refuses non-loopback origins and short tokens',async()=>{
 await assert.rejects(exerciseCall({base:'https://elevate-owned-cpu-llm-customer-x.run.app',token,prompt:'hi',maxTokens:16}),/ORIGIN_NOT_AUTHORIZED/);
 await assert.rejects(exerciseCall({base:'http://127.0.0.1:18081',token:'short',prompt:'hi',maxTokens:16}),/AUTHENTICATION_REQUIRED/);
});

test('exerciseCall rides out slot rejections inside the retry budget',async()=>{
 let attempts=0;
 const request=async()=>{
  attempts+=1;
  if(attempts<3)return jsonResponse(429,{});
  return jsonResponse(200,{choices:[{message:{content:'done'}}],usage:{completion_tokens:12}});
 };
 const result=await exerciseCall({base:'http://127.0.0.1:18081',token,request,prompt:'hi',maxTokens:16});
 assert.equal(result.ok,true);
 assert.equal(result.slotRetries,2);
 assert.equal(attempts,3);
});

test('the contention exercise proves isolation: house probes never contend while both load pools saturate',async()=>{
 const loadSeen=new Map();
 const request=async(url,init)=>{
  const body=JSON.parse(init.body);
  const origin=url.origin;
  if(body.max_tokens>=350){
   const seen=(loadSeen.get(origin)??0)+1;
   loadSeen.set(origin,seen);
   if(seen<=4)return jsonResponse(429,{});
   return jsonResponse(200,{choices:[{message:{content:'a long generation'}}],usage:{completion_tokens:350}});
  }
  return jsonResponse(200,{choices:[{message:{content:'4'}}],usage:{completion_tokens:1}});
 };
 const report=await runContentionExercise({
  pools:[
   {name:'house',base:'http://127.0.0.1:18080'},
   {name:'customer',base:'http://127.0.0.1:18081'},
   {name:'build',base:'http://127.0.0.1:18082'},
  ],
  token,request,
 });
 assert.equal(report.customerLoad.served,8);
 assert.equal(report.buildLoad.served,4);
 assert.ok(report.customerLoad.totalSlotRetries>0);
 assert.deepEqual(report.probes.house.map(probe=>probe.slotRetries),[0,0]);
 assert.equal(report.isolationProven,true);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeOwnedModel } from '../lib/ai/providers/owned-model-health.mjs';

const env = { ELEVATE_LLM_CPU_URL: 'https://fixture.run.app', ELEVATE_LLM_CPU_SECRET: 'fixture-private-token' };
const healthy = () => Response.json({data:[{id:'elevate-admin-runtime'}]});
const invoke = (request, options={}) => probeOwnedModel({env,request,timeoutMs:250,recoverTransient:true,...options});

test('PARIS recovers a transient model readiness failure on the same authenticated endpoint', async () => {
  let calls=0;
  const result=await invoke(async(url,options)=>{
    assert.equal(url,env.ELEVATE_LLM_CPU_URL+'/v1/models');
    assert.equal(options.headers.Authorization,'Bearer '+env.ELEVATE_LLM_CPU_SECRET);
    assert.equal(options.redirect,'manual');
    assert.equal(options.method,undefined); // fetch defaults to GET; never submit inference
    return ++calls===1?new Response(null,{status:503}):healthy();
  });
  assert.equal(result.verified,true);assert.equal(calls,2);
  assert.doesNotMatch(JSON.stringify(result),/fixture-private-token|fixture\.run\.app/);
});
test('PARIS recovers a transport failure before spending any inference tokens',async()=>{
  let calls=0;
  const result=await invoke(async()=>{if(++calls===1)throw new TypeError('fixture DNS failure');return healthy();});
  assert.equal(result.verified,true);assert.equal(calls,2);
});
test('persistent transient errors are bounded to two read-only probes',async()=>{
  let calls=0;
  const result=await invoke(async()=>{calls++;return new Response(null,{status:502});});
  assert.equal(result.verified,false);assert.equal(result.httpStatus,502);assert.equal(calls,2);
});
test('an already healthy model is not probed again',async()=>{
  let calls=0;const result=await invoke(async()=>{calls++;return healthy();});
  assert.equal(result.verified,true);assert.equal(calls,1);
});
test('authentication, authorization, redirect, wrong model and rate limit do not trigger immediate retry',async()=>{
  for(const response of [new Response(null,{status:401}),new Response(null,{status:403}),new Response(null,{status:302}),Response.json({data:[{id:'different-model'}]}),new Response(null,{status:429})]){
    let calls=0;const result=await invoke(async()=>{calls++;return response;});
    assert.equal(result.verified,false);assert.equal(calls,1);
  }
});
test('untrusted endpoints never receive credentials or a recovery request',async()=>{
  const result=await invoke(async()=>assert.fail('unexpected network request'),{env:{...env,ELEVATE_LLM_CPU_URL:'https://fixture.run.app.invalid'}});
  assert.equal(result.verified,false);assert.equal(result.status,'trusted_endpoint_required');
});
test('operator cancellation stops recovery after the first probe',async()=>{
  const controller=new AbortController();let calls=0;
  const result=await invoke(async()=>{calls++;controller.abort();return new Response(null,{status:503});},{signal:controller.signal});
  assert.equal(result.verified,false);assert.equal(calls,1);
});
test('cold-starting model retains the full original first-attempt deadline',async()=>{
  let calls=0;
  const result=await invoke(async(_url,{signal})=>{
    calls++;
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(healthy()),300);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});});
  },{timeoutMs:500});
  assert.equal(result.verified,true);assert.equal(calls,1);
});
test('ordinary dashboard probes retain their single-attempt behavior',async()=>{
  let calls=0;const result=await invoke(async()=>{calls++;return new Response(null,{status:503});},{recoverTransient:false});
  assert.equal(result.verified,false);assert.equal(calls,1);
});
test('recovery keeps the original model configuration even if environment changes during a probe',async()=>{
  const mutable={...env};let calls=0;
  const result=await invoke(async(url,options)=>{
    assert.equal(url,env.ELEVATE_LLM_CPU_URL+'/v1/models');
    assert.equal(options.headers.Authorization,'Bearer '+env.ELEVATE_LLM_CPU_SECRET);
    if(++calls===1){mutable.ELEVATE_LLM_CPU_URL='https://other.run.app';mutable.ELEVATE_LLM_CPU_SECRET='other-token';return new Response(null,{status:503});}
    return healthy();
  },{env:mutable});
  assert.equal(result.verified,true);assert.equal(calls,2);
});
test('a full first-attempt timeout does not start a second request',async()=>{
  let calls=0;const start=performance.now();
  const result=await invoke(async(_url,{signal})=>{
    calls++;
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(healthy()),1000);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});});
  },{timeoutMs:120});
  assert.equal(result.verified,false);assert.equal(calls,1);
  assert.ok(performance.now()-start<500,'must not extend the original deadline');
});
test('a quick failure leaves only the remaining deadline for retry',async()=>{
  let calls=0;const start=performance.now();
  const result=await invoke(async(_url,{signal})=>{
    const first=++calls===1;
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(first?new Response(null,{status:503}):healthy()),first?100:250);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});});
  },{timeoutMs:300});
  assert.equal(result.verified,false);assert.equal(calls,2);
  assert.equal(result.reason,'timeout');
  assert.ok(performance.now()-start<500,'retry must share the original deadline');
});
test('recovery retains Cloud Run invocation IAM and the distinct application credential',async()=>{
  const base='https://identity-fixture.run.app';
  const claims=Buffer.from(JSON.stringify({aud:base,iss:'https://accounts.google.com',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
  const identity='fixture.'+claims+'.signature';
  let metadataCalls=0,modelCalls=0;
  const result=await invoke(async(input,options)=>{
    const url=new URL(input);
    if(url.hostname==='metadata.google.internal'){
      metadataCalls++;
      assert.equal(url.searchParams.get('audience'),base);
      assert.equal(options.headers['Metadata-Flavor'],'Google');
      assert.equal(options.redirect,'error');
      return new Response(identity);
    }
    assert.equal(url.href,base+'/v1/models');
    assert.equal(options.headers.Authorization,'Bearer '+env.ELEVATE_LLM_CPU_SECRET);
    assert.equal(options.headers['X-Serverless-Authorization'],'Bearer '+identity);
    return ++modelCalls===1?new Response(null,{status:503}):healthy();
  },{env:{...env,ELEVATE_LLM_CPU_URL:base,ELEVATE_LLM_GOOGLE_IAM:'true'}});
  assert.equal(result.verified,true);assert.equal(metadataCalls,1);assert.equal(modelCalls,2);
  assert.doesNotMatch(JSON.stringify(result),/identity-fixture|fixture-private-token|signature/);
});

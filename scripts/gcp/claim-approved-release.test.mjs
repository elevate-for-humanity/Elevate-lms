import test from 'node:test';
import assert from 'node:assert/strict';
import {claimApprovedRelease} from './claim-approved-release.mjs';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
const repo='elevate-for-humanity/Elevate-lms';
const sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',
 GITHUB_WORKFLOW_REF:repo+'/.github/workflows/release-approved-google-web.yml@refs/heads/main',
 GITHUB_SHA:sha,REQUESTED_SHA:sha,GOOGLE_RELEASE_HOLD:'false',GITHUB_RUN_ID:'120',GITHUB_RUN_ATTEMPT:'1',GH_TOKEN:'scoped'};
function provider({lose=false,hide=false}={}){
 let live=null,refWrites=0,tagWrites=0,proof=null;
 const tags=new Map();
 const request=async(url,init)=>{
  const path=new URL(url).pathname;
  if(path.includes('/git/ref/tags/'))return live&&!hide?Response.json(live):new Response('{}',{status:404});
  if(path.includes('/git/tags/')&&init.method==='GET')return Response.json(tags.get(path.split('/').at(-1)));
  if(path.endsWith('/git/tags')&&init.method==='POST'){
   tagWrites++;const body=JSON.parse(init.body),hash=tagWrites.toString(16).padStart(40,'0');
   tags.set(hash,{sha:hash,tag:body.tag,message:body.message+'\n',object:{sha:body.object,type:body.type}});
   return Response.json({sha:hash},{status:201});
  }
  if(path.endsWith('/git/refs')&&init.method==='POST'){
   refWrites++;
   if(live)return new Response('{}',{status:422});
   const body=JSON.parse(init.body);live={ref:body.ref,object:{type:'tag',sha:body.sha}};
   if(lose)throw Error('lost response');
   return Response.json(live,{status:201});
  }
  if(path.includes('/actions/'))return proof?.request(url)??new Response(null,{status:404});
  assert.fail('unexpected GitHub action '+url);
 };
 return {deps:{request,verifyCI:async()=>{},verifyRules:async()=>{}},observe:()=>({live,refWrites,tagWrites}),
  publish(owner,attempt=1){
   proof=markerWitnessFixture({sha,tagObjectSha:live.object.sha,runId:owner.runId,
    creationAttempt:owner.creationAttempt,currentAttempt:attempt,runReadLimit:Infinity});
  },
 };
}
test('a concurrent or pre-claimed tag cannot gain authority before a genuine producer witness',async()=>{
 const p=provider();
 const results=await Promise.allSettled([claimApprovedRelease(env,p.deps),claimApprovedRelease({...env,GITHUB_RUN_ID:'121'},p.deps)]);
 const winners=results.filter(item=>item.status==='fulfilled');
 assert.equal(winners.length,1);
 const selected=winners[0].value;
 assert.equal(selected.createdThisCall,true);
 assert.equal(selected.witness.subject.includes(selected.tagObjectSha),true);
 const before=p.observe().refWrites;
 const resume={...env,GITHUB_RUN_ID:String(selected.runId),GITHUB_RUN_ATTEMPT:'2'};
 await assert.rejects(claimApprovedRelease(resume,p.deps),/WITNESS_PROVIDER_READ_FAILED/);
 p.publish(selected,2);
 assert.equal((await claimApprovedRelease(resume,p.deps)).owner,true);
 assert.equal((await claimApprovedRelease({...env,GITHUB_RUN_ID:selected.runId===120?'121':'120'},p.deps)).owner,false);
 assert.equal(p.observe().refWrites,before);
});
test('a release pinned behind the tip claims under its pinned identity',async()=>{
 const tip='b'.repeat(40);
 const p=provider();
 const claimed=await claimApprovedRelease({...env,GITHUB_SHA:tip,RELEASE_PINNED_SHA:sha},p.deps);
 assert.equal(claimed.createdThisCall,true);
 await assert.rejects(claimApprovedRelease({...env,GITHUB_SHA:tip,RELEASE_PINNED_SHA:tip},provider().deps),/RELEASE_CLAIM_IDENTITY_REQUIRED/);
 await assert.rejects(claimApprovedRelease({...env,GITHUB_SHA:tip},provider().deps),/RELEASE_CLAIM_IDENTITY_REQUIRED/);
});
test('lost provider response cannot authorize or generate a witness after interruption',async()=>{
 const p=provider({lose:true});
 await assert.rejects(claimApprovedRelease(env,p.deps),/WITNESS_PROVIDER_READ_FAILED/);
 await assert.rejects(claimApprovedRelease(env,p.deps),/WITNESS_PROVIDER_READ_FAILED/);
 assert.equal(p.observe().refWrites,1);
 const invisible=provider({lose:true,hide:true});
 await assert.rejects(claimApprovedRelease(env,invisible.deps),/UNCERTAIN/);
 assert.equal(invisible.observe().refWrites,1);
});
test('stale source, not-approved CI, held or wrong workflow cannot reserve the SHA',async()=>{
 const p=provider();
 for(const patch of [{REQUESTED_SHA:'b'.repeat(40)},{GITHUB_WORKFLOW_REF:'fork@main'},{GOOGLE_RELEASE_HOLD:'true'}]){
  await assert.rejects(claimApprovedRelease({...env,...patch},p.deps),/IDENTITY/);
 }
 await assert.rejects(claimApprovedRelease(env,{...p.deps,verifyCI:async()=>{throw Error('CI failed');}}),/CI failed/);
 assert.equal(p.observe().refWrites,0);
 assert.equal(p.observe().tagWrites,0);
});

test('marker protection is required before the controller can reserve a release',async()=>{
 const p=provider();
 await assert.rejects(claimApprovedRelease(env,{...p.deps,verifyRules:async()=>{throw Error('marker rule verified false');}}),/marker rule verified false/);
 assert.equal(p.observe().tagWrites,0);
 assert.equal(p.observe().refWrites,0);
});

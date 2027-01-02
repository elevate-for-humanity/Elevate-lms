import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
import {verifyStoreReleaseProvenance} from './verify-store-release-provenance.mjs';
const sha='a'.repeat(40),mainSha='b'.repeat(40);
function fixture({status='ahead',deployed=true,runSha=sha,jobName='deploy'}={}){const calls=[];return {calls,sha,mainSha,token:'fixture-private-token',async request(url,options){calls.push(url);assert.equal(options.redirect,'error');if(url.includes('/git/ref/tags/'))return new Response(null,{status:404});return Response.json(url.includes('/compare/')?{status}:url.includes('/jobs?')?{jobs:[{name:jobName,status:'completed',conclusion:deployed?'success':'skipped'}]}:{workflow_runs:[{id:123,head_sha:runSha,head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/deploy-google-store-runtime.yml',status:'completed',conclusion:'success'}]});}};}
test('accepts the exact successful Store deployment through later operational-only main commits',async()=>{const f=fixture(),r=await verifyStoreReleaseProvenance(f);assert.equal(r.acceptedDeploymentRun,123);assert.equal(r.source,sha);assert.ok(!JSON.stringify(r).includes('private'));});
for(const [name,options]of [['unrelated source',{status:'diverged'}],['undeployed source',{deployed:false}],['another source',{runSha:'c'.repeat(40)}]])test('refuses '+name+' without creating any infrastructure',async()=>{await assert.rejects(verifyStoreReleaseProvenance(fixture(options)));});
test('invalid source values cannot enter API paths',async()=>{const f=fixture();await assert.rejects(verifyStoreReleaseProvenance({...f,sha:'../main'}));assert.equal(f.calls.length,0);});
test('recognizes the deployment job actually declared by the Store workflow',async()=>{const workflow=readFileSync(new URL('../../.github/workflows/deploy-google-store-runtime.yml',import.meta.url),'utf8');const jobName=workflow.match(/\n  deploy:\n    name: ([^\n]+)/)?.[1];assert.ok(jobName);const result=await verifyStoreReleaseProvenance(fixture({jobName}));assert.equal(result.acceptedDeploymentRun,123);await assert.rejects(verifyStoreReleaseProvenance(fixture({jobName,deployed:false})));});
for(const jobName of ['Build and upload Store image','acceptance','Deploy and verify Admin on Google'])test('does not mistake '+jobName+' for a successful Store deployment',async()=>{await assert.rejects(verifyStoreReleaseProvenance(fixture({jobName})));});
const exactRun={id:123,head_sha:sha,head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/deploy-google-store-runtime.yml',status:'completed',conclusion:'success'};
function handoff({run=exactRun,job='success',pendingReads=0}={}) {
 const calls=[];let reads=0,waits=0;
 return {sha,mainSha,runId:'123',token:'fixture-private-token',calls,get waits(){return waits;},delay:async()=>{waits++;},request:async(url)=>{
  calls.push(url);
  if(url.includes('/git/ref/tags/'))return new Response(null,{status:404});
  if(url.includes('/compare/'))return Response.json({status:'ahead'});
  if(url.endsWith('/runs/123'))return Response.json(reads++<pendingReads?{...run,status:'in_progress',conclusion:null}:run);
  if(url.endsWith('/runs/123/jobs?per_page=100'))return Response.json({jobs:[{name:'Deploy and verify Store on Google',status:'completed',conclusion:job}]});
  throw Error('Unexpected API path');
 }};
}
test('exact payment handoff waits for its dispatching release to complete before accepting its successful deployment',async()=>{
 const f=handoff({pendingReads:2}),result=await verifyStoreReleaseProvenance(f);
 assert.equal(f.waits,2);assert.equal(result.acceptedDeploymentRun,123);
 assert.equal(f.calls.some(url=>url.includes('actions/runs?head_sha=')),false);
});
test('exact handoff rejects wrong source, workflow, branch, event, run ID and unsuccessful source',async()=>{
 for(const run of [{...exactRun,id:124},{...exactRun,head_sha:mainSha},{...exactRun,head_branch:'other'},{...exactRun,event:'push'},{...exactRun,path:'.github/workflows/deploy-admin.yml'},{...exactRun,conclusion:'failure'}]) {
  const f=handoff({run});await assert.rejects(verifyStoreReleaseProvenance(f),/STORE_RELEASE_/);
  assert.equal(f.calls.some(url=>url.includes('/jobs?')),false);
 }
 await assert.rejects(verifyStoreReleaseProvenance(handoff({job:'skipped'})),/STORE_RELEASE_/);
});
test('unfinished source exhausts a bounded wait without accepting a deployment',async()=>{
 const f=handoff({pendingReads:100});
 await assert.rejects(verifyStoreReleaseProvenance(f),/STORE_RELEASE_DEPLOYMENT_COMPLETION_TIMEOUT/);
 assert.equal(f.calls.filter(url=>url.endsWith('/runs/123')).length,36);
 assert.equal(f.waits,35);
 assert.equal(f.calls.some(url=>url.includes('/jobs?')),false);
});
test('invalid exact deployment run cannot enter API paths',async()=>{
 for(const runId of ['../123','0','123/other',0,null,false,[]]){const f=handoff();await assert.rejects(verifyStoreReleaseProvenance({...f,runId}),/STORE_RELEASE_SOURCE_REQUIRED/);assert.equal(f.calls.length,0);}
});
test('payment workflow passes the optional exact source run to its unchanged provenance gate',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/migrate-store-paypal-config.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes('      deployment_run_id:'));
 assert.ok(workflow.includes('STORE_PAYPAL_DEPLOYMENT_RUN_ID: ${{ inputs.deployment_run_id }}'));
 assert.ok(workflow.includes("if: inputs.routing != 'none' && inputs.routing != ''"));
});

const nativeStoreSource={...exactRun,path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},run_attempt:1,status:'in_progress',conclusion:null};
const nativeStoreJob={id:867,run_id:123,run_attempt:1,name:'store / Deploy and verify Store on Google',status:'completed',conclusion:'success'};
function nativeStoreFixture({run=nativeStoreSource,job=nativeStoreJob,runId='123',probeStatus=null}={}){
 const calls=[],witness=markerWitnessFixture({sha,tagObjectSha:mainSha});
 return {calls,sha,mainSha,runId,token:'fixture-token',delay:async()=>{},request:async(url)=>{
  calls.push(url);
  if(url.includes('/compare/'))return Response.json({status:probeStatus&&url.endsWith('...'+run.head_sha)?probeStatus:'ahead'});
  const evidence=witness.request(url);if(evidence)return evidence;
  if(url.endsWith('/runs/123'))return Response.json(run);
  if(url.includes('/runs/123/jobs?filter=all&per_page=100'))return Response.json({total_count:1,jobs:[job]});
  throw Error('Unexpected source API');
 }};
}
test('Store proves ancestral exact native deployment before its claimed parent finishes',async()=>{
 const f=nativeStoreFixture(),result=await verifyStoreReleaseProvenance(f);
 assert.deepEqual(result,{source:sha,acceptedDeploymentRun:123,mainAncestorVerified:true,deploymentJobId:867,deploymentJobAttempt:1});
 assert.equal(f.calls.some(url=>url.includes('head_sha=')),false);
});
test('Store accepts the claimed deployment when the pin is an ancestor of the controller run head',async()=>{
 // The production shape (run 53232829277, pin 0cc3d6b1): the controller
 // run is dispatched at the main tip of its moment; the claim pins an
 // older green build that the run head descends from. The provenance
 // gate must prove ancestry via compare and accept — before the fix it
 // demanded head == pin and rejected every such release.
 const headSha='c'.repeat(40);
 const f=nativeStoreFixture({run:{...nativeStoreSource,head_sha:headSha}});
 const result=await verifyStoreReleaseProvenance(f);
 assert.equal(result.acceptedDeploymentRun,123);
 assert.ok(f.calls.some(url=>url.includes('/compare/'+sha+'...'+headSha)));
});
test('Store still refuses the claimed deployment when the pin is not an ancestor of the run head',async()=>{
 const headSha='c'.repeat(40);
 const f=nativeStoreFixture({run:{...nativeStoreSource,head_sha:headSha},probeStatus:'diverged'});
 await assert.rejects(verifyStoreReleaseProvenance(f),/STORE_RELEASE_DEPLOYMENT_SOURCE_MISMATCH/);
});
test('Store given no run ID still follows the exact claim, never searches for the newest',async()=>{
 const f=nativeStoreFixture();
 const result=await verifyStoreReleaseProvenance({...f,runId:undefined});
 assert.equal(result.acceptedDeploymentRun,123);
 assert.equal(f.calls.some(url=>url.includes('head_sha=')),false);
});
test('native Store refuses source run mismatch and an unrelated or failed component',async()=>{
 for(const f of [
  nativeStoreFixture({runId:'124'}),
  nativeStoreFixture({run:{...nativeStoreSource,id:124}}),
  nativeStoreFixture({run:exactRun}),
  nativeStoreFixture({run:{...nativeStoreSource,status:'completed'},job:{...nativeStoreJob,name:'admin / Deploy and verify Admin on Google'}}),
  nativeStoreFixture({job:{...nativeStoreJob,conclusion:'failure'}}),
 ])await assert.rejects(verifyStoreReleaseProvenance(f),/STORE_RELEASE_(DEPLOYMENT_SOURCE_MISMATCH|ACCEPTED_DEPLOYMENT_REQUIRED)/);
});
test('legacy Store lookup refuses multiple successful deployments at the same SHA',async()=>{
 const f=fixture();
 await assert.rejects(verifyStoreReleaseProvenance({...f,request:async(url,options)=>{
  if(url.includes('/actions/runs?'))return Response.json({workflow_runs:[exactRun,{...exactRun,id:124}]});
  return f.request(url,options);
 }}),/STORE_RELEASE_DEPLOYMENT_SOURCE_AMBIGUOUS/);
});

test('Store follows the original live rollout through a multi-page same-parent rerun',async()=>{
 const f=nativeStoreFixture({run:{...nativeStoreSource,run_attempt:2}});
 const request=async(url,options)=>{
  if(url.includes('/runs/123/jobs?')){
   const page=new URL(url).searchParams.get('page');
   const old=[{...nativeStoreJob,id:400,run_attempt:1,conclusion:'failure'},...Array.from({length:99},(_,i)=>({id:500+i,name:'other '+i}))];
   return Response.json({total_count:101,jobs:page==='1'?old:[{...nativeStoreJob,run_attempt:2}]});
  }
  return f.request(url,options);
 };
 const proof=await verifyStoreReleaseProvenance({...f,request});
 assert.equal(proof.deploymentJobAttempt,2);
 assert.equal(proof.acceptedDeploymentRun,123);
});

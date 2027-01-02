import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
import { requireReviewedSchemaRelease,waitForReviewedSchemaRelease } from './require-reviewed-schema-release.mjs';
const sha='a'.repeat(40),token='test-token';
const run={id:123,run_attempt:2,head_sha:sha,event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},status:'in_progress'};
const schema={id:456,name:'schema / supabase-migrations',status:'completed',conclusion:'success'};
function fixture({runs=[run],jobs=[schema],head=sha,denied=false,oldSource=false,sourceMismatch=false,source403=false,
 claimOwner=null,claimedRun=run,markerSource=false}={}){
 const calls=[];
 const witness=claimOwner===null?null:markerWitnessFixture({sha,tagObjectSha:'c'.repeat(40),runId:claimOwner,currentAttempt:2});
 const request=async(url,options)=>{
  calls.push(url);assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer test-token');
  if(denied)return new Response('{}',{status:403});
  const evidence=witness?.request(url);if(evidence)return evidence;
  if(url.includes('/commits/'))return Response.json({sha});
  if(url.includes('/contents/')){
   if(source403)return new Response('{}',{status:403});
   if(oldSource)return new Response('{}',{status:404});
   if(url.includes('claim-approved-release.mjs'))return markerSource?Response.json({type:'file'}):new Response('{}',{status:404});
   if(url.includes('published-website-snapshot.ts'))return Response.json({type:'file'});
   return Response.json({type:'file',encoding:'base64',content:(sourceMismatch?Buffer.from('unreviewed'):readFileSync(new URL('../../supabase/migrations/20261129131432_isolate_website_published_snapshots.sql',import.meta.url))).toString('base64')});
  }
  if(url.includes('/git/ref/tags/efh-approved-release-claim-'))return claimOwner===null?new Response('{}',{status:404}):
   Response.json({ref:'refs/tags/efh-approved-release-claim-'+sha,object:{type:'tag',sha:'c'.repeat(40)}});
  if(url.endsWith('git/ref/heads/main'))return Response.json({object:{sha:head}});
  if(url.endsWith('/runs/'+claimOwner))return claimedRun?Response.json(claimedRun):new Response('{}',{status:404});
  if(url.includes('/runs?'))return Response.json({workflow_runs:runs});
  if(url.includes('/runs/123/jobs?filter=all&per_page=100'))return Response.json({jobs,total_count:jobs.length});
  throw Error('Unexpected path');
 };return {calls,request};
}
test('successful schema job permits service activation while its controller is still running',async()=>{
 const s=fixture();assert.deepEqual(await requireReviewedSchemaRelease({sha,token,request:s.request}),{verified:true,commit:sha,controllerRunId:123,schemaJobId:456});
 assert.ok(s.calls.some(url=>url.includes('/runs/123/jobs?filter=all')));
});
test('missing, pending, skipped and failed schema jobs cannot permit activation',async()=>{
 for(const jobs of [[],[{...schema,status:'in_progress',conclusion:null}]])await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs}).request}),/RECEIPT_PENDING/);
});
test('PR, fork, wrong SHA/path and older runs cannot substitute the current exact-source receipt',async()=>{
 for(const patch of [{event:'pull_request'},{head_repository:{full_name:'attacker/fork'}},{head_sha:'b'.repeat(40)},{path:'.github/workflows/other.yml'}])await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({runs:[{...run,...patch}]}).request}),/RECEIPT_PENDING/);
});
test('identity denial fails without seeking another authority',async()=>{
 await assert.rejects(requireReviewedSchemaRelease({sha,token:''}),/IDENTITY_REQUIRED/);
 const s=fixture({denied:true});await assert.rejects(requireReviewedSchemaRelease({sha,token,request:s.request}),/HTTP_403/);assert.equal(s.calls.length,1);
});
test('a newer main commit landing mid-release does not invalidate the pinned release',async()=>{
 // The release is pinned to its admitted SHA; main advancing during
 // the run supersedes the NEXT release, never this one (owner order,
 // Dec 25, 2026 — the main-changed recheck starved the Admin leg).
 const s=fixture({head:'b'.repeat(40)});
 assert.deepEqual(await requireReviewedSchemaRelease({sha,token,request:s.request}),{verified:true,commit:sha,controllerRunId:123,schemaJobId:456});
 assert.ok(!s.calls.some(url=>url.endsWith('git/ref/heads/main')));
});
test('normal activation CLI checks the schema receipt before executing any traffic activation',()=>{
 const source=readFileSync(new URL('./activate-tested-public-revision.mjs',import.meta.url),'utf8');
 const main=source.slice(source.indexOf("if (process.argv[1] && import.meta.url"));
 assert.ok(main.indexOf('await waitForReviewedSchemaRelease(')<main.indexOf('await activateTestedRevision('));
 for(const file of ['deploy-admin.yml','deploy-google-marketing-trigger.yml','deploy-google-store-runtime.yml','deploy-google-repaired.yml','activate-admin-candidate.yml','activate-tested-google-marketing.yml']){
  const workflow=readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
  const step=workflow.split(/(?=^      - name:)/m).find(block=>block.includes('node scripts/gcp/activate-tested-public-revision.mjs'));
  assert.ok(step,file+' activation step must exist');
  assert.ok(step.includes('GH_TOKEN: ${{ github.token }}'),file+' activation uses only its scoped workflow token');
 }
});

test('verified old-source rollback remains available without a new-schema receipt',async()=>{
 const s=fixture({oldSource:true,head:'b'.repeat(40)});
 assert.deepEqual(await requireReviewedSchemaRelease({sha,token,request:s.request}),{verified:true,commit:sha,schemaRequired:false,reason:'source_precedes_published_snapshots'});
 assert.equal(s.calls.some(url=>url.includes('/runs?')),false);
});
test('unknown source, changed canonical migration, failed schema jobs and authorization errors cannot masquerade as old source',async()=>{
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({sourceMismatch:true}).request}),/SOURCE_VERSION_MISMATCH/);
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({source403:true}).request}),/HTTP_403/);
 for(const conclusion of ['skipped','failure','cancelled'])await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[{...schema,conclusion}]}).request}),/REQUIRED_JOB_FAILED/);
});
test('independent service releases wait for pending schema rather than racing the controller dispatch dedupe',async()=>{
 const pending=fixture({jobs:[{...schema,status:'in_progress',conclusion:null}]}),ready=fixture();let pauses=0;
 const result=await waitForReviewedSchemaRelease({sha,token,request:(url,options)=>(pauses?ready:pending).request(url,options)},{attempts:2,pause:async()=>{pauses++;},intervalMs:1});
 assert.equal(result.verified,true);assert.equal(pauses,1);
 await assert.rejects(waitForReviewedSchemaRelease({sha,token,request:pending.request},{attempts:1}),/RECEIPT_TIMEOUT/);
});


test('release-only rerun retains the successful schema prerequisite in the same exact run',async()=>{
 const s=fixture({jobs:[{...schema,run_id:123,run_attempt:1},{id:700,name:'release',status:'in_progress',run_id:123,run_attempt:2}]});
 const result=await requireReviewedSchemaRelease({sha,token,request:s.request});
 assert.equal(result.schemaJobId,456);
});
test('a newer schema execution supersedes old success, independent of response ordering',async()=>{
 for(const status of ['queued','in_progress']){
  await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[{...schema,id:999,run_attempt:2,status,conclusion:null},schema]}).request}),/RECEIPT_PENDING/);
 }
 for(const conclusion of ['failure','cancelled','skipped']){
  await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[{...schema,id:999,run_attempt:2,conclusion},schema]}).request}),/REQUIRED_JOB_FAILED/);
 }
});
test('schema executions cannot be borrowed from another controller run or malformed identity',async()=>{
 for(const patch of [{run_id:124},{id:0},{id:undefined}])
  await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[{...schema,...patch}]}).request}),/JOB_(?:IDENTITY_REQUIRED|INVENTORY_INCOMPLETE)/);
});

test('latest attempt takes precedence over job response order and old job IDs',async()=>{
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[{...schema,id:900,run_attempt:1},{...schema,id:800,run_attempt:2,conclusion:'failure'}]}).request}),/REQUIRED_JOB_FAILED/);
});
test('two schema jobs in the same attempt cannot validate ambiguous evidence',async()=>{
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({jobs:[
  {...schema,id:900,run_attempt:2}, {...schema,id:800,run_attempt:2,conclusion:'failure'},
 ]}).request}),/JOB_IDENTITY_AMBIGUOUS/);
});

test('truncated all-attempt job evidence cannot be accepted',async()=>{
 const s=fixture();
 const request=async(url,options)=>url.includes('/runs/123/jobs?')?Response.json({jobs:[schema],total_count:2}):s.request(url,options);
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request}),/JOB_INVENTORY_INCOMPLETE/);
});

test('the admitted controller owns schema evidence even if a newer duplicate is visible',async()=>{
 const newer={...run,id:999,status:'completed',conclusion:'failure'};
 const f=fixture({runs:[newer],claimOwner:123});
 assert.equal((await requireReviewedSchemaRelease({sha,token,request:f.request})).controllerRunId,123);
 assert.equal(f.calls.some(url=>url.includes('/runs?')),false);
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({runs:[newer],claimOwner:123}).request,expectedControllerId:999}),/NOT_OWNER/);
});

test('claim-enabled source cannot borrow a historical or same-SHA duplicate schema receipt',async()=>{
 for(const options of [{markerSource:true},{claimOwner:123,claimedRun:null}]){
  const f=fixture(options);
  await assert.rejects(requireReviewedSchemaRelease({sha,token,request:f.request}),/RECEIPT_PENDING/);
  assert.equal(f.calls.some(url=>url.includes('/runs/123/jobs?')||url.includes('/runs?')),false);
 }
 const f=fixture();
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:f.request,expectedControllerId:123}),/RECEIPT_PENDING/);
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({claimOwner:123,
  claimedRun:{...run,id:124}}).request}),/CONTROLLER_IDENTITY_MISMATCH/);
 await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({runs:[run,{...run,id:124}]}).request}),
  /CONTROLLER_AMBIGUOUS/);
});

test('claim owner dispatched at the tip while pinning an admitted build behind it is the exact controller',async()=>{
 // The Director dispatches the controller at the main tip and pins the
 // admitted build by input (Dec 27 admission rule); the claim tag — its
 // object IS the pinned commit, its message the owning run — binds the
 // run to the pin. A head_sha equal to the dispatch tip is the designed
 // shape, not an identity mismatch.
 const tipRun={...run,head_sha:'b'.repeat(40)};
 const f=fixture({claimOwner:123,claimedRun:tipRun});
 assert.equal((await requireReviewedSchemaRelease({sha,token,request:f.request})).controllerRunId,123);
 for(const patch of [{event:'pull_request'},{head_branch:'feature'},{path:'.github/workflows/other.yml'},{head_repository:{full_name:'attacker/fork'}}])
  await assert.rejects(requireReviewedSchemaRelease({sha,token,request:fixture({claimOwner:123,claimedRun:{...tipRun,...patch}}).request}),/CONTROLLER_IDENTITY_MISMATCH/);
});

test('a rerun with more than 100 jobs reads the original parent’s newer schema attempt on page two',async()=>{
 const f=fixture();
 const old=[{...schema,id:400,run_attempt:1},...Array.from({length:99},(_,i)=>({id:500+i,name:'unrelated '+i}))];
 const request=async(url,init)=>{
  if(url.includes('/runs/123/jobs?')){
   const page=new URL(url).searchParams.get('page');
   return Response.json({total_count:101,jobs:page==='1'?old:[{...schema,id:999,run_attempt:2}]});
  }
  return f.request(url,init);
 };
 assert.equal((await requireReviewedSchemaRelease({sha,token,request})).schemaJobId,999);
});

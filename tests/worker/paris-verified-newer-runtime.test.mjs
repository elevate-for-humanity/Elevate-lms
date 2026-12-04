import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {repairDeploymentState,IN_FLIGHT_REPAIR_TIMEOUT_MINUTES,canonicalCourseControllerRun,inspectControlledCourseJobs,REPAIR_REPOSITORY} from '../../lib/ai/runtime/code-repair-policy.mjs';
import {inspectNativeWebJobs,readOriginalJobInventory,latestOriginalNamedJobs,nativeAcceptanceJobs,nativeProductionProofJobs} from '../../scripts/gcp/verified-service-release.mjs';
import {scopeReleaseIncidents} from '../../lib/ai/runtime/deployment-repair-events.mjs';
const code=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
// Execute the production decision with authenticated-GitHub responses supplied
// by this fixture. Refactoring local variable names cannot change this contract.
const start=code.indexOf('async function resolveParisReleaseOwner(');
const end=code.indexOf('async function runParisCodeRepairTick(',start);
assert.ok(start>=0 && end>start);
const buildReconcile=new Function('repairDeploymentState','IN_FLIGHT_REPAIR_TIMEOUT_MINUTES',
 'canonicalCourseControllerRun','inspectControlledCourseJobs','inspectNativeWebJobs',
 'readOriginalJobInventory','latestOriginalNamedJobs','currentWorkflowGitHubToken','readApprovedReleaseClaim',
 stripTypeScriptTypes(code.slice(start,end))+';return reconcileParisNewerMain;')(
 repairDeploymentState,IN_FLIGHT_REPAIR_TIMEOUT_MINUTES,canonicalCourseControllerRun,inspectControlledCourseJobs,
 inspectNativeWebJobs,readOriginalJobInventory,latestOriginalNamedJobs,()=> authority,
 ({sha})=>{
  if(claimError)throw claimError;
  return activeClaim?.sha===sha?activeClaim:null;
 });
let activeClaim=null;
let authority='fixture-only';
let claimError=null;
const currentSha='b'.repeat(40),originalSha='a'.repeat(40);
const deployment={workflow:'deploy-admin.yml',origin:'https://admin.fixture.invalid'};
const success=[
 {id:1,name:'CI'}, {id:2,name:'Integrity Gate'},
 {id:3,name:'Deploy Admin',path:'.github/workflows/deploy-admin.yml',event:'workflow_dispatch',head_branch:'main'},
].map(run=>({...run,head_sha:currentSha,status:'completed',conclusion:'success',created_at:'2026-12-02T00:00:00Z'}));
async function decide(runs,ancestry='ahead',inventory,{direct,error,reads=[],markerSource=false,sourceError}={}) {
 return buildReconcile({repair:{release_sha:originalSha},deployments:[deployment],
  currentMain:{object:{sha:currentSha}},gh:async path=>{
   reads.push(path);
   if(path.startsWith('/compare/'))return {status:ancestry};
   if(path===`/actions/runs?head_sha=${currentSha}&per_page=100`)return {workflow_runs:runs};
   if(path==='/contents/scripts/gcp/claim-approved-release.mjs?ref='+currentSha){
    if(sourceError)throw sourceError;
    if(markerSource)return {type:'file'};
    throw Error('PARIS_GITHUB_HTTP_404');
   }
   if(path==='/actions/runs/10'&&error)throw error;
   if(path==='/actions/runs/10'&&direct)return direct;
   if(inventory&&path==='/actions/runs/10/jobs?filter=all&per_page=100&page=1')return inventory;
   throw Error('Unexpected GitHub read: '+path);
  }});
}
test('newer main requires exact-SHA successful independent checks and deployment evidence',async()=>{
 assert.equal((await decide(success)).state,'validated-newer-target');
 for(const missing of [1,2,3]) {
  assert.notEqual((await decide(success.filter(run=>run.id!==missing))).state,'validated-newer-target');
 }
 assert.notEqual((await decide(success.map(run=>({...run,head_sha:originalSha})))).state,'validated-newer-target');
 assert.equal((await decide(success,'diverged')).state,'release-not-ancestor-of-main');
});
test('a later failed exact-SHA check or deployment cannot be hidden by an older success',async()=>{
 for(const prior of success) {
  const failed={...prior,id:prior.id+10,created_at:'2026-12-02T00:10:00Z',conclusion:'failure'};
  const result=await decide([...success,failed]);
  assert.equal(result.state,'newer-main-validation-failed');
  assert.equal(result.immutableReleaseSha,originalSha);
 }
});
test('native verification uses the original approved run instead of a newer successful controller',async()=>{
 const original={id:10,head_sha:currentSha,head_branch:'main',event:'workflow_dispatch',
  path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:REPAIR_REPOSITORY},
  status:'completed',conclusion:'success'};
 const runs=[...success,original,{...original,id:11}];
 const jobs=[
  'admin / ownership','admin / Build and upload Admin image','admin / Deploy and verify Admin on Google',
  ...nativeAcceptanceJobs.admin.map(name=>'admin / '+name),...nativeProductionProofJobs,
  'schema / supabase-migrations','release','course-source-compatible',
 ].map((name,i)=>({name,id:100+i,run_id:10,run_attempt:1,status:'completed',conclusion:'success',
  ...(name==='course-source-compatible'?{steps:[{name:'Record exact source compatibility without a worker rebuild',
    status:'completed',conclusion:'success'}]}:{})}));
 const inventory={jobs,total_count:jobs.length};
 try {
  assert.equal((await decide(runs,'ahead',inventory)).state,'newer-main-needs-independent-validation');
  activeClaim={sha:currentSha,runId:10};
  assert.equal((await decide(runs,'ahead',inventory)).state,'validated-newer-target');
  const reads=[];
  const filtered=[...success,{...original,id:11}];
  assert.equal((await decide(filtered,'ahead',inventory,{direct:original,reads})).state,'validated-newer-target');
  assert.deepEqual(reads.slice(-2),['/actions/runs/10','/actions/runs/10/jobs?filter=all&per_page=100&page=1']);
  assert.equal((await decide(success,'ahead',inventory,{direct:original})).state,'validated-newer-target');
  await assert.rejects(decide(success,'ahead',inventory,{error:Error('PARIS_GITHUB_HTTP_404')}),/PARIS_GITHUB_HTTP_404/);
  for(const mismatch of [{id:11},{head_sha:originalSha},{event:'push'},{head_branch:'other'},
   {head_repository:{full_name:'different/repository'}},{path:'.github/workflows/deploy-admin.yml'}]){
   await assert.rejects(decide(success,'ahead',inventory,{direct:{...original,...mismatch}}),/PARIS_RELEASE_OWNER_IDENTITY_MISMATCH/);
  }
  const failed={...jobs[2],id:501,run_attempt:2,conclusion:'failure'};
  assert.equal((await decide(runs,'ahead',{jobs:[...jobs,failed],total_count:jobs.length+1})).state,
   'newer-main-validation-failed');
  await assert.rejects(decide(runs,'ahead',{jobs:jobs.map(j=>({...j,run_id:11})),total_count:jobs.length}),
   /WEB_RECEIPT_PROVIDER_RUN_MISMATCH/);
 } finally {activeClaim=null;}
});
test('legacy standalone success never masks unavailable claim authority or a native request awaiting ownership',async()=>{
 try {
  authority=null;
  await assert.rejects(decide(success),/PARIS_RELEASE_OWNER_EVIDENCE_REQUIRED/);
  authority='fixture-only';
  claimError=Error('RELEASE_CLAIM_REFERENCE_READ_FAILED');
  await assert.rejects(decide(success),/RELEASE_CLAIM_REFERENCE_READ_FAILED/);
  claimError=null;
  const nativeCandidate={id:10,head_sha:currentSha,event:'workflow_dispatch',path:'.github/workflows/release-approved-google-web.yml'};
  assert.equal((await decide([...success,nativeCandidate])).state,'newer-main-needs-independent-validation');
  assert.equal((await decide(success,'ahead',undefined,{markerSource:true})).state,'newer-main-needs-independent-validation');
  await assert.rejects(decide(success,'ahead',undefined,{sourceError:Error('PARIS_GITHUB_HTTP_403')}),/PARIS_GITHUB_HTTP_403/);
  assert.equal((await decide(success)).state,'validated-newer-target');
 } finally {authority='fixture-only';claimError=null;}
});
test('verification uses selected target but original immutable release receipt remains',()=>{
 assert.match(code,/const targetSha=repair.verification\?\.releaseReconciliation/);
 assert.match(code,/releaseSha:targetSha/);
 assert.match(code,/immutableReleaseSha:repair.release_sha/);
 assert.match(code,/if\(!runtimeEvidence.passed\)/);
});
test('marker-capable source with an absent owner suppresses legacy web incidents without losing unrelated evidence',()=>{
 const legacy={id:40,head_sha:currentSha,path:'.github/workflows/deploy-admin.yml'};
 const unrelated={id:41,head_sha:currentSha,path:'.github/workflows/paris-code-repair.yml'};
 const historical={...legacy,id:42,head_sha:originalSha};
 assert.deepEqual(scopeReleaseIncidents([legacy,unrelated,historical],currentSha,undefined,true),
  [unrelated,historical]);
 assert.deepEqual(scopeReleaseIncidents([legacy],currentSha,undefined,false),[legacy]);
});

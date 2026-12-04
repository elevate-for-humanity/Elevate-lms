import test from 'node:test';
import assert from 'node:assert/strict';
import {runMonitor as run} from '../helpers/paris-monitor-harness.mjs';

const expected='a'.repeat(40),runtime='b'.repeat(40);
const receipt={id:41,head_sha:runtime,head_branch:'main',event:'workflow_dispatch',
 head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},
 path:'.github/workflows/release-approved-google-web.yml',status:'completed',conclusion:'success'};
const tag='efh-approved-release-claim-'+runtime;
const object='c'.repeat(40);
const ref={ref:'refs/tags/'+tag,object:{type:'tag',sha:object}};
const annotated={tag,sha:object,message:'elevate-approved-release:v1:41',object:{type:'commit',sha:runtime}};
const names=['admin / ownership','admin / Build and upload Admin image','admin / Deploy and verify Admin on Google',
 'admin / acceptance / Full portal authenticated persistence and responsive design',
 'admin / employer-acceptance / Full portal authenticated persistence and responsive design','admin / voicemail-acceptance / verify'];
const jobs=names.map((name,index)=>({name,id:100+index,run_id:41,run_attempt:1,status:'completed',conclusion:'success'}));
const jobsPath='41/jobs?filter=all&per_page=100&page=1';
const withJobs=rows=>({[jobsPath]:{jobs:rows,total_count:rows.length}});
const native={comparison:{status:'behind'},runs:[receipt],run_by_id:{41:receipt},ref,annotated,jobs_by_url:withJobs(jobs)};
const reached=result=>result.urls.some(url=>url.endsWith('/api/cron/paris-code-repair'));
function assertDeferred(options) {
 const result=run({...native,...options,dispatch_required:true});
 assert.equal(result.failure,null);
 assert.equal(reached(result),false);
 assert.deepEqual(result.phases,[]);
 assert.deepEqual(result.dispatches,[]);
 assert.match(result.outputs,/recovery_blocked=admin_source/);
}
test('a queued monitor uses the original owner and exact successful Admin job evidence, not the duplicate run',()=>{
 const result=run({...native,comparison:{status:'behind',files:[{filename:'lib/devstudio/paris-code-engineer.ts'}]},
  runs:[{...receipt,id:42},receipt]});
 assert.equal(result.failure,null);
 assert.deepEqual(result.phases,['auth-diagnostic','tick']);
 assert.deepEqual(result.dispatches,[]);
 assert.match(result.outputs,new RegExp('runtime_sha='+runtime));
 assert.ok(result.urls.some(url=>url.endsWith('/actions/runs/41')));
 assert.ok(result.urls.every(url=>!url.includes('/actions/runs?')));
 assert.ok(result.urls.some(url=>url.endsWith('/actions/runs/'+jobsPath)));
 assert.ok(result.urls.every(url=>!url.includes('/actions/runs/42/')));
});
test('a newer runtime without the exact original release identity stays blocked',()=>{
 for(const original of [{...receipt,head_sha:expected},{...receipt,id:42},{...receipt,head_branch:'other'},
  {...receipt,head_repository:{full_name:'another/Elevate-lms'}},
  {...receipt,path:'.github/workflows/deploy-google-marketing-trigger.yml'},
  {...receipt,event:'pull_request'}]) assertDeferred({run_by_id:{41:original}});
 for(const invalid of [null,{}, {...ref,object:{type:'commit',sha:runtime}},{...ref,ref:'refs/tags/unrelated'}]) assertDeferred({ref:invalid});
 assertDeferred({annotated:{...annotated,object:{type:'commit',sha:expected}}});
 for(const options of [{ref_error:403},{run_by_id:{}},{annotated:{...annotated,message:'elevate-approved-release:v1:42'}}]){
  const result=run({...native,...options});
  assert.equal(result.failure,'HTTPError');assert.deepEqual(result.phases,[]);assert.deepEqual(result.dispatches,[]);
  assert.ok(result.urls.every(url=>!url.includes('/actions/runs?')));
 }
});
test('a present claim wins over legacy inventory, even when the original is still running or absent from inventory',()=>{
 const legacy={...receipt,id:42,path:'.github/workflows/deploy-admin.yml'};
 const legacyJobs={'42/jobs?filter=all&per_page=100&page=1':{jobs:[{...jobs[2],run_id:42,name:'Deploy and verify Admin on Google'}],total_count:1}};
 const candidate={...native,runs:[legacy],run_by_id:{41:{...receipt,status:'in_progress',conclusion:null}}};
 assertDeferred({...candidate,jobs_by_url:{...withJobs([]),...legacyJobs}});
 const result=run({...candidate,jobs_by_url:{...withJobs(jobs),...legacyJobs}});
 assert.deepEqual(result.phases,['auth-diagnostic','tick']);
 assert.ok(result.urls.every(url=>!url.includes('/actions/runs/42/')&&!url.includes('/actions/runs?')));
});

test('a missing, unsuccessful, superseded or unrelated Admin job cannot authorize the original release',()=>{
 for(const rows of [jobs.slice(1),jobs.map((j,i)=>i===2?{...j,conclusion:'failure'}:j),
  jobs.map((j,i)=>i===2?{...j,status:'in_progress',conclusion:null}:j),
  jobs.map((j,i)=>i===2?{...j,run_id:42}:j),
  [...jobs,{...jobs[2],id:998,run_attempt:2,conclusion:'failure'}],
  [...jobs,{...jobs[2],id:999}]]) assertDeferred({jobs_by_url:withJobs(rows)});
});
test('legacy fallback requires the exact successful legacy run and its deployment job',()=>{
 const legacy={...receipt,path:'.github/workflows/deploy-admin.yml'};
 const legacyJob={...jobs[2],name:'Deploy and verify Admin on Google'};
 assert.deepEqual(run({...native,ref:null,runs:[legacy],jobs_by_url:withJobs([legacyJob])}).phases,['auth-diagnostic','tick']);
 for(const invalid of [{...legacy,status:'in_progress'},{...legacy,conclusion:'failure'}]) assertDeferred({ref:null,runs:[invalid]});
 assertDeferred({ref:null,runs:[legacy],jobs_by_url:withJobs(jobs)});
 assertDeferred({ref:null,runs:[legacy],runs_count:101,jobs_by_url:withJobs([legacyJob])});
 assertDeferred({runs:[{...receipt,status:'queued',conclusion:null},legacy],ref:null,jobs_by_url:withJobs([legacyJob])});
});
test('legacy evidence never authorizes a marker-capable runtime before its first native claim appears',()=>{
 const legacy={...receipt,path:'.github/workflows/deploy-admin.yml'};
 const legacyJob={...jobs[2],name:'Deploy and verify Admin on Google'};
 const options={...native,ref:null,runs:[legacy],jobs_by_url:withJobs([legacyJob]),dispatch_required:true};
 const path='/contents/scripts/gcp/claim-approved-release.mjs?ref='+runtime;
 assertDeferred({...options,source_status:200});
 for(const status of [200,403,503]){
  const result=run({...options,source_status:status});
  assert.equal(result.failure,status===200?null:'HTTPError');
  assert.ok(result.urls.some(url=>url.endsWith(path)));
  assert.ok(result.urls.every(url=>!url.includes('/jobs?')));
  assert.deepEqual(result.phases,[]);
  assert.deepEqual(result.dispatches,[]);
 }
});
test('an older runtime still blocks changed control-plane source',()=>{
 for(const filename of ['lib/devstudio/paris-code-engineer.ts','apps/admin/app/api/cron/paris-code-repair/route.ts','packages/runtime/index.ts']){
  const result=run({comparison:{status:'ahead',files:[{filename}]},runs:[receipt]});
  assert.equal(reached(result),false);assert.match(result.outputs,/recovery_blocked=admin_source/);
 }
});
test('exact source and unchanged control-plane source can proceed',()=>{
 assert.equal(reached(run({health:{ready:true,agenticExecutorReady:true,commit:expected}})),true);
 assert.equal(reached(run({comparison:{status:'ahead',files:[{filename:'components/header.tsx'}]}})),true);
});
test('divergent source, incomplete changes and renamed control-plane files remain blocked',()=>{
 for(const comparison of [{status:'diverged',files:[]},{status:'ahead'},
  {status:'ahead',files:Array.from({length:300},()=>({filename:'components/x.tsx'}))},
  {status:'ahead',files:[{filename:'components/x.tsx',previous_filename:'lib/planner.ts'}]}]){
  const result=run({comparison,runs:[receipt]});assert.equal(reached(result),false);
 }
});
test('failed release-evidence authorization cannot advance the repair',()=>{
 const result=run({comparison:{status:'behind'},ref:null,receipt_error:true});
 assert.equal(result.failure,'HTTPError');assert.equal(reached(result),false);
});

test('missing origin or timeout settings fail before dispatch without ambient defaults',()=>{
 for(const [key,value,error] of [
  ['PARIS_ADMIN_ORIGIN','','PARIS_ADMIN_ORIGIN_INVALID'],
  ['PARIS_HEALTH_TIMEOUT_SECONDS','','PARIS_SETTING_REQUIRED:PARIS_HEALTH_TIMEOUT_SECONDS'],
  ['PARIS_HEALTH_TIMEOUT_SECONDS','0','PARIS_SETTING_REQUIRED:PARIS_HEALTH_TIMEOUT_SECONDS'],
 ]) {
  const result=run({env:{[key]:value}});
  assert.equal(result.failure,error);
  assert.equal(reached(result),false);
  assert.equal(result.dispatches.length,0);
 }
});

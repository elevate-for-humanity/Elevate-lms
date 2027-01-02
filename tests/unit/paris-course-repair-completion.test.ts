import {beforeEach,expect,it,vi} from 'vitest';
import {applyParisFixtureOr} from './paris-fixture-query';
import {markerWitnessFixture} from '../../scripts/gcp/release-marker-origin-fixture.mjs';
// Native release ownership (execution-lease contract): certification now
// requires the exact release controller's native web deployment evidence,
// so the fixture claims the release through the real marker witness and
// serves the controller's complete original job inventory.
const marker=markerWitnessFixture({sha:'a'.repeat(40),tagObjectSha:'f'.repeat(40),runId:103,runReadLimit:50,overrides:{compareStatus:'ahead'}});
const portalJob='Full portal authenticated persistence and responsive design';
const nativeJobNames=[
 'admin / ownership','admin / Build and upload Admin image','admin / Deploy and verify Admin on Google',
 `admin / acceptance / ${portalJob}`,`admin / employer-acceptance / ${portalJob}`,'admin / voicemail-acceptance / verify',
 'lms / ownership','lms / build / image','lms / deploy / deploy (lms)',
 `lms / acceptance / ${portalJob}`,'lms / isolation-acceptance / Authenticated cross-shop isolation (QA stack)',
 'marketing / ownership','marketing / Build and upload Marketing image','marketing / Deploy and verify Marketing on Google',
 `marketing-acceptance / ${portalJob}`,
 ...['desktop-chrome','laptop-chrome','tablet-chrome','iphone-webkit','android-chrome'].map(p=>`marketing-acceptance / Public HVAC playback (${p})`),
 'independent-cutover / Verify exact production admin','independent-cutover / Verify exact production lms',
 'independent-cutover / Verify exact production marketing','independent-cutover / Verify exact production store',
 'independent-cutover / migrated-domains',
 'schema / supabase-migrations','release','course / admission','course / build','course / deploy',
];
const nativeInventory=(overrides:Record<string,any>={})=>({total_count:nativeJobNames.length,jobs:nativeJobNames.map((name,index)=>({id:1000+index,run_id:103,run_attempt:1,name,status:'completed',conclusion:'success',
 ...(name==='course / deploy'?{steps:[{name:'Verify all five deployed worker image digests and runtime identities',status:'completed',conclusion:'success'}]}:{}),
 ...(overrides[name]??{})}))});
const h=vi.hoisted(()=>({repairId:'22222222-2222-4222-8222-222222222222',courseStatus:'running',workerStatus:'running',verifiedRuntime:false,workflowToken:true,healthSha:'a'.repeat(40),mainSha:'a'.repeat(40),successorObservedAt:null as string|null,updates:[] as any[],saved:null as any}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/devstudio/workflow-github-context',()=>({currentWorkflowGitHubToken:()=>h.workflowToken?'verified-workflow-fixture':undefined}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer test-only'})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 let values:any,exact=false,filters:any[]=[];
 const disjunctions:string[]=[];
 const read=()=>{
  if(values){
   const expected=filters.find(([key])=>key==='ledger_revision')?.[1];
   if(table==='paris_code_repairs'){
    if(!Number.isSafeInteger(expected))return {data:null,error:{message:'fixture expected revision missing'}};
    h.updates.push(values);
    h.saved={id:h.repairId,release_sha:'a'.repeat(40),source_job_id:'source',ledger_revision:expected+1,...values};
    return {data:h.saved,error:null};
   }
   h.updates.push(values);return {data:null,error:null};
  }
  if(table==='paris_autopilot_policy')return {data:{enabled:true,actor_id:'owner'},error:null};
  if(table==='profiles')return {data:{role:'admin'},error:null};
  if(table==='paris_code_repairs'&&filters.some(([key])=>key==='ledger_revision'))return {data:h.saved,error:null};
  if(table==='paris_code_repairs')return {data:filters.some(([key,v])=>key==='status'&&Array.isArray(v)&&v.includes('verifying'))?[{id:h.repairId,status:'verifying',updated_at:new Date().toISOString(),ledger_revision:0,release_sha:'a'.repeat(40),source_job_id:'source',candidate:{branch:{sha:'d'.repeat(40)},base_sha:'e'.repeat(40)},verification:{resumedJobId:'resumed',exactRuntimeSha:h.verifiedRuntime,pullRequest:{number:3210,headSha:'d'.repeat(40)},protectedMergeResult:{merged:true,mergeCommitSha:'a'.repeat(40),headSha:'d'.repeat(40),prNumber:3210},...(h.successorObservedAt?{releaseReconciliation:{currentMainSha:h.mainSha,observationStartedAt:h.successorObservedAt}}:{})}}]:[],error:null};
  if(table==='ultimate_course_builds')return {data:{id:'build',status:h.courseStatus,profile:{}},error:null};
  if(table==='ultimate_build_jobs')return {data:filters.some(([key])=>key==='id')?(filters.some(([key,v])=>key==='id'&&v==='source')?{id:'source',build_id:'build',status:'failed',monitor:{enabled:true},payload:{}}:{id:'resumed',build_id:'build',status:h.workerStatus,payload:{codeRepairId:h.repairId,codeRepairSha:'a'.repeat(40)}}):[],error:null};
  return {data:[],error:null};
 };
 const result=()=>{
  const outcome=read();
  const data=applyParisFixtureOr(outcome.data,disjunctions);
  return {...outcome,data,count:exact && Array.isArray(data)?data.length:null};
 };
 const q:any={select:(_:string,options?:{count?:string})=>{exact=options?.count==='exact';return q;},eq:(...v:any[])=>{filters.push(v);return q;},in:(...v:any[])=>{filters.push(v);return q;},or:(expression:string)=>{disjunctions.push(expression);return q;},gte:()=>q,lte:()=>q,range:()=>q,order:()=>q,limit:()=>q,update:(v:any)=>{values=v;return q;},single:async()=>result(),maybeSingle:async()=>result(),then:(resolve:any)=>Promise.resolve(resolve(result()))};return q;
}})}));
import {tickParisCodeRepairs} from '@/lib/ai/runtime/code-repair';
beforeEach(()=>{
 h.workflowToken=true;h.courseStatus='running';h.workerStatus='running';h.verifiedRuntime=false;h.healthSha='a'.repeat(40);h.mainSha='a'.repeat(40);h.successorObservedAt=null;h.updates=[];h.saved=null;
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  const parsed=new URL(url);
  const path=parsed.pathname;
  if(parsed.hostname==='api.github.com'){
   const witnessed=marker.request(url);if(witnessed)return witnessed;
   // The deployment receipts below model a historical revision before the root claim writer existed.
   if(/^\/repos\/elevate-for-humanity\/Elevate-lms\/git\/ref\/tags\/efh-approved-release-claim-[a-f0-9]{40}$/.test(path)||
      (path.endsWith('/contents/scripts/gcp/claim-approved-release.mjs')&&/^[a-f0-9]{40}$/.test(parsed.searchParams.get('ref')??''))){
    return new Response(null,{status:404});
   }
   if(path.endsWith('/git/ref/heads/main'))return Response.json({object:{sha:h.mainSha}});
   if(path.includes('/compare/'))return Response.json({status:'ahead'});
   // Exact browser + accessibility receipts required by certification
   // (paris-release-acceptance): one successful exact-SHA run per suite,
   // each with its full named job inventory completed successfully.
   const acceptanceRun=(id:number,workflow:string)=>({id,run_attempt:1,name:workflow,head_sha:'a'.repeat(40),head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},path:'.github/workflows/'+workflow,event:'workflow_dispatch',status:'completed',conclusion:'success'});
   const acceptanceJobs=(runId:number,names:string[])=>Response.json({total_count:names.length,jobs:names.map((name,index)=>({id:runId*10+index,run_id:runId,name,head_sha:'a'.repeat(40),status:'completed',conclusion:'success'}))});
   if(path.endsWith('/actions/workflows/e2e-desktop-chrome.yml/runs'))return Response.json({workflow_runs:[acceptanceRun(201,'e2e-desktop-chrome.yml')]});
   if(path.endsWith('/actions/workflows/accessibility-monitor.yml/runs'))return Response.json({workflow_runs:[acceptanceRun(202,'accessibility-monitor.yml')]});
   if(path.endsWith('/actions/runs/201/attempts/1/jobs'))return acceptanceJobs(201,['E2E desktop-chrome','E2E desktop-chrome shard 1/4','E2E desktop-chrome shard 2/4','E2E desktop-chrome shard 3/4','E2E desktop-chrome shard 4/4','E2E apprenticeship authenticated','E2E authenticated acceptance','Public Host Shop navigation and application (five devices)','Email device browsers']);
   if(path.endsWith('/actions/runs/202/attempts/1/jobs'))return acceptanceJobs(202,['Production WCAG 2.2 Regression']);
   if(path.endsWith('/actions/runs/103/jobs'))return Response.json(nativeInventory());
   if(path.endsWith('/actions/runs/42/jobs'))return Response.json({jobs:[{name:'CI Required Gate',status:'completed',conclusion:'success'}]});
   if(path.endsWith('/actions/runs'))return Response.json({workflow_runs:[
    {id:42,name:'CI',path:'.github/workflows/ci.yml',head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},head_sha:'a'.repeat(40),event:'workflow_dispatch',status:'completed',conclusion:'success'},
    {id:103,name:'Release approved Google web repairs',path:'.github/workflows/release-approved-google-web.yml',head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},head_sha:'a'.repeat(40),event:'workflow_dispatch',status:'completed',conclusion:'success',run_attempt:1},
    ...['Deploy Admin','Deploy LMS automatically on Google','Deploy Google Marketing on trigger','Deploy Google Course Builder on source changes']
     .map((name,index)=>({id:100+index,name,head_sha:'a'.repeat(40),event:'workflow_dispatch',status:'completed',conclusion:'success'})),
   ]});
   throw Error('Unexpected GitHub fixture read: '+url);
  }
  return Response.json({commit:h.healthSha});
 }));
});
it('deployed healthy applications leave an unfinished course repair verifying',async()=>{
 await tickParisCodeRepairs({workflowOwnedDispatch:true});expect(h.updates).toContainEqual(expect.objectContaining({status:'verifying',verification:expect.objectContaining({courseExecution:expect.objectContaining({state:'pending'})})}));
 expect(h.updates.some(v=>v.status==='verified')).toBe(false);
});
it('completed correlated worker plus canonical course publication verifies the repair',async()=>{
 h.courseStatus='published';h.workerStatus='completed';await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({status:'verified',verification:expect.objectContaining({acceptedReleaseSha:'a'.repeat(40),courseExecution:expect.objectContaining({state:'passed'})})}));
});
it('a failed replacement worker reports failure instead of successful repair',async()=>{
 h.workerStatus='failed';await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({status:'blocked',error_code:'COURSE_REPAIR_EXECUTION_FAILED'}));
});

it('a later unrelated deployment does not falsely certify the older repair release',async()=>{
 h.verifiedRuntime=true;h.healthSha='b'.repeat(40);h.courseStatus='published';h.workerStatus='completed';
 await tickParisCodeRepairs({workflowOwnedDispatch:true});expect(h.updates).toContainEqual(expect.objectContaining({status:'verifying',verification:expect.objectContaining({exactRuntimeSha:false})}));
});

it('superseded exact-main CI reconciles newer main without deploying or certifying the old SHA',async()=>{
 h.mainSha='b'.repeat(40);
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({
  status:'verifying',
  verification:expect.objectContaining({
   releaseReconciliation:expect.objectContaining({
    state:'newer-main-needs-independent-validation',
    immutableReleaseSha:'a'.repeat(40),
    currentMainSha:'b'.repeat(40),
    independentlyValidated:false
   })
  })
 }));
 expect(h.updates.some(v=>v.status==='verified'||v.status==='deploying')).toBe(false);
});
it('runtime polls wait for the signed workflow without attempting mutations or dispatch',async()=>{h.workflowToken=false;const result=await tickParisCodeRepairs();expect(result).toMatchObject({awaitingWorkflow:true,dispatched:0});expect(h.updates).toEqual([]);expect(fetch).not.toHaveBeenCalled();});
it('a boolean flag alone cannot grant a workflow credential',async()=>{h.workflowToken=false;expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({awaitingWorkflow:true});expect(h.updates).toEqual([]);});

function mockSuccessorRuns(runs:any[]){
 const prior=globalThis.fetch;
 const successor='b'.repeat(40);
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/actions/runs?head_sha='+successor)
  ?new Response(JSON.stringify({workflow_runs:runs}))
  :prior(url)));
}
it('a failed newer-main CI blocks the older repair and releases global dispatch ownership',async()=>{
 h.mainSha='b'.repeat(40);
 mockSuccessorRuns([
  {id:90,name:'CI',head_sha:h.mainSha,status:'completed',conclusion:'failure',event:'workflow_dispatch'},
  {id:91,name:'Integrity Gate',head_sha:h.mainSha,status:'completed',conclusion:'success'}
 ]);
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({
  status:'blocked',error_code:'REPAIR_NEWER_MAIN_VALIDATION_FAILED',
  verification:expect.objectContaining({releaseReconciliation:expect.objectContaining({
   state:'newer-main-validation-failed',immutableReleaseSha:'a'.repeat(40),currentMainSha:h.mainSha
  })})
 }));
 expect(h.updates.some(v=>v.status==='verified')).toBe(false);
});
it('a failed successor deployment cannot keep an older repair verifying',async()=>{
 h.mainSha='b'.repeat(40);
 mockSuccessorRuns([
  {id:90,name:'CI',head_sha:h.mainSha,status:'completed',conclusion:'success'},
  {id:91,name:'Integrity Gate',head_sha:h.mainSha,status:'completed',conclusion:'success'},
  {id:92,name:'Deploy Admin',head_sha:h.mainSha,status:'completed',conclusion:'failure',event:'workflow_dispatch'}
 ]);
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({
  status:'blocked',error_code:'REPAIR_NEWER_MAIN_VALIDATION_FAILED',
  verification:expect.objectContaining({releaseReconciliation:expect.objectContaining({
   state:'newer-main-validation-failed',deploymentState:'failed'
  })})
 }));
});
it('unobserved successor validation has a fixed observation window, not a refreshed timeout',async()=>{
 h.mainSha='b'.repeat(40);
 h.successorObservedAt=new Date(Date.now()-70*60000).toISOString();
 mockSuccessorRuns([]);
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({
  status:'blocked',error_code:'REPAIR_NEWER_MAIN_VALIDATION_NOT_OBSERVED',
  verification:expect.objectContaining({releaseReconciliation:expect.objectContaining({
   state:'newer-main-validation-not-observed',observationStartedAt:h.successorObservedAt
  })})
 }));
});

it('unavailable GitHub compare cannot be mistaken for proven non-ancestry',async()=>{
 h.mainSha='b'.repeat(40);
 const prior=globalThis.fetch;
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/compare/')
  ?new Response('temporary unavailable',{status:503})
  :prior(url)));
 await expect(tickParisCodeRepairs({workflowOwnedDispatch:true}))
  .rejects.toThrow('PARIS_GITHUB_HTTP_503');
 expect(h.updates.some(v=>v.status==='blocked'&&v.error_code==='REPAIR_RELEASE_NOT_ANCESTOR_OF_MAIN')).toBe(false);
});

it('a finished worker workflow lacking actual deployment readback cannot certify PARIS',async()=>{
 const prior=globalThis.fetch;
 // The controller inventory is complete except the course deployment job
 // itself failed: no exact deployment readback exists for the worker.
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/actions/runs/103/jobs')
  ?Response.json(nativeInventory({'course / deploy':{conclusion:'failure'}})):prior(url)));
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates).toContainEqual(expect.objectContaining({status:'blocked',error_code:'REPAIR_COURSE_WORKER_EXACT_DEPLOYMENT_EVIDENCE_REQUIRED'}));
 expect(h.updates.some(v=>v.status==='verified')).toBe(false);
});

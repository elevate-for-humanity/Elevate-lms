// @vitest-environment node
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {admissionFixture,ids,mainSha} from './paris-single-repair-fixture';
import {authorizeSingleRepair,claimRepairDispatch,loadSingleRepairAdmission,observeSingleRepairDispatch,
 revokeSingleRepair,scopedRepairRunTitle,recordOwnedRepairCheckpoint,settleSingleRepairAdmission} from '@/lib/ai/runtime/single-repair-admission.mjs';
import {evaluateRepairCompletion} from '@/lib/ai/runtime/completion-evidence.mjs';

const h=vi.hoisted(()=>({fixture:null as any,visible:false,runOverrides:{} as any,inventoryCount:null as number|null,
 duplicate:false,main:'a'.repeat(40),sourceOverrides:{} as any,sourceHistory:null as any,priorOverrides:{} as any,
 branchSha:'a'.repeat(40),healthy:true,stage:vi.fn(),actions:vi.fn(),recovered:vi.fn(),events:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>h.fixture.db}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer isolated-fixture'})}));
vi.mock('@/lib/devstudio/github-app-token',()=>({getGitHubAppToken:async()=>null}));
vi.mock('@/lib/devstudio/workflow-github-context',()=>({currentWorkflowGitHubToken:()=> 'isolated-signed-job'}));
vi.mock('@/lib/devstudio/paris-code-engineer',()=>({stageParisCodeRepair:h.stage}));
vi.mock('@/lib/version/getAppVersion',()=>({getAppVersion:()=>''}));
vi.mock('@/lib/ai/providers/owned-model-config.mjs',()=>({resolveOwnedModelConnection:()=>({tier:'cpu'})}));
vi.mock('@/lib/ai/providers/owned-model-health.mjs',()=>({probeOwnedModel:async()=>({verified:h.healthy})}));
vi.mock('@/lib/ai/runtime/repair-events',()=>({readRecentRepairEvents:h.events}));
vi.mock('@/lib/ai/runtime/repair-reconciliation',()=>({reconcileRecoveredRepairs:h.recovered}));
vi.mock('@/lib/control-plane/workflow-repairs',()=>({reconcileWorkflowRepairActions:h.actions}));

import {tickParisCodeRepairs,prepareParisRepair,publishParisRepair,reportParisRepairFailure,authorizeParisSingleRepair} from '@/lib/ai/runtime/code-repair';
const monitor={runId:61,runAttempt:1,sha:mainSha};
const sourceEvidence={kind:'workflow',verified:true,mainSha,runId:51,runAttempt:1,sha:mainSha,path:'.github/workflows/ci.yml'};
const worker=(a:any)=>({runId:71,runAttempt:1,sha:mainSha,admissionId:a.id,dispatchNonce:a.dispatch_nonce});
const grant=()=>authorizeSingleRepair(h.fixture.db,{requestId:ids.admission,repairId:ids.repair,reviewerId:ids.actor,
 expectedRevision:0,expectedAttempt:0,expectedMainSha:mainSha,expiresAt:new Date(Date.now()+30*60_000).toISOString()});
const claim=async()=>{const a=await grant();const row=await h.fixture.read('paris_code_repairs',ids.repair);
 await claimRepairDispatch(h.fixture.db,row,{admission:a,identity:monitor,sourceEvidence});return loadSingleRepairAdmission(h.fixture.db);};
const courseGrant=async()=>{
 const jobId='44444444-4444-4444-8444-444444444444',buildId='55555555-5555-4555-8555-555555555555';
 await h.fixture.admin("insert into public.ultimate_course_builds(id,status,profile) values($1,'running','{}')",[buildId]);
 await h.fixture.admin("insert into public.ultimate_build_jobs(id,build_id,job_type,status,monitor) values($1,$2,'quality','failed','{\"enabled\":true}')",[jobId,buildId]);
 await h.fixture.admin('update public.paris_code_repairs set source_job_id=$2 where id=$1',[ids.repair,jobId]);
 const row=await h.fixture.read('paris_code_repairs',ids.repair);
 const admission=await authorizeSingleRepair(h.fixture.db,{requestId:ids.admission,repairId:ids.repair,reviewerId:ids.actor,
  expectedRevision:row.ledger_revision,expectedAttempt:row.attempt_count,expectedMainSha:mainSha,
  expiresAt:new Date(Date.now()+30*60_000).toISOString()});
 const source={verified:true,kind:'course-job',mainSha,
  job:await h.fixture.read('ultimate_build_jobs',jobId),build:await h.fixture.read('ultimate_course_builds',buildId)};
 return {row,admission,source,jobId,buildId};
};
const zeroCheckpoint=()=>({version:1,branch:'studio/prior-generation',baseSha:mainSha,headSha:mainSha,
 startedAt:new Date(Date.now()-40*60_000).toISOString(),nextTurn:14,writes:0,commits:[],changedFiles:[],complete:false});
const blocked=async(overrides:any={})=>{
 const values={status:'blocked',attempt_count:1,workflow_run_id:70,dispatched_at:new Date(Date.now()-60*60_000).toISOString(),
  error_code:'PARIS_PATCH_FAILED: PLANNING_DEADLINE',candidate:{kind:'planner-checkpoint',checkpoint:zeroCheckpoint()},
  attempt_history:[{event:'original-attempt-evidence',runId:70}],...overrides};
 const updated=await h.fixture.db.from('paris_code_repairs').update(values).eq('id',ids.repair).select('*').single();
 if(updated.error)throw updated.error;return updated.data;
};
const blockedGrant=async()=>{
 const row=await h.fixture.read('paris_code_repairs',ids.repair);
 return authorizeParisSingleRepair({requestId:ids.admission,repairId:ids.repair,reviewerId:ids.actor,
  expectedRevision:row.ledger_revision,expectedAttempt:row.attempt_count,expectedMainSha:mainSha,
  expiresAt:new Date(Date.now()+30*60_000).toISOString()});
};
const providerRun=async()=>{const a=await h.fixture.read('paris_repair_admissions',ids.admission);return {
 id:71,run_attempt:1,head_sha:mainSha,path:'.github/workflows/paris-code-repair.yml',event:'workflow_dispatch',
 head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},actor:{login:'github-actions[bot]',type:'Bot'},
 display_title:scopedRepairRunTitle(a),created_at:a.dispatched_at,status:'in_progress',conclusion:null,...h.runOverrides};};
const github=async(path:string)=>{
 if(path==='/actions/runs/71')return providerRun();
 if(path.startsWith('/actions/workflows/paris-code-repair.yml/runs?')){
  const rows=h.visible?[await providerRun()]:[];
  if(h.duplicate)rows.push({...rows[0],id:72});
  return {total_count:h.inventoryCount??rows.length,workflow_runs:rows};
 }
 throw Error('Unexpected isolated provider read: '+path);
};

beforeAll(async()=>{h.fixture=await admissionFixture();},60_000);
afterAll(async()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();await h.fixture?.close();});
beforeEach(async()=>{
 await h.fixture.reset();h.visible=false;h.runOverrides={};h.inventoryCount=null;h.duplicate=false;h.main=mainSha;
 h.sourceOverrides={};h.sourceHistory=null;h.priorOverrides={};h.branchSha=mainSha;h.healthy=true;
 h.stage.mockReset().mockImplementation(async()=>Response.json({pending:true,turn:1},{status:202}));
 h.actions.mockReset().mockResolvedValue(undefined);
 h.events.mockReset().mockImplementation(()=>{throw Error('Paused tick must not inspect all incidents');});
 h.recovered.mockReset().mockImplementation(()=>{throw Error('Paused tick must not reconcile unrelated repairs');});
 vi.stubEnv('AI_PROVIDER','elevate');
 vi.stubGlobal('fetch',vi.fn(async(input:any,init:RequestInit={})=>{
  if(init.method&&init.method!=='GET')throw Error('Unexpected provider mutation during admission observation');
  const url=new URL(String(input));const path=url.pathname.replace('/repos/elevate-for-humanity/Elevate-lms','');
  if(path.startsWith('/actions/workflows/paris-code-repair.yml/runs')||path==='/actions/runs/71')return Response.json(await github(path+url.search));
  if(path==='/git/ref/heads/main')return Response.json({object:{sha:h.main}});
  if(path==='/git/ref/heads/studio%2Fprior-generation')return Response.json({object:{sha:h.branchSha}});
  if(path==='/actions/runs/70')return Response.json({id:70,run_attempt:1,head_sha:mainSha,path:'.github/workflows/paris-code-repair.yml',
   event:'workflow_dispatch',head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},status:'completed',conclusion:'failure',...h.priorOverrides});
  if(path.startsWith('/git/ref/tags/efh-approved-release-claim-')||path==='/contents/scripts/gcp/claim-approved-release.mjs')return new Response(null,{status:404});
  const failed={id:51,run_attempt:1,head_sha:mainSha,head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},
   path:'.github/workflows/ci.yml',event:'push',status:'completed',conclusion:'failure',run_started_at:new Date().toISOString(),...h.sourceOverrides};
  if(path==='/actions/runs')return Response.json({total_count:1,workflow_runs:[failed]});
  if(path==='/actions/workflows/ci.yml/runs')return Response.json(h.sourceHistory??{total_count:1,workflow_runs:[failed]});
  if(path==='/actions/runs/51')return Response.json(failed);
  if(path==='/actions/runs/51/jobs'||path==='/actions/runs/51/attempts/1/jobs')return Response.json({total_count:1,jobs:[{id:901,name:'integrity',status:'completed',conclusion:'failure',run_attempt:1,steps:[{name:'Check observed operation',conclusion:'failure'}]}]});
  throw Error('Unexpected controller provider read: '+path+url.search);
 }));
});

describe('paused single-repair controller with actual PostgreSQL RPCs',()=>{
 it('claims a valid course source exactly once while preserving the global pause and source rows',async()=>{
  const {row,admission,source,jobId,buildId}=await courseGrant();const others=await h.fixture.snapshot();
  const claimed=await claimRepairDispatch(h.fixture.db,row,{admission,identity:monitor,sourceEvidence:source});
  expect(claimed).toMatchObject({id:ids.repair,status:'dispatched',dispatchRequired:true,admissionId:ids.admission});
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toMatchObject({status:'dispatched',attempt_count:1,source_job_id:jobId});
  expect(await h.fixture.read('paris_repair_admissions',ids.admission)).toMatchObject({state:'active',source_evidence:source});
  expect(await claimRepairDispatch(h.fixture.db,row,{admission,identity:monitor,sourceEvidence:source})).toMatchObject({dispatchRequired:false});
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(1);
  expect(await h.fixture.read('ultimate_build_jobs',jobId)).toEqual(source.job);
  expect(await h.fixture.read('ultimate_course_builds',buildId)).toEqual(source.build);
  expect((await h.fixture.db.from('paris_autopilot_policy').select('*').single()).data.enabled).toBe(false);
  expect(await h.fixture.snapshot()).toEqual(others);
 });

 it.each([
  ['job type changes',"update public.ultimate_build_jobs set job_type='render' where id=$1",'jobId'],
  ['build changes to another allowed status',"update public.ultimate_course_builds set status='blocked' where id=$1",'buildId'],
  ['owner adds a pause',"update public.ultimate_course_builds set profile='{\"ownerPaused\":true}' where id=$1",'buildId'],
 ])('rejects the course claim without consuming its grant when %s after source review',async(_name,sql,idKey)=>{
  const course=await courseGrant();
  await h.fixture.admin(sql,[course[idKey as 'jobId'|'buildId']]);
  await expect(claimRepairDispatch(h.fixture.db,course.row,{admission:course.admission,identity:monitor,sourceEvidence:course.source}))
   .rejects.toThrow('PARIS_ADMISSION_SOURCE_CHANGED');
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(course.row);
  expect(await h.fixture.read('paris_repair_admissions',ids.admission)).toEqual(course.admission);
 });

 it('atomically resumes only an approved blocked row, preserving its original evidence and one ordinary attempt',async()=>{
  const initial=await blocked();const otherRows=await h.fixture.snapshot();await blockedGrant();
  const response=await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor});
  expect(response).toMatchObject({scope:'single-repair',repairId:ids.repair,enabled:false,dispatchRequired:true});
  const claimed=await h.fixture.read('paris_code_repairs',ids.repair);
  expect(claimed).toMatchObject({status:'dispatched',attempt_count:2,goal:initial.goal,candidate:initial.candidate,workflow_run_id:null});
  expect(claimed.attempt_history[0]).toEqual(initial.attempt_history[0]);
  expect(claimed.attempt_history).toEqual(expect.arrayContaining([
   expect.objectContaining({event:'prior-workflow-association-retired',runId:70,attempt:1}),
   expect.objectContaining({retryReason:'backlog-disposition-requeue',error:initial.error_code,admissionId:ids.admission,authorizedBy:ids.actor}),
  ]));
  const receipt=await loadSingleRepairAdmission(h.fixture.db);
  expect(receipt.source_snapshot.initial).toMatchObject({status:'blocked',workflow_run_id:70,candidate:initial.candidate});
  expect(receipt.source_evidence.resume).toMatchObject({disposition:'requeue_eligible',checkpoint:initial.candidate.checkpoint,priorWorker:{id:70,status:'completed'}});
  expect(await claimRepairDispatch(h.fixture.db,initial,{admission:receipt,identity:monitor,sourceEvidence:receipt.source_evidence})).toMatchObject({dispatchRequired:false});
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(2);
  expect(await h.fixture.snapshot()).toEqual(otherRows);
  expect(h.fixture.calls.filter((call:any)=>call.table==='ai_tasks')).toEqual([]);
 });

 it('archives an untouched generation once on the fresh worker claim and preserves it on same-run continuation',async()=>{
  const initial=await blocked();await blockedGrant();await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor});
  const admission=await loadSingleRepairAdmission(h.fixture.db);h.visible=true;
  const next={...zeroCheckpoint(),branch:'studio/current-generation'};
  h.stage.mockImplementationOnce(async(_goal,_id,_actor,continuation)=>{
   expect(continuation.checkpoint).toBeUndefined();await continuation.save(next);
   return Response.json({pending:true,turn:14},{status:202});
  });
  await prepareParisRepair(ids.repair,71,worker(admission));
  await prepareParisRepair(ids.repair,71,worker(admission));
  const row=await h.fixture.read('paris_code_repairs',ids.repair);
  const archived=row.attempt_history.filter((entry:any)=>entry.event==='unmodified-planner-generation-rebased');
  expect(archived).toHaveLength(1);expect(archived[0].checkpoint).toEqual(initial.candidate.checkpoint);
  expect(row.candidate.checkpoint).toEqual(next);expect(row.attempt_count).toBe(2);
  expect(h.stage.mock.calls[1][3].checkpoint).toEqual(next);
 });

 it.each([
  ['original zero-write incident requiring dedicated diagnosis',{error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_NO_WRITE_PROGRESS'}],
  ['uncertain previous dispatch',{error_code:'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}],
  ['release-owner observation',{error_code:'ORIGINAL_RELEASE_OWNER_UNVERIFIED'}],
  ['source superseded',{error_code:'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}],
  ['committed checkpoint',{candidate:{kind:'planner-checkpoint',checkpoint:{...zeroCheckpoint(),headSha:'b'.repeat(40),writes:1,commits:['b'.repeat(40)],changedFiles:['lib/example.ts']}}}],
  ['exhausted ordinary attempts',{attempt_count:2}],
  ['explicit no replay',{verification:{reconciliation:{replay:false}}}],
  ['missing previous dispatch identity',{workflow_run_id:null}],
 ])('does not admit %s as a fresh repair',async(_name,change)=>{
  const before=await blocked(change);
  await expect(blockedGrant()).rejects.toThrow(/PARIS_ADMISSION_(RESUME_INELIGIBLE|SOURCE_CHANGED)/);
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(before);
  expect(await loadSingleRepairAdmission(h.fixture.db)).toBeNull();expect(h.stage).not.toHaveBeenCalled();
 });

 it.each([
  ['already successful source',{sourceOverrides:{conclusion:'success'}},'SOURCE_CHANGED'],
  ['newer main with the protected QA correction',{main:'b'.repeat(40)},'SOURCE_CHANGED'],
  ['running prior worker',{priorOverrides:{status:'in_progress',conclusion:null}},'PRIOR_WORKFLOW_UNSETTLED'],
  ['foreign prior workflow',{priorOverrides:{path:'.github/workflows/ci.yml'}},'PRIOR_WORKFLOW_UNSETTLED'],
  ['changed checkpoint branch',{branchSha:'b'.repeat(40)},'SOURCE_CHANGED'],
  ['incomplete source inventory',{sourceHistory:{total_count:1,workflow_runs:[]}},'SOURCE_EVIDENCE_REQUIRED'],
 ])('rejects blocked no-change recovery with %s',async(_name,change,code)=>{
  const before=await blocked({error_code:'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.'});
  Object.assign(h,change);
  await expect(blockedGrant()).rejects.toThrow('PARIS_ADMISSION_'+code);
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(before);
  expect(await loadSingleRepairAdmission(h.fixture.db)).toBeNull();
 });

 it('rechecks original failure evidence between approval and claim without rewriting or spending the repair',async()=>{
  const initial=await blocked();await blockedGrant();h.sourceOverrides={conclusion:'success'};
  await expect(tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).rejects.toThrow('PARIS_ADMISSION_SOURCE_CHANGED');
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(initial);
  expect(h.stage).not.toHaveBeenCalled();
 });

 it('retains an approved blocked grant while provider admission waits without consuming or settling it',async()=>{
  const initial=await blocked();const admission=await blockedGrant();h.healthy=false;
  expect(await settleSingleRepairAdmission(h.fixture.db,admission,github)).toBe(false);
  expect(await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).toMatchObject({
   enabled:false,scope:'single-repair',awaitingProvider:true,reason:'OWNED_MODEL_READINESS_UNVERIFIED'});
  expect(await loadSingleRepairAdmission(h.fixture.db)).toMatchObject({id:admission.id,state:'approved',dispatched_at:null,closed_at:null});
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(initial);
  h.healthy=true;
  expect(await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).toHaveProperty('dispatchRequired',true);
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(2);
 });

 it('admits one exact ID and leaves all 211 unrelated records byte-equivalent across later signed ticks',async()=>{
  const before=await h.fixture.snapshot();await grant();
  const first=await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor});
  expect(first).toMatchObject({enabled:false,scope:'single-repair',dispatchRequired:true,repairId:ids.repair,expectedMainSha:mainSha});
  expect((await h.fixture.read('paris_code_repairs',ids.repair))).toMatchObject({status:'dispatched',attempt_count:1});
  const second=await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:{...monitor,runId:62}});
  expect(second).toMatchObject({enabled:false,dispatched:0});expect(second).not.toHaveProperty('dispatchRequired',true);
  expect(await h.fixture.snapshot()).toEqual(before);
  expect(h.events).not.toHaveBeenCalled();expect(h.recovered).not.toHaveBeenCalled();expect(h.stage).not.toHaveBeenCalled();
  expect(await h.fixture.read('paris_autopilot_policy',true as any)).toMatchObject({enabled:false});
 });

 it('observes an indexed worker after a lost dispatch acknowledgment without waiting for the next ten-minute tick',async()=>{
  let a=await claim();const before=await h.fixture.snapshot();
  expect(await prepareParisRepair(ids.repair,71,worker(a))).toEqual({pending:true,provider:'internal',phase:'admission-binding'});
  expect(h.stage).not.toHaveBeenCalled();
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).workflow_run_id).toBeNull();
  h.visible=true;
  expect(await prepareParisRepair(ids.repair,71,worker(a))).toMatchObject({pending:true,provider:'internal',turn:1});
  a=await loadSingleRepairAdmission(h.fixture.db);
  expect(a).toMatchObject({worker_run_id:71,worker_run_attempt:1,worker_sha:mainSha});
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toMatchObject({status:'patching',workflow_run_id:71,attempt_count:1});
  expect(h.stage).toHaveBeenCalledOnce();expect(h.stage.mock.calls[0][3]).toMatchObject({expectedBaseSha:mainSha});
  expect(await h.fixture.snapshot()).toEqual(before);
  expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
 });

 it.each(['prepare','publish'])('rejects omitted scope identity before %s can fall through to ordinary execution',async phase=>{
  await claim();const before=await h.fixture.read('paris_code_repairs',ids.repair);
  await expect((phase==='prepare'?prepareParisRepair:publishParisRepair)(ids.repair,71)).rejects.toThrow('PARIS_ADMISSION_WORKFLOW_MISMATCH');
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(before);
  expect(h.stage).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
 });

 it.each([
  ['incomplete inventory',{inventoryCount:101},'INVENTORY_INCOMPLETE'],
  ['duplicate nonce',{duplicate:true},'DISPATCH_AMBIGUOUS'],
  ['manual dispatch',{runOverrides:{actor:{login:'administrator',type:'User'}}},'WORKFLOW_MISMATCH'],
  ['rerun',{runOverrides:{run_attempt:2}},'WORKFLOW_MISMATCH'],
  ['moved main worker',{runOverrides:{head_sha:'b'.repeat(40)}},'WORKFLOW_MISMATCH'],
 ])('rejects %s instead of binding a worker',async(_name,change,code)=>{
  const a=await claim();h.visible=true;Object.assign(h,change);
  await expect(observeSingleRepairDispatch(h.fixture.db,a,github)).rejects.toThrow(code);
  expect((await loadSingleRepairAdmission(h.fixture.db)).worker_run_id).toBeNull();
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(1);
 });

 it('does not claim against a main revision changed since owner review',async()=>{
  await grant();h.main='b'.repeat(40);
  await expect(tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).rejects.toThrow('PARIS_ADMISSION_SOURCE_CHANGED');
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toMatchObject({status:'queued',attempt_count:0});
 });

 it('never converts an expired approval into a normal paused-queue claim',async()=>{
  await grant();await h.fixture.admin("update public.paris_repair_admissions set authorized_at=now()-interval '2 hour',expires_at=now()-interval '1 hour' where id=$1",[ids.admission]);
  expect(await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).toEqual({enabled:false,dispatched:0});
  expect(await h.fixture.read('paris_repair_admissions',ids.admission)).toMatchObject({state:'expired'});
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(0);
 });

 it('keeps an active attempt reconcilable after its original approval expiry',async()=>{
  await claim();h.visible=true;await prepareParisRepair(ids.repair,71,worker(await loadSingleRepairAdmission(h.fixture.db)));
  await h.fixture.admin("update public.paris_repair_admissions set authorized_at=now()-interval '2 hour',expires_at=now()-interval '1 hour' where id=$1",[ids.admission]);
  expect((await loadSingleRepairAdmission(h.fixture.db)).state).toBe('active');
  await expect(prepareParisRepair(ids.repair,71,worker(await loadSingleRepairAdmission(h.fixture.db)))).resolves.toMatchObject({pending:true});
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).attempt_count).toBe(1);
 });

 it('pausing ordinary policy prevents further unscoped preparation and publication',async()=>{
  await h.fixture.admin("update public.paris_code_repairs set status='dispatched',attempt_count=1 where id=$1",[ids.repair]);
  await expect(prepareParisRepair(ids.repair,71)).rejects.toThrow('PARIS_AUTOPILOT_PAUSED');
  await expect(publishParisRepair(ids.repair,71)).rejects.toThrow('PARIS_AUTOPILOT_PAUSED');
  expect(h.stage).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
 });

 it.each(['prepare','publish'])('current policy ownership transfer stops normal %s even while both users remain admins',async phase=>{
  const replacement='55555555-5555-4555-8555-555555555555';
  await h.fixture.admin('insert into auth.users values($1)',[replacement]);
  await h.fixture.admin("insert into public.profiles values($1,'admin')",[replacement]);
  await h.fixture.admin('update public.paris_autopilot_policy set enabled=true where id=true');
  await h.fixture.admin("update public.paris_code_repairs set status='dispatched',attempt_count=1 where id=$1",[ids.repair]);
  vi.mocked(fetch).mockImplementation(async()=>Response.json({id:71,path:'.github/workflows/paris-code-repair.yml',event:'workflow_dispatch',head_branch:'main',status:'in_progress'}));
  await prepareParisRepair(ids.repair,71);
  const before=await h.fixture.read('paris_code_repairs',ids.repair);
  await h.fixture.admin('update public.paris_autopilot_policy set actor_id=$1 where id=true',[replacement]);
  vi.mocked(fetch).mockClear();
  await expect((phase==='prepare'?prepareParisRepair:publishParisRepair)(ids.repair,71)).rejects.toThrow('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
  await expect(h.stage.mock.calls[0][3].authorize()).rejects.toThrow('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toEqual(before);
  expect(h.stage).toHaveBeenCalledOnce();expect(fetch).not.toHaveBeenCalled();
 });

 it('retains a read-back commit after revocation, but rejects a stale checkpoint owner',async()=>{
  let a=await claim();h.visible=true;await prepareParisRepair(ids.repair,71,worker(a));a=await loadSingleRepairAdmission(h.fixture.db);
  const checkpoint={version:1,branch:'studio/owned-repair',baseSha:mainSha,headSha:'b'.repeat(40),nextTurn:2,writes:1,commits:['b'.repeat(40)],changedFiles:['lib/example.ts']};
  await revokeSingleRepair(h.fixture.db,{admissionId:a.id,reviewerId:ids.actor});
  await expect(recordOwnedRepairCheckpoint(h.fixture.db,{repairId:ids.repair,runId:71,attempt:1,checkpoint,worker:worker(a)})).resolves.toBe(true);
  expect(await h.fixture.read('paris_code_repairs',ids.repair)).toMatchObject({status:'patching',candidate:{checkpoint}});
  await expect(prepareParisRepair(ids.repair,71,worker(a))).rejects.toThrow('PARIS_ADMISSION_NOT_AUTHORIZED');
  await h.fixture.admin('update public.paris_code_repairs set workflow_run_id=72 where id=$1',[ids.repair]);
  await expect(recordOwnedRepairCheckpoint(h.fixture.db,{repairId:ids.repair,runId:71,attempt:1,checkpoint:{...checkpoint,nextTurn:3},worker:worker(a)})).rejects.toThrow('OWNERSHIP_LOST');
  expect((await h.fixture.read('paris_code_repairs',ids.repair)).candidate.checkpoint.nextTurn).toBe(2);
 });

 it('allows only the bound stopped worker to report failure after revocation',async()=>{
  let a=await claim();h.visible=true;await prepareParisRepair(ids.repair,71,worker(a));a=await loadSingleRepairAdmission(h.fixture.db);
  await revokeSingleRepair(h.fixture.db,{admissionId:a.id,reviewerId:ids.actor});
  await expect(reportParisRepairFailure(ids.repair,72,{...worker(a),runId:72})).rejects.toThrow('WORKFLOW_MISMATCH');
  expect(await reportParisRepairFailure(ids.repair,71,worker(a))).toMatchObject({recorded:true});
  h.runOverrides={status:'completed',conclusion:'failure'};
  expect(await settleSingleRepairAdmission(h.fixture.db,await loadSingleRepairAdmission(h.fixture.db),github)).toBe(true);
  expect(await h.fixture.read('paris_repair_admissions',ids.admission)).toMatchObject({state:'blocked'});
 });

 it('requires sealed exact-run completion and stops after one terminal repair',async()=>{
  let a=await claim();h.visible=true;await prepareParisRepair(ids.repair,71,worker(a));a=await loadSingleRepairAdmission(h.fixture.db);
  await h.fixture.admin("update public.paris_code_repairs set status='verified' where id=$1",[ids.repair]);
  expect(await settleSingleRepairAdmission(h.fixture.db,a,github)).toBe(false);
  const candidate={base_sha:mainSha,branch:{sha:'b'.repeat(40)},commits:['b'.repeat(40)],changed_files:['lib/example.ts','tests/unit/example.test.ts']};
  const verification:any={protectedMerge:true,protectedReviewAcceptance:{accepted:true},pullRequest:{number:123},tests:'passed',deployments:'passed',
   acceptedReleaseSha:'c'.repeat(40),exactRuntimeSha:true,runtimeVerifiedAt:new Date().toISOString(),symptom:'Independent operation passed.',
   ciEvidence:{runId:92,sha:'c'.repeat(40),conclusion:'success'},runtimeOrigins:['admin','app','www','store'].map(name=>({origin:`https://${name}.elevateforhumanity.org`,verified:true,commit:'c'.repeat(40)}))};
  verification.completionEvidence=evaluateRepairCompletion({candidate,release_sha:'c'.repeat(40)},verification,'c'.repeat(40)).evidence;
  await h.fixture.admin("update public.paris_code_repairs set candidate=$2,release_sha=$3,verification=$4 where id=$1",[ids.repair,candidate,'c'.repeat(40),verification]);
  const good=structuredClone(verification);
  verification.completionEvidence.liveVerification.passed=false;
  await h.fixture.admin('update public.paris_code_repairs set verification=$2 where id=$1',[ids.repair,verification]);
  expect(await settleSingleRepairAdmission(h.fixture.db,a,github)).toBe(false);
  await h.fixture.admin('update public.paris_code_repairs set verification=$2 where id=$1',[ids.repair,good]);
  expect(await settleSingleRepairAdmission(h.fixture.db,a,github)).toBe(true);
  expect(await h.fixture.read('paris_repair_admissions',ids.admission)).toMatchObject({state:'completed'});
  const before=await h.fixture.snapshot();vi.mocked(fetch).mockClear();
  expect(await tickParisCodeRepairs({workflowOwnedDispatch:true,workflowIdentity:monitor})).toEqual({enabled:false,dispatched:0});
  expect(await h.fixture.snapshot()).toEqual(before);expect(fetch).not.toHaveBeenCalled();
 });
});

import {afterEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const tick=vi.hoisted(()=>vi.fn());
const authorized=vi.hoisted(()=>vi.fn(async()=>true));
const deployDiagnostic=vi.hoisted(()=>vi.fn(async()=>false));
// The route now also requires the signed paris-code-repair workflow
// identity for tick/prepare/publish/failure phases (execution-lease
// hardening): model the worker identity the signed workflow presents.
const worker=vi.hoisted(()=>vi.fn(async()=>({runId:7,event:'workflow_dispatch'})));
const openhands=vi.hoisted(()=>vi.fn());
const enqueue=vi.hoisted(()=>vi.fn());
const getJob=vi.hoisted(()=>vi.fn());
const runWorker=vi.hoisted(()=>vi.fn());
const dispatchState=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/devstudio/paris-openhands-readiness',()=>({probeOpenHandsReadiness:openhands}));
vi.mock('@/lib/paris-workflow-identity',()=>({authorizeParisWorkflow:authorized,authorizeParisDeploymentAppDiagnostic:deployDiagnostic,readParisRepairWorker:worker,readParisProtectedMergeWorkflow:vi.fn(async()=>null)}));
vi.mock('@/lib/ai/runtime/code-repair',()=>({tickParisCodeRepairs:tick,prepareParisRepair:vi.fn(),publishParisRepair:vi.fn(),reportParisRepairFailure:vi.fn(),reportParisDispatchFailure:vi.fn(),diagnoseParisGitHubCredential:vi.fn(),recordParisMergeResult:vi.fn(),authorizeParisProtectedMerge:vi.fn()}));
vi.mock('@/lib/ai/runtime/repair-phase-worker',()=>({enqueueParisRepairPhase:enqueue,getParisRepairPhaseJob:getJob,runParisRepairPhaseJob:runWorker,getParisRepairDispatchState:dispatchState}));
import {POST} from '@/apps/admin/app/api/cron/paris-code-repair/route';
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();tick.mockReset();openhands.mockReset();authorized.mockReset();authorized.mockResolvedValue(true);deployDiagnostic.mockReset();deployDiagnostic.mockResolvedValue(false);worker.mockReset();worker.mockResolvedValue({runId:7,event:'workflow_dispatch'});enqueue.mockReset();getJob.mockReset();runWorker.mockReset();dispatchState.mockReset();dispatchState.mockResolvedValue({status:'dispatched',workflow_run_id:null,error_code:null});});
it('returns an actionable safe credential code to the trusted monitor',async()=>{
 vi.spyOn(console,'error').mockImplementation(()=>{});tick.mockRejectedValue(Error('PARIS_GITHUB_HTTP_401'));
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({phase:'tick'})}));expect(response.status).toBe(502);expect(await response.json()).toMatchObject({errorCode:'PARIS_GITHUB_HTTP_401'});
});
it('never returns arbitrary internal error content in the monitor response',async()=>{
 vi.spyOn(console,'error').mockImplementation(()=>{});tick.mockRejectedValue(Error('PARIS_PRIVATE_SECRET_VALUE'));
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({phase:'tick'})}));expect(await response.text()).not.toContain('PARIS_PRIVATE_SECRET_VALUE');
});

it('rejects missing or invalid signed identity without executing a repair',async()=>{
 authorized.mockResolvedValue(false);tick.mockReset();
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',body:JSON.stringify({phase:'tick'})}));
 expect(response.status).toBe(401);expect(tick).not.toHaveBeenCalled();
});

it('requires temporary authorization for repair writes after checking signed identity',async()=>{
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(400);expect(await response.json()).toMatchObject({errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'});
});

it('enqueues prepare, drives the durable worker once inside the workflow token context, and returns the advanced turn',async()=>{
 getJob.mockResolvedValueOnce(null);
 enqueue.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:null,idempotency_key:'paris-repair:00000000-0000-4000-8000-000000000001:prepare:7'});
 const {currentWorkflowGitHubToken}=await import('@/lib/devstudio/workflow-github-context');
 runWorker.mockImplementationOnce(async()=>{
  expect(currentWorkflowGitHubToken()).toBe('temporary-workflow-token-123456');
  return {claimed:true,status:'pending',turn:1,jobId:'job-1'};
 });
 getJob.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:{nextTurn:1},idempotency_key:'paris-repair:00000000-0000-4000-8000-000000000001:prepare:7'});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(202);
 expect(await response.json()).toMatchObject({pending:true,queued:true,jobId:'job-1',status:'queued',turn:1});
 expect(enqueue).toHaveBeenCalledWith({repairId:'00000000-0000-4000-8000-000000000001',phase:'prepare',runId:7});
 expect(runWorker).toHaveBeenCalledOnce();
 expect(currentWorkflowGitHubToken()).toBeUndefined();
});

it('returns the workflow 503 deferral when the driven turn requeues on unavailable inference',async()=>{
 getJob.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:{nextTurn:2},last_error:null});
 runWorker.mockResolvedValueOnce({claimed:true,status:'requeued',errorCode:'PARIS_REPAIR_PHASE_RESUMABLE',attemptCount:1,resumable:true,jobId:'job-1'});
 getJob.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:{nextTurn:2},last_error:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(503);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',jobId:'job-1'});
});

it('runs the durable worker only inside an authenticated work request',async()=>{
 const {currentWorkflowGitHubToken}=await import('@/lib/devstudio/workflow-github-context');
 runWorker.mockImplementationOnce(async()=>{
  expect(currentWorkflowGitHubToken()).toBe('temporary-workflow-token-123456');
  return {claimed:true,status:'pending',turn:1};
 });
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'work',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(200);expect(await response.json()).toMatchObject({claimed:true,status:'pending',turn:1});
 expect(currentWorkflowGitHubToken()).toBeUndefined();
});

it('deploy-admin OIDC cannot call PARIS tick, prepare or publish operations',async()=>{
 authorized.mockResolvedValue(false);
 deployDiagnostic.mockResolvedValue(true);
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{
  method:'POST',headers:{authorization:'Bearer deploy-only'},body:JSON.stringify({phase:'tick'}),
 }));
 expect(response.status).toBe(401);
 expect(tick).not.toHaveBeenCalled();
});

it('returns the retired-provider receipt without ticking or starting a repair',async()=>{
 openhands.mockResolvedValueOnce({verified:false,status:'retired',retired:true,credentialRead:false,providerRequestMade:false,agentStarted:false});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{
  method:'POST',headers:{authorization:'Bearer signed-workflow','x-paris-github-token':'ignored-override'},body:JSON.stringify({phase:'openhands-auth-diagnostic'}),
 }));
 expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('no-store');
 expect(await response.json()).toMatchObject({verified:false,status:'retired',retired:true,credentialRead:false,providerRequestMade:false,agentStarted:false});
 expect(openhands).toHaveBeenCalledOnce();expect(tick).not.toHaveBeenCalled();
});

it.each(['anonymous','deployment-only'])('rejects %s OpenHands diagnostics before reading configuration',async identity=>{
 authorized.mockResolvedValue(false);deployDiagnostic.mockResolvedValue(identity==='deployment-only');
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{
  method:'POST',body:JSON.stringify({phase:'openhands-auth-diagnostic'}),
 }));
 expect(response.status).toBe(401);expect(openhands).not.toHaveBeenCalled();expect(tick).not.toHaveBeenCalled();
});

it('refuses prepare for a blocked repair before creating any phase job',async()=>{
 getJob.mockResolvedValueOnce(null);
 dispatchState.mockResolvedValueOnce({status:'blocked',workflow_run_id:null,error_code:'REPAIR_DISPATCH_FAILED_UNCONFIRMED'});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(409);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_REPAIR_NOT_DISPATCHABLE',repairStatus:'blocked',repairErrorCode:'REPAIR_DISPATCH_FAILED_UNCONFIRMED'});
 expect(enqueue).not.toHaveBeenCalled();
 expect(runWorker).not.toHaveBeenCalled();
});

it('refuses prepare when the repair row no longer exists',async()=>{
 getJob.mockResolvedValueOnce(null);
 dispatchState.mockResolvedValueOnce(null);
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(409);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_REPAIR_NOT_DISPATCHABLE',repairStatus:null,repairErrorCode:null});
 expect(enqueue).not.toHaveBeenCalled();
});

it('admits prepare for a queued repair instead of refusing it',async()=>{
 // Run 51683679479's repair sat 'queued': the handler admits it through
 // the guarded dispatch transition, so the route must stage the phase
 // job and drive the worker rather than refuse the dispatch.
 getJob.mockResolvedValueOnce(null);
 dispatchState.mockResolvedValueOnce({status:'queued',workflow_run_id:null,error_code:null});
 enqueue.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:null,idempotency_key:'paris-repair:00000000-0000-4000-8000-000000000001:prepare:7'});
 runWorker.mockResolvedValueOnce({claimed:true,status:'pending',turn:0,jobId:'job-1'});
 getJob.mockResolvedValueOnce({id:'job-1',status:'queued',checkpoint:{nextTurn:0},idempotency_key:'paris-repair:00000000-0000-4000-8000-000000000001:prepare:7'});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(202);
 expect(await response.json()).toMatchObject({pending:true,jobId:'job-1'});
 expect(enqueue).toHaveBeenCalledWith({repairId:'00000000-0000-4000-8000-000000000001',phase:'prepare',runId:7});
 expect(runWorker).toHaveBeenCalledOnce();
});

it('identity fence refusals carry a classified code',async()=>{
 worker.mockResolvedValueOnce(null);
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(403);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_WORKFLOW_IDENTITY_REQUIRED'});
});

it('unauthorized callers receive a classified code',async()=>{
 authorized.mockResolvedValue(false);
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',body:JSON.stringify({phase:'tick'})}));
 expect(response.status).toBe(401);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_WORKFLOW_UNAUTHORIZED'});
});

it('forwards the callers run id to the durable worker on the work phase',async()=>{
 runWorker.mockResolvedValueOnce({claimed:false});
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'work',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(200);
 expect(runWorker).toHaveBeenCalledWith(expect.objectContaining({repairId:'00000000-0000-4000-8000-000000000001',runId:7}));
});

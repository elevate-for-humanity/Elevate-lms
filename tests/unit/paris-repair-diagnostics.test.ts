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
const drive=vi.hoisted(()=>vi.fn());
const activeRepairs=vi.hoisted(()=>vi.fn(async()=>[]));
vi.mock('@/lib/devstudio/paris-retired-provider-readiness',()=>({probeRetiredProviderReadiness:openhands}));
vi.mock('@/lib/paris-workflow-identity',()=>({authorizeParisWorkflow:authorized,authorizeParisDeploymentAppDiagnostic:deployDiagnostic,readParisRepairWorker:worker,readParisProtectedMergeWorkflow:vi.fn(async()=>null)}));
vi.mock('@/lib/ai/runtime/code-repair',()=>({tickParisCodeRepairs:tick,prepareParisRepair:vi.fn(),publishParisRepair:vi.fn(),reportParisRepairFailure:vi.fn(),reportParisDispatchFailure:vi.fn(),diagnoseParisGitHubCredential:vi.fn(),recordParisMergeResult:vi.fn(),authorizeParisProtectedMerge:vi.fn(),findActiveParisInProcessRepairs:activeRepairs}));
vi.mock('@/lib/ai/runtime/repair-phase-worker',()=>({enqueueParisRepairPhase:enqueue,getParisRepairPhaseJob:getJob,runParisRepairPhaseJob:runWorker,getParisRepairDispatchState:dispatchState,driveParisRepairExecution:drive}));
import {POST} from '@/apps/admin/app/api/cron/paris-code-repair/route';
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();tick.mockReset();openhands.mockReset();authorized.mockReset();authorized.mockResolvedValue(true);deployDiagnostic.mockReset();deployDiagnostic.mockResolvedValue(false);worker.mockReset();worker.mockResolvedValue({runId:7,event:'workflow_dispatch'});enqueue.mockReset();getJob.mockReset();runWorker.mockReset();dispatchState.mockReset();dispatchState.mockResolvedValue({status:'dispatched',workflow_run_id:null,error_code:null});});
it('returns an actionable safe credential code to the trusted monitor',async()=>{
 vi.spyOn(console,'error').mockImplementation(()=>{});tick.mockRejectedValue(Error('PARIS_GITHUB_HTTP_401'));
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({phase:'tick'})}));expect(response.status).toBe(502);expect(await response.json()).toMatchObject({errorCode:'PARIS_GITHUB_HTTP_401'});
});

it('uses the monitor token only for the claim, never for preparation or continuation writes',async()=>{
 const {currentWorkflowGitHubToken}=await import('@/lib/devstudio/workflow-github-context');
 tick.mockImplementationOnce(async()=>{
  expect(currentWorkflowGitHubToken()).toBe('temporary-read-only-monitor-token');
  return {enabled:true,inProcess:true,repairId:'00000000-0000-4000-8000-000000000001',runId:9000000000027};
 });
 runWorker.mockImplementationOnce(async()=>{
  expect(currentWorkflowGitHubToken()).toBeUndefined();
  return {claimed:true,status:'pending'};
 });
 drive.mockImplementationOnce(async()=>{
  expect(currentWorkflowGitHubToken()).toBeUndefined();
  return {status:'pending'};
 });
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{
  method:'POST',headers:{authorization:'Bearer signed-monitor','x-paris-github-token':'temporary-read-only-monitor-token'},body:JSON.stringify({phase:'tick'}),
 }));
 expect(response.status).toBe(200);
 expect(await response.json()).toMatchObject({repairPhase:{claimed:true,status:'pending'},inProcess:{status:'pending'}});
 expect(currentWorkflowGitHubToken()).toBeUndefined();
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

it('refuses the retired prepare phase by name instead of requiring workflow authorization for it',async()=>{
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(410);expect(await response.json()).toMatchObject({errorCode:'PARIS_OLD_HANDOFF_RETIRED'});
 expect(enqueue).not.toHaveBeenCalled();expect(runWorker).not.toHaveBeenCalled();
});

it('refuses the retired prepare phase even with a full workflow token, creating no phase job',async()=>{
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(410);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_OLD_HANDOFF_RETIRED'});
 expect(enqueue).not.toHaveBeenCalled();
 expect(runWorker).not.toHaveBeenCalled();
});

it.each(['publish','failure','dispatch-failure','repair-status'])('refuses the retired %s phase by name',async phase=>{
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer test-only','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase,repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(410);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_OLD_HANDOFF_RETIRED'});
 expect(enqueue).not.toHaveBeenCalled();
 expect(runWorker).not.toHaveBeenCalled();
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
  method:'POST',headers:{authorization:'Bearer signed-workflow','x-paris-github-token':'ignored-override'},body:JSON.stringify({phase:'own-engine-auth-diagnostic'}),
 }));
 expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('no-store');
 expect(await response.json()).toMatchObject({verified:false,status:'retired',retired:true,credentialRead:false,providerRequestMade:false,agentStarted:false});
 expect(openhands).toHaveBeenCalledOnce();expect(tick).not.toHaveBeenCalled();
});

it.each(['anonymous','deployment-only'])('rejects %s OwnEngine diagnostics before reading configuration',async identity=>{
 authorized.mockResolvedValue(false);deployDiagnostic.mockResolvedValue(identity==='deployment-only');
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{
  method:'POST',body:JSON.stringify({phase:'own-engine-auth-diagnostic'}),
 }));
 expect(response.status).toBe(401);expect(openhands).not.toHaveBeenCalled();expect(tick).not.toHaveBeenCalled();
});

it('refuses the retired prepare phase whatever the repair state — blocked rows are never read for it',async()=>{
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>','x-paris-github-token':'temporary-workflow-token-123456'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(410);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_OLD_HANDOFF_RETIRED'});
 expect(dispatchState).not.toHaveBeenCalled();
 expect(enqueue).not.toHaveBeenCalled();
 expect(runWorker).not.toHaveBeenCalled();
});

it('the retirement refusal precedes the identity fence: a retired phase is refused by name, not fenced',async()=>{
 worker.mockResolvedValueOnce(null);
 const response=await POST(new NextRequest('https://admin.example/api/cron/paris-code-repair',{method:'POST',headers:{authorization:'Bearer <redacted>'},body:JSON.stringify({phase:'prepare',repairId:'00000000-0000-4000-8000-000000000001',runId:7})}));
 expect(response.status).toBe(410);
 expect(await response.json()).toMatchObject({errorCode:'PARIS_OLD_HANDOFF_RETIRED'});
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

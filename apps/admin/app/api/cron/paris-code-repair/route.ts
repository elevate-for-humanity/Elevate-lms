import {withWorkflowGitHubToken} from '@/lib/devstudio/workflow-github-context';
import {describeParisPhaseFailure} from '@/lib/devstudio/paris-phase-error.mjs';
import {getGitHubAppToken} from '@/lib/devstudio/github-app-token';
import {probeOpenHandsReadiness} from '@/lib/devstudio/paris-openhands-readiness';
import {readParisRepairWorker,authorizeParisWorkflow,authorizeParisDeploymentAppDiagnostic,readParisProtectedMergeWorkflow} from '@/lib/paris-workflow-identity';
import {NextRequest,NextResponse} from 'next/server';
import {isAuthorizedCronRequest} from '@/lib/server/cron-auth';
import {reportParisRepairFailure,tickParisCodeRepairs,reportParisDispatchFailure,diagnoseParisGitHubCredential,recordParisMergeResult,authorizeParisProtectedMerge,findActiveParisInProcessRepairs} from '@/lib/ai/runtime/code-repair';
import {REPAIR_PHASE_LEASE_MS,repairDispatchRefusal} from '@/lib/ai/runtime/repair-phase-queue.mjs';
import {driveParisRepairExecution,enqueueParisRepairPhase,getParisRepairDispatchState,getParisRepairPhaseJob,runParisRepairPhaseJob} from '@/lib/ai/runtime/repair-phase-worker';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const repairIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function POST(request:NextRequest){
 const authorization=request.headers.get('authorization');
 const repairAuthority=await authorizeParisWorkflow(authorization);
 const deploymentDiagnosticOnly=!repairAuthority && await authorizeParisDeploymentAppDiagnostic(authorization);
 // Platform identity (owner order, Dec 26, 2026 — PARIS calls its own
 // engine): the platform's own scheduler credential, the same
 // CRON_SECRET identity every other /api/cron route accepts, is
 // authorized for the engine phases 'tick' and 'work' ONLY, so the
 // engine takes its orders from the platform itself instead of from a
 // GitHub workflow middleman. Every report-back and merge phase
 // (prepare/publish/failure/dispatch-failure/merge-*) still requires
 // the signed workflow identity, unchanged.
 const platformScheduler=!repairAuthority&&!deploymentDiagnosticOnly&&isAuthorizedCronRequest(request);
 if(!repairAuthority && !deploymentDiagnosticOnly && !platformScheduler)return NextResponse.json({error:'Unauthorized',errorCode:'PARIS_WORKFLOW_UNAUTHORIZED'},{status:401});
 const body=await request.json().catch(()=>null);
 if(!body || typeof body!=='object' || Array.isArray(body) || typeof body.phase!=='string')return NextResponse.json({error:'A JSON object with a phase is required'},{status:400});
 if(deploymentDiagnosticOnly && !['app-auth-diagnostic','auth-diagnostic'].includes(body.phase))return NextResponse.json({error:'Unauthorized',errorCode:'PARIS_WORKFLOW_UNAUTHORIZED'},{status:401});
 if(platformScheduler && !['tick','work'].includes(body.phase))return NextResponse.json({error:'Platform identity is authorized for the PARIS engine phases only',errorCode:'PARIS_PLATFORM_PHASE_FORBIDDEN'},{status:403});
 try{
  if(body.phase==='openhands-auth-diagnostic'){
   // Compatibility receipt proves retirement on this exact revision without
   // reading credentials, contacting the provider or changing repair records.
   return NextResponse.json(await probeOpenHandsReadiness(),{headers:{'Cache-Control':'no-store'}});
  }
  if(body.phase==='app-auth-diagnostic'){
   // Deliberately ignore X-Paris-GitHub-Token: this phase proves the runtime App.
   const token=await getGitHubAppToken();
   if(!token)return NextResponse.json({errorCode:'GITHUB_APP_NOT_CONFIGURED'},{status:503});
   const headers={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
   return NextResponse.json({...await diagnoseParisGitHubCredential(headers),credentialSource:'github-app-installation',writeAuthority:'not_exercised'},{headers:{'Cache-Control':'no-store'}});
  }
  if(body.phase==='auth-diagnostic'){
   const diagnostic=async()=>NextResponse.json({...await diagnoseParisGitHubCredential(),workflowAuthorization:'temporary-job-v1',plannerContinuation:'durable-turn-v1'},{headers:{'Cache-Control':'no-store'}});
   const token=request.headers.get('x-paris-github-token');
   return token?await withWorkflowGitHubToken(token,diagnostic):await diagnostic();
  }
  if (!platformScheduler && ['tick','dispatch-failure','prepare','publish','failure'].includes(body.phase)) {
   const worker = await readParisRepairWorker(authorization);
   const execution = ['prepare','publish','failure'].includes(body.phase);
   if (!worker || (execution && (worker.event !== 'workflow_dispatch' || worker.runId !== body.runId))) {
    return NextResponse.json({error:'Signed repair workflow identity required.',errorCode:'PARIS_WORKFLOW_IDENTITY_REQUIRED'},{status:403});
   }
  }
  if(body.phase==='dispatch-failure'){
   // Only the signed workflow monitor can report an unconfirmed dispatch.
   // No attempt counters are reset, and no replacement dispatch is issued.
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.'},{status:400});
   if((typeof body.repairId!=='string'||!repairIdPattern.test(body.repairId)))return NextResponse.json({error:'Repair ID required'},{status:400});
   return await withWorkflowGitHubToken(token,async()=>NextResponse.json(await reportParisDispatchFailure(body.repairId,body.revision)));
  }
  if(body.phase==='tick'){
   const token=request.headers.get('x-paris-github-token');
   const runTick=async()=>{
    const result=await tickParisCodeRepairs(platformScheduler?{platformOwned:true}:{workflowOwnedDispatch:true});
    const repairPhase=await runParisRepairPhaseJob({
     workerId:`tick:${Date.now()}`,
     now:Date.now(),
     leaseMs:REPAIR_PHASE_LEASE_MS,
    });
    return {result,repairPhase};
   };
   const {result,repairPhase}=token?await withWorkflowGitHubToken(token,runTick):await runTick();
   // In-process execution (owner order, Dec 26, 2026): PARIS is the
   // worker. When the tick claimed a priority repair into a platform
   // in-process run — or one is still active from an earlier tick —
   // drive it here, inside this service, deliberately OUTSIDE the
   // workflow token context above so every GitHub call the engine
   // makes runs on the PARIS GitHub App credential. No workflow
   // dispatch, no runner: claim to execution stays in-platform, and
   // the drive resumes from the durable checkpoints on later ticks.
   let inProcess=null;
   try{
    const actives=(result as any)?.inProcess
     ? [{repairId:(result as any).repairId,runId:(result as any).runId}]
     : await findActiveParisInProcessRepairs(3);
    const drives=[];
    for(const active of actives){
     drives.push({repairId:active.repairId,runId:active.runId,result:await driveParisRepairExecution({repairId:active.repairId,runId:active.runId,budgetMs:120000})});
    }
    inProcess=drives.length===1?drives[0].result:{drives};
   }catch(error){
    inProcess={status:'drive-error',errorCode:String((error as Error)?.message??'DRIVE_FAILED').slice(0,160)};
   }
   return NextResponse.json({...result,repairPhase,inProcess});
  }
  if(body.phase==='work'){
   if(platformScheduler){
    // The platform driving its own engine: no workflow token exists
    // or is wanted here — the engine's GitHub calls resolve to the
    // PARIS GitHub App credential, the authority code already lands
    // with. One durable phase job advances per call, as designed.
    const repairId=typeof body.repairId==='string'&&repairIdPattern.test(body.repairId)?body.repairId:undefined;
    return NextResponse.json(await runParisRepairPhaseJob({
     workerId:`platform:${Date.now()}`,
     now:Date.now(),
     leaseMs:REPAIR_PHASE_LEASE_MS,
     repairId,
     runId:Number.isSafeInteger(body.runId)?body.runId:undefined,
    }));
   }
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.',errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'},{status:400});
   const repairId=typeof body.repairId==='string'&&repairIdPattern.test(body.repairId)?body.repairId:undefined;
   return await withWorkflowGitHubToken(token,async()=>NextResponse.json(await runParisRepairPhaseJob({
    workerId:`workflow:${Number.isSafeInteger(body.runId)?body.runId:'manual'}:${Date.now()}`,
    now:Date.now(),
    leaseMs:REPAIR_PHASE_LEASE_MS,
    repairId,
    runId:Number.isSafeInteger(body.runId)?body.runId:undefined,
   })));
  }
  if(body.phase==='repair-status'){
   if(typeof body.repairId!=='string'||!repairIdPattern.test(body.repairId))return NextResponse.json({error:'Repair ID required'},{status:400});
   const phase=body.repairPhase==='publish'?'publish':'prepare';
   const job=await getParisRepairPhaseJob({repairId:body.repairId,phase,runId:Number.isSafeInteger(body.runId)?body.runId:null});
   return NextResponse.json({job},{status:job?200:404});
  }
  if((typeof body.repairId!=='string'||!repairIdPattern.test(body.repairId))||(!Number.isSafeInteger(body.runId)||body.runId<1))return NextResponse.json({error:'Repair and workflow run required'},{status:400});
  if(body.phase==='prepare'||body.phase==='publish'){
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.',errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'},{status:400});
   const phase=body.phase;
   let job=await getParisRepairPhaseJob({repairId:body.repairId,phase,runId:body.runId});
   if(!job){
    // A fresh phase job for this run may only be created when the repair
    // row can actually be claimed by this run. Enqueueing first and
    // letting the handler discover an unclaimable row (e.g. 'blocked'
    // after an unconfirmed dispatch) burned the job and reported only
    // the generic phase failure; the row re-enters execution solely
    // through the monitor's guarded transitions, so refuse here —
    // before any job exists — with the row's classified state.
    const state=await getParisRepairDispatchState({repairId:body.repairId});
    const refusal=repairDispatchRefusal(state,phase,body.runId);
    if(refusal)return NextResponse.json({error:'PARIS repair is not dispatchable in its current state; no phase job was created.',...refusal},{status:409});
    job=await enqueueParisRepairPhase({repairId:body.repairId,phase,runId:body.runId});
   }
   if(job.status==='completed')return NextResponse.json(job.result??{},{status:200});
   if(job.status==='dead_letter'||job.status==='failed')
    return NextResponse.json({error:'PARIS repair phase failed; see the protected execution log.',errorCode:job.status==='dead_letter'?'PARIS_REPAIR_PHASE_DEAD_LETTER':(job.error_code??'PARIS_REPAIR_PHASE_FAILED'),jobId:job.id,status:job.status},{status:502});
   // The signed phase request is the durable job's executor: each request
   // advances exactly one planner turn and reports the job's fresh
   // checkpoint (the durable-turn-v1 contract the workflow's continuation
   // loop is built on). Enqueue-only left the checkpoint at turn 0 for the
   // whole prepare run — no other executor runs at prepare cadence — so
   // the workflow read the static turn as an endless replan and burned its
   // bounded continuation budget in seconds, and the phase job was only
   // claimed by a later tick, after the workflow run (and with it the
   // handler's run authority) had already ended. The durable queue still
   // owns leases, checkpoints and dead-lettering; this request drives it.
   const enqueuedJobId=job.id;
   const drive=async()=>{
    const outcome=await runParisRepairPhaseJob({
     workerId:`workflow:${body.runId}:${Date.now()}`,
     now:Date.now(),
     leaseMs:REPAIR_PHASE_LEASE_MS,
     repairId:body.repairId,
     runId:body.runId,
    });
    const fresh=await getParisRepairPhaseJob({repairId:body.repairId,phase,runId:body.runId});
    if(fresh?.status==='completed')return NextResponse.json(fresh.result??{},{status:200});
    if(fresh?.status==='dead_letter'||fresh?.status==='failed')
     return NextResponse.json({error:'PARIS repair phase failed; see the protected execution log.',errorCode:fresh.status==='dead_letter'?'PARIS_REPAIR_PHASE_DEAD_LETTER':(fresh.error_code??'PARIS_REPAIR_PHASE_FAILED'),jobId:fresh.id,status:fresh.status},{status:502});
    // A resumable deferral keeps the workflow's 503 contract: it waits and
    // retries without spending a continuation. Only deferrals recorded on
    // this exact job by this drive qualify.
    if(outcome?.status==='requeued'&&outcome.jobId===enqueuedJobId){
     const recorded=String(fresh?.last_error??'');
     if(recorded.includes('PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET'))
      return NextResponse.json({error:'PARIS repair phase deferred; checkpoint preserved.',errorCode:'PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET',jobId:enqueuedJobId},{status:503});
     if(recorded.includes('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE')||recorded.includes('PARIS_INFERENCE_CONTINUATION_CLOSED'))
      return NextResponse.json({error:'PARIS repair phase deferred; checkpoint preserved.',errorCode:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',jobId:enqueuedJobId},{status:503});
    }
    return NextResponse.json({pending:true,queued:true,turn:fresh?.checkpoint?.nextTurn??0,jobId:fresh?.id??enqueuedJobId,status:fresh?.status??'queued'},{status:202});
   };
   return await withWorkflowGitHubToken(token,drive);
  }
  if(body.phase==='failure'){return NextResponse.json(await reportParisRepairFailure(body.repairId,body.runId));}
  const mergeIdentity=body.phase==='merge-authorize'||body.phase==='merge-result'
   ?await readParisProtectedMergeWorkflow(authorization):null;
  if((body.phase==='merge-authorize'||body.phase==='merge-result')&&mergeIdentity?.runId!==body.runId)
   return NextResponse.json({error:'Unauthorized merge workflow identity'},{status:401});
  if(body.phase==='merge-authorize'&&mergeIdentity){
   // The signed protected-merge workflow must not trust its own inputs. It
   // proves the PR and head it was asked to merge match the durable repair
   // record before approving or merging anything.
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.',errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'},{status:400});
   if((typeof body.repairId!=='string'||!repairIdPattern.test(body.repairId)))return NextResponse.json({error:'Repair ID required'},{status:400});
   const prNumber=Number(body.prNumber);
   if(!Number.isInteger(prNumber)||prNumber<1)return NextResponse.json({error:'Pull request number required'},{status:400});
   if(!/^[a-f0-9]{40}$/.test(body.expectedHeadSha??''))return NextResponse.json({error:'Expected head SHA required'},{status:400});
   return await withWorkflowGitHubToken(token,async()=>NextResponse.json(await authorizeParisProtectedMerge(body.repairId,prNumber,body.expectedHeadSha,mergeIdentity,
    typeof body.nonce==='string'?body.nonce:'',body.checkOnly===true)));
  }
  if(body.phase==='merge-result'&&mergeIdentity){
   // The signed protected-merge workflow reports its outcome. A merge failure is
   // recorded for the reconciler but never blocks the durable repair receipt.
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.',errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'},{status:400});
   if((typeof body.repairId!=='string'||!repairIdPattern.test(body.repairId)))return NextResponse.json({error:'Repair ID required'},{status:400});
   if((!Number.isSafeInteger(body.runId)||body.runId<1))return NextResponse.json({error:'Workflow run required'},{status:400});
   const prNumber=Number(body.prNumber);
   if(!Number.isSafeInteger(prNumber)||prNumber<1||!/^[a-f0-9]{40}$/.test(body.expectedHeadSha??''))
    return NextResponse.json({error:'Exact pull request and head required'}, {status:400});
   if(!Number.isSafeInteger(body.ledgerRevision)||body.ledgerRevision<0||typeof body.nonce!=='string')
    return NextResponse.json({error:'Exact ledger revision and merge reservation required'},{status:400});
   return await withWorkflowGitHubToken(token,async()=>NextResponse.json(await recordParisMergeResult(body.repairId,{
    merged:body.merged===true,prNumber,expectedHeadSha:body.expectedHeadSha,ciIntent:body.ciIntent===true,
    mergeCommitSha:typeof body.mergeCommitSha==='string'?body.mergeCommitSha:null,
    reason:typeof body.reason==='string'?body.reason:null,
    reasons:Array.isArray(body.reasons)?body.reasons.slice(0,8).map(String):undefined,
    identity:mergeIdentity,nonce:body.nonce,ledgerRevision:body.ledgerRevision,
   })));
  }
  return NextResponse.json({error:'Unsupported phase'},{status:400});
 }catch(error){
  const failure=describeParisPhaseFailure(error);
  // Preserve the redacted diagnostic in the protected execution log. The
  // workflow only ever sees the allow-listed code, so this log line is the one
  // place an unattributed HTTP 502 can be traced to its real cause.
  console.error('[PARIS] repair phase failed',failure.errorCode,failure.diagnostic,failure.cause??'');
  return NextResponse.json({error:'PARIS repair phase failed; see the protected execution log.',errorCode:failure.errorCode},{status:failure.status});
 }

}

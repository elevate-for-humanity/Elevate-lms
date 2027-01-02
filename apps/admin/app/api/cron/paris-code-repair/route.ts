import {withWorkflowGitHubToken} from '@/lib/devstudio/workflow-github-context';
import {describeParisPhaseFailure} from '@/lib/devstudio/paris-phase-error.mjs';
import {getGitHubAppToken} from '@/lib/devstudio/github-app-token';
import {probeRetiredProviderReadiness} from '@/lib/devstudio/paris-retired-provider-readiness';
import {readParisRepairWorker,authorizeParisWorkflow,authorizeParisDeploymentAppDiagnostic,readParisProtectedMergeWorkflow} from '@/lib/paris-workflow-identity';
import {NextRequest,NextResponse} from 'next/server';
import {isAuthorizedCronRequest} from '@/lib/server/cron-auth';
import {tickParisCodeRepairs,diagnoseParisGitHubCredential,recordParisMergeResult,authorizeParisProtectedMerge,findActiveParisInProcessRepairs,settleParisDriveError} from '@/lib/ai/runtime/code-repair';
import {REPAIR_PHASE_LEASE_MS} from '@/lib/ai/runtime/repair-phase-queue.mjs';
import {driveParisRepairExecution,runParisRepairPhaseJob} from '@/lib/ai/runtime/repair-phase-worker';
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
 // GitHub workflow middleman. The old handoff phases
 // (prepare/publish/failure/dispatch-failure/repair-status) were
 // RETIRED on Dec 26, 2026 (owner directive): no route phase dispatches
 // a repair to an outside runner or waits for its confirmation. The
 // protected-merge phases (merge-*) still require the signed workflow
 // identity, unchanged — that workflow is the landing machinery, not
 // a repair handoff.
 const platformScheduler=!repairAuthority&&!deploymentDiagnosticOnly&&isAuthorizedCronRequest(request);
 if(!repairAuthority && !deploymentDiagnosticOnly && !platformScheduler)return NextResponse.json({error:'Unauthorized',errorCode:'PARIS_WORKFLOW_UNAUTHORIZED'},{status:401});
 const body=await request.json().catch(()=>null);
 if(!body || typeof body!=='object' || Array.isArray(body) || typeof body.phase!=='string')return NextResponse.json({error:'A JSON object with a phase is required'},{status:400});
 if(deploymentDiagnosticOnly && !['app-auth-diagnostic','auth-diagnostic'].includes(body.phase))return NextResponse.json({error:'Unauthorized',errorCode:'PARIS_WORKFLOW_UNAUTHORIZED'},{status:401});
 if(platformScheduler && !['tick','work'].includes(body.phase))return NextResponse.json({error:'Platform identity is authorized for the PARIS engine phases only',errorCode:'PARIS_PLATFORM_PHASE_FORBIDDEN'},{status:403});
 try{
  if(body.phase==='own-engine-auth-diagnostic'){
   // Compatibility receipt proves retirement on this exact revision without
   // reading credentials, contacting the provider or changing repair records.
   return NextResponse.json(await probeRetiredProviderReadiness(),{headers:{'Cache-Control':'no-store'}});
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
  if (!platformScheduler && body.phase==='tick') {
   const worker = await readParisRepairWorker(authorization);
   if (!worker) {
    return NextResponse.json({error:'Signed repair workflow identity required.',errorCode:'PARIS_WORKFLOW_IDENTITY_REQUIRED'},{status:403});
   }
  }
  if(['dispatch-failure','prepare','publish','failure','repair-status'].includes(body.phase)){
   // OLD HANDOFF RETIRED (Dec 26, 2026): these phases existed so an
   // outside workflow runner could receive a repair, report phase
   // progress, or report an unconfirmed dispatch. Repairs now move
   // only through the in-process claim (tick/work under platform
   // identity). The phases are refused by name, never routed.
   return NextResponse.json({error:'This PARIS phase belonged to the retired workflow handoff and no longer executes repairs.',errorCode:'PARIS_OLD_HANDOFF_RETIRED'},{status:410});
  }
  if(body.phase==='tick'){
   const tickStartedAt=Date.now();
   const token=request.headers.get('x-paris-github-token');
   const runTick=async()=>tickParisCodeRepairs(platformScheduler?{platformOwned:true}:{workflowOwnedDispatch:true});
   const result=token?await withWorkflowGitHubToken(token,runTick):await runTick();
   // The monitor token has Contents: read. It authenticates the claim only;
   // preparation creates branches and must resolve PARIS's own App token.
   // Keep this first worker call outside the temporary credential scope,
   // just like the continuation drive below.
   const repairPhase=await runParisRepairPhaseJob({
     workerId:`tick:${Date.now()}`,
     now:Date.now(),
     leaseMs:REPAIR_PHASE_LEASE_MS,
   });
   // In-process execution (owner order, Dec 26, 2026): PARIS is the
   // worker. When the tick claimed a priority repair into a platform
   // in-process run — or one is still active from an earlier tick —
   // drive it here, inside this service, deliberately OUTSIDE the
   // workflow token context above so every GitHub call the engine
   // makes runs on the PARIS GitHub App credential. No workflow
   // dispatch, no runner: claim to execution stays in-platform, and
   // the drive resumes from the durable checkpoints on later ticks.
   let inProcess=null;
   // The workflow caller allows 120s end to end for a tick
   // (PARIS_TICK_TIMEOUT_SECONDS). The claim pass and the phase job
   // above run first, so the drives share ONE deadline set inside
   // that window instead of each taking a fresh 120s budget: three
   // sequential 120s drives overran the caller's window on every
   // tick, the caller timed out and reported the monitor as failed
   // while the service was still mid-drive, and the abandoned
   // drives left runs unsettled. A repair whose slice does not fit
   // is deferred by name and resumes from its durable checkpoint on
   // the next tick, which is how the drive is designed to continue.
   const DRIVE_DEADLINE_MS=100000;
   const MIN_DRIVE_SLICE_MS=20000;
   const drives=[];
   const deferred=[];
   try{
    // When the tick claimed several repairs this round (cap > 1),
    // drive every active up to the drive cap, not only the first
    // claim: the inventory read covers the just-claimed rows because
    // the claim already moved them into an active status.
    const multiClaim=Array.isArray((result as any)?.claimedRepairIds)&&(result as any).claimedRepairIds.length>1;
    const actives=(result as any)?.inProcess&&!multiClaim
     ? [{repairId:(result as any).repairId,runId:(result as any).runId}]
     : await findActiveParisInProcessRepairs(3);
    for(const active of actives){
     const remainingMs=DRIVE_DEADLINE_MS-(Date.now()-tickStartedAt);
     if(remainingMs<MIN_DRIVE_SLICE_MS){deferred.push({repairId:active.repairId,runId:active.runId});continue;}
     try{
      const driven=await driveParisRepairExecution({repairId:active.repairId,runId:active.runId,budgetMs:remainingMs});
      drives.push({repairId:active.repairId,runId:active.runId,result:driven});
     }catch(error){
      // An errored drive releases its slot in the same tick (Dec 30,
      // 2026): the row is settled to 'blocked' with the drive's
      // error code via settleParisDriveError, and the drive is
      // reported BY NAME. Before this, the catch below formatted
      // the error and touched nothing — the row kept its active
      // status, the run stayed open, and the same repair was
      // re-driven into the same throw on every later tick while
      // its slot stayed held. One bad drive also no longer aborts
      // the remaining actives' drives.
      const errorCode=String((error as Error)?.message??'DRIVE_FAILED').slice(0,160);
      const settled=await settleParisDriveError({repairId:active.repairId,runId:active.runId,errorCode}).catch(()=> 'noop' as const);
      drives.push({repairId:active.repairId,runId:active.runId,result:{status:'drive-error',errorCode,settled}});
     }
    }
    const driven=drives.length===1?drives[0].result:{drives};
    inProcess=deferred.length?{...(driven as any),deferred}:driven;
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

import {withWorkflowGitHubToken} from '@/lib/devstudio/workflow-github-context';
import {describeParisPhaseFailure} from '@/lib/devstudio/paris-phase-error.mjs';
import {getGitHubAppToken} from '@/lib/devstudio/github-app-token';
import {probeOpenHandsReadiness} from '@/lib/devstudio/paris-openhands-readiness';
import {readParisRepairWorker,authorizeParisWorkflow,authorizeParisDeploymentAppDiagnostic,readParisProtectedMergeWorkflow} from '@/lib/paris-workflow-identity';
import {NextRequest,NextResponse} from 'next/server';
import {reportParisRepairFailure,tickParisCodeRepairs,reportParisDispatchFailure,diagnoseParisGitHubCredential,recordParisMergeResult,authorizeParisProtectedMerge} from '@/lib/ai/runtime/code-repair';
import {REPAIR_PHASE_LEASE_MS} from '@/lib/ai/runtime/repair-phase-queue.mjs';
import {enqueueParisRepairPhase,getParisRepairPhaseJob,runParisRepairPhaseJob} from '@/lib/ai/runtime/repair-phase-worker';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const repairIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function POST(request:NextRequest){
 const authorization=request.headers.get('authorization');
 const repairAuthority=await authorizeParisWorkflow(authorization);
 const deploymentDiagnosticOnly=!repairAuthority && await authorizeParisDeploymentAppDiagnostic(authorization);
 if(!repairAuthority && !deploymentDiagnosticOnly)return NextResponse.json({error:'Unauthorized'},{status:401});
 const body=await request.json().catch(()=>null);
 if(!body || typeof body!=='object' || Array.isArray(body) || typeof body.phase!=='string')return NextResponse.json({error:'A JSON object with a phase is required'},{status:400});
 if(deploymentDiagnosticOnly && !['app-auth-diagnostic','auth-diagnostic'].includes(body.phase))return NextResponse.json({error:'Unauthorized'},{status:401});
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
  if (['tick','dispatch-failure','prepare','publish','failure'].includes(body.phase)) {
   const worker = await readParisRepairWorker(authorization);
   const execution = ['prepare','publish','failure'].includes(body.phase);
   if (!worker || (execution && (worker.event !== 'workflow_dispatch' || worker.runId !== body.runId))) {
    return NextResponse.json({error:'Signed repair workflow identity required.'},{status:403});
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
   const tick=async()=>{
    const result=await tickParisCodeRepairs({workflowOwnedDispatch:true});
    const repairPhase=await runParisRepairPhaseJob({
     workerId:`tick:${Date.now()}`,
     now:Date.now(),
     leaseMs:REPAIR_PHASE_LEASE_MS,
    });
    return NextResponse.json({...result,repairPhase});
   };
   return token?await withWorkflowGitHubToken(token,tick):await tick();
  }
  if(body.phase==='work'){
   const token=request.headers.get('x-paris-github-token');
   if(!token)return NextResponse.json({error:'Temporary workflow authorization required.',errorCode:'PARIS_WORKFLOW_GITHUB_TOKEN_REQUIRED'},{status:400});
   const repairId=typeof body.repairId==='string'&&repairIdPattern.test(body.repairId)?body.repairId:undefined;
   return await withWorkflowGitHubToken(token,async()=>NextResponse.json(await runParisRepairPhaseJob({
    workerId:`workflow:${Number.isSafeInteger(body.runId)?body.runId:'manual'}:${Date.now()}`,
    now:Date.now(),
    leaseMs:REPAIR_PHASE_LEASE_MS,
    repairId,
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
   if(!job)job=await enqueueParisRepairPhase({repairId:body.repairId,phase,runId:body.runId});
   if(job.status==='completed')return NextResponse.json(job.result??{},{status:200});
   if(job.status==='dead_letter'||job.status==='failed')
    return NextResponse.json({error:'PARIS repair phase failed; see the protected execution log.',errorCode:job.status==='dead_letter'?'PARIS_REPAIR_PHASE_DEAD_LETTER':(job.error_code??'PARIS_REPAIR_PHASE_FAILED'),jobId:job.id,status:job.status},{status:502});
   return NextResponse.json({pending:true,queued:true,turn:job.checkpoint?.nextTurn??0,jobId:job.id,status:job.status},{status:202});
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

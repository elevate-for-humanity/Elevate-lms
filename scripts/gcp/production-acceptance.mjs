import {readOriginalJobInventory} from './verified-service-release.mjs';
import {pathToFileURL} from 'node:url';
import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
const repository='elevate-for-humanity/Elevate-lms';
const targets={admin:['https://admin.elevateforhumanity.org','deploy-admin.yml'],marketing:['https://www.elevateforhumanity.org','deploy-google-marketing-trigger.yml'],lms:['https://app.elevateforhumanity.org','deploy-google-lms-trigger.yml'],store:['https://store.elevateforhumanity.org','deploy-google-store-runtime.yml']};
const nativeController='.github/workflows/release-approved-google-web.yml';
const nativeJobs={
  admin:'admin / Deploy and verify Admin on Google',
  marketing:'marketing / Deploy and verify Marketing on Google',
  lms:'lms / deploy / deploy (lms)',
  store:'store / Deploy and verify Store on Google',
};

// Native reusable jobs are reported in the parent run. Only the exact
// component deployment execution can attest it, not builds or sibling jobs.
export function assertNativeAcceptanceSource({source,claim,component,sha,runId,pinIsAncestor=false}) {
  const id=Number(runId);
  // The controller run is dispatched at the main tip of its moment, while the
  // claim pins the newest green build, which can sit behind that tip. The
  // run's head therefore need not equal the pin: it must be the pin itself or
  // a verified descendant of it (pinIsAncestor, proven by the caller through
  // the compare API). The deployed identity is still proven independently by
  // the live health check, which requires the serving commit to equal the pin.
  if(!nativeJobs[component]||claim?.sha!==sha||claim.runId!==id||source?.id!==id||
    (source.head_sha!==sha&&pinIsAncestor!==true)||source.head_branch!=='main'||source.event!=='workflow_dispatch'||
    source.path?.split('@')[0]!==nativeController||source.head_repository?.full_name!==repository)
    throw Error('ACCEPTANCE_DEPLOYMENT_SOURCE_MISMATCH');
  return id;
}
export function inspectNativeAcceptanceDeployment({source,jobs,claim,component,sha,runId,pinIsAncestor=false}) {
  const id=assertNativeAcceptanceSource({source,claim,component,sha,runId,pinIsAncestor});
  if(!Number.isSafeInteger(source.run_attempt)||source.run_attempt<1||
    !Array.isArray(jobs?.jobs)||jobs.total_count!==jobs.jobs.length)
    throw Error('ACCEPTANCE_DEPLOYMENT_JOB_INVENTORY_INVALID');
  const executions=jobs.jobs.filter(job=>job.name===nativeJobs[component]);
  if(executions.some(job=>!Number.isSafeInteger(job.id)||job.id<1||job.run_id!==id||
    !Number.isSafeInteger(job.run_attempt)||job.run_attempt<1||job.run_attempt>source.run_attempt)||
    new Set(executions.map(job=>job.run_attempt)).size!==executions.length)
    throw Error('ACCEPTANCE_DEPLOYMENT_JOB_IDENTITY_INVALID');
  const latest=executions.find(job=>job.run_attempt===source.run_attempt);
  if(latest?.status==='completed') {
    if(latest.conclusion!=='success')throw Error('ACCEPTANCE_DEPLOYMENT_NOT_SUCCESSFUL');
    return {deploymentJobId:latest.id,deploymentJobAttempt:latest.run_attempt};
  }
  if(source.status==='completed')throw Error('ACCEPTANCE_DEPLOYMENT_NOT_SUCCESSFUL');
  return null;
}
// Live health is retried across a ~60s window: a fresh revision can take
// seconds to propagate, and Cloud Run can answer 503 while a new revision
// starts. Three attempts 20s apart keep a good release from failing the gate
// on a transient stale revision without waiting indefinitely.
const liveAttempts=3,liveRetryDelayMs=20000;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function identity(env) {
  const component=env.ACCEPTANCE_COMPONENT,sha=env.ACCEPTANCE_SHA,runId=env.ACCEPTANCE_RUN_ID,token=env.GH_TOKEN;
  if(env.GITHUB_REPOSITORY!==repository || !targets[component] || !/^[a-f0-9]{40}$/.test(sha||'') || !/^[1-9]\d*$/.test(runId||'') || !token?.trim())throw Error('ACCEPTANCE_IDENTITY_REQUIRED');
  return {component,sha,runId,token};
}
async function boundedRequest(url,options,request,stage) {
  // GETs are safe to repeat after transport failures. Never retry a dispatch:
  // a lost response may mean GitHub already accepted that POST.
  const attempts=options.method==='POST'?1:3;
  for(let attempt=0;attempt<attempts;attempt++) {
    try {return await request(url,{...options,signal:AbortSignal.timeout(20000)});}
    catch(error) {
      const transient=['TimeoutError','AbortError','TypeError'].includes(error?.name);
      if(!transient || attempt===attempts-1)throw Error(`ACCEPTANCE_${stage}_${transient?'TRANSPORT_FAILED':'REQUEST_FAILED'}`);
    }
  }
}
async function api(path,token,request,body) {
  const response=await boundedRequest(`https://api.github.com/repos/${repository}/${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error'},request,body?'DISPATCH':'SOURCE');
  if(!response.ok)throw Error('ACCEPTANCE_GITHUB_HTTP_'+response.status);
  return response.status===204?null:response.json();
}
// Only the fields needed to tell a stale revision from an unhealthy service.
// Commit SHAs are the deployed source identity, not secrets; no token, URL,
// header, or response body is ever included here.
function liveDiagnostics(status,health,sha) {
  return {status:status??null,service:typeof health?.service==='string'?health.service:null,expectedCommit:sha,returnedCommit:typeof health?.commit==='string'?health.commit:null,ready:health?.ready??null,healthy:health?.healthy??null,supabaseOk:health?.dependencies?.supabase?.ok??null};
}
async function live(component,sha,request,delay=sleep) {
  let diagnostics=null;
  for(let attempt=0;attempt<liveAttempts;attempt++) {
    // Transport failures are already retried inside boundedRequest and
    // propagate here unchanged; only error/mismatched responses are retried.
    const response=await boundedRequest(targets[component][0]+'/api/health',{redirect:'error',cache:'no-store'},request,'HEALTH');
    let health=null;
    try {health=await response.json();}
    catch {health=null;}
    diagnostics=liveDiagnostics(response.status,health,sha);
    if(response.ok && health?.service===component && health.commit===sha && health.ready===true && health.healthy===true && health.dependencies?.supabase?.ok===true)return {component,commit:health.commit,revision:health.revision};
    if(attempt<liveAttempts-1)await delay(liveRetryDelayMs);
  }
  const error=new Error(`ACCEPTANCE_LIVE_REVISION_MISMATCH ${JSON.stringify(diagnostics)}`);
  error.diagnostics=diagnostics;
  throw error;
}
export async function dispatchAcceptance(env=process.env,request=fetch,delay=sleep) {
  const {component,sha,runId,token}=identity(env);
  const claim=await readApprovedReleaseClaim({sha,token,request});
  let nativeEvidence;
  if(claim) {
    // A native acceptance step starts only after its own deploy has passed.
    // Check the nested job without awaiting the parent that is running us.
    nativeEvidence=await waitForNativeDeployment({claim,component,sha,runId,token,request,delay,attempts:12});
  }
  const evidence=await live(component,sha,request,delay);
  await api('actions/workflows/registered-apprenticeship-e2e.yml/dispatches',token,request,{ref:'main',inputs:{deployed_sha:sha,deployment_run_id:runId,component}});
  if(component==='lms')await api('actions/workflows/host-shop-cross-shop-acceptance.yml/dispatches',token,request,{ref:'main',inputs:{deployed_sha:sha,deployment_run_id:runId}});
  if(component==='admin')await api('actions/workflows/verify-owned-voicemail-speech.yml/dispatches',token,request,{ref:'main',...(claim?{inputs:{deployed_sha:sha,deployment_run_id:runId}}:{})});
  if(component==='store')await api('actions/workflows/migrate-store-paypal-config.yml/dispatches',token,request,{ref:'main',inputs:{apply:'false',routing:'validate',store_sha:sha,deployment_run_id:runId}});
  return {...evidence,...nativeEvidence,acceptanceDispatched:true,acceptancePassed:false};
}
async function pinAncestryProbe({sha,token,request}) {
  // One compare lookup per distinct run head: 'ahead' means the head contains
  // the pin as an ancestor. Any failure (unknown head, diverged history)
  // leaves the probe false and the source assertion fails closed.
  let head=null,ok=false;
  return async source=>{
    if(source?.head_sha===sha)return true;
    if(source?.head_sha!==head){
      head=source?.head_sha??null;ok=false;
      if(head){
        try{const comparison=await api(`compare/${sha}...${head}`,token,request);ok=comparison?.status==='ahead'||comparison?.status==='identical';}
        catch{ok=false;}
      }
    }
    return ok;
  };
}
async function waitForNativeDeployment({claim,component,sha,runId,token,request,delay,attempts=240}) {
  if(claim.runId!==Number(runId))throw Error('ACCEPTANCE_DEPLOYMENT_SOURCE_MISMATCH');
  const pinIsAncestorOf=await pinAncestryProbe({sha,token,request});
  for(let attempt=0;attempt<attempts;attempt++) {
    const source=await api('actions/runs/'+runId,token,request);
    const pinIsAncestor=await pinIsAncestorOf(source);
    assertNativeAcceptanceSource({source,claim,component,sha,runId,pinIsAncestor});
    let jobs;
    try{jobs=await readOriginalJobInventory({api:path=>api(path,token,request),runId:Number(runId)});}
    catch(error){if(error.message==='WEB_RECEIPT_JOBS_INCOMPLETE')throw Error('ACCEPTANCE_DEPLOYMENT_JOB_INVENTORY_INVALID');throw error;}

    const deployment=inspectNativeAcceptanceDeployment({source,jobs,claim,component,sha,runId,pinIsAncestor});
    if(deployment){
      const current=await api('actions/runs/'+runId,token,request);
      assertNativeAcceptanceSource({source:current,claim,component,sha,runId,pinIsAncestor:await pinIsAncestorOf(current)});
      if(current.run_attempt===deployment.deploymentJobAttempt)return deployment;
    }
    await delay(5000);
  }
  throw Error('ACCEPTANCE_DEPLOYMENT_COMPLETION_TIMEOUT');
}
export async function verifyAcceptance(env=process.env,request=fetch,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  const {component,sha,runId,token}=identity(env);
  const claim=await readApprovedReleaseClaim({sha,token,request});
  if(claim) {
    const deployment=await waitForNativeDeployment({claim,component,sha,runId,token,request,delay});
    return {...await live(component,sha,request,delay),...deployment,deploymentRun:runId,sourceVerified:true};
  }
  // GitHub can queue the final source-release confirmation after the LMS is live.
  // Bound the wait to 20 minutes; never accept an incomplete/failed source run.
  const pinIsAncestorOf=await pinAncestryProbe({sha,token,request});
  for(let attempt=0;attempt<240;attempt++) {
    const source=await api('actions/runs/'+runId,token,request);
    if(String(source.id)!==runId || (source.head_sha!==sha && !(await pinIsAncestorOf(source))) || source.head_branch!=='main' || source.event!=='workflow_dispatch' || source.path?.split('@')[0]!=='.github/workflows/'+targets[component][1])throw Error('ACCEPTANCE_DEPLOYMENT_SOURCE_MISMATCH');
    if(source.status==='completed') {
      if(source.conclusion!=='success')throw Error('ACCEPTANCE_DEPLOYMENT_NOT_SUCCESSFUL');
      return {...await live(component,sha,request,delay),deploymentRun:runId,sourceVerified:true};
    }
    await delay(5000);
  }
  throw Error('ACCEPTANCE_DEPLOYMENT_COMPLETION_TIMEOUT');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const work=process.argv[2]==='dispatch'?dispatchAcceptance:process.argv[2]==='verify'?verifyAcceptance:null;
  if(!work)throw Error('ACCEPTANCE_COMMAND_REQUIRED');
  work().then(evidence=>console.log(JSON.stringify(evidence))).catch(error=>{console.error(/^ACCEPTANCE_[A-Z_0-9]+(\s.*)?$/.test(error.message)?error.message:'ACCEPTANCE_REQUEST_FAILED');process.exitCode=1;});
}

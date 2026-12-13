import {pathToFileURL} from 'node:url';
import {appendFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {google,loadGoogleConfig,PROJECT} from './runtime-config.mjs';
import {inspectRegionalCapacity} from './regional-capacity.mjs';
import {modelCredential} from './deploy-owned-llm.mjs';

export const CPU_SERVICE='elevate-owned-cpu-llm';
export const CPU_REGION='us-east1';
// Share the production resource envelope with the fail-closed quota preflight.
export const CPU_CAPACITY=Object.freeze({cpu:'8',memory:'16Gi',maxInstances:3});
// The engine defaults to an additional 8 GiB prompt cache. That cannot fit
// alongside model weights and the active context in a 16 GiB container.
export const CPU_CACHE_ENV={LLAMA_ARG_CACHE_RAM:'0',LLAMA_ARG_CTX_CHECKPOINTS:'0'};
const MODEL_IDENTITY=`elevate-llm-runtime@${PROJECT}.iam.gserviceaccount.com`;
const DEPLOY_IDENTITY=`elevate-github-deploy@${PROJECT}.iam.gserviceaccount.com`;
const SECRET='elevate-owned-llm-token';
const MODEL_IMAGE_REPOSITORY=`us-central1-docker.pkg.dev/${PROJECT}/elevate/owned-cpu-llm`;
const fail=code=>{throw Error('PRIVATE_CPU_RELEASE_'+code);};
export const releaseRevisionSuffix=()=>`r${Date.now().toString(36).slice(-8)}${randomBytes(2).toString('hex')}`;

export function privateCpuDeploymentArguments(digest,revisionSuffix=releaseRevisionSuffix(),stageWithoutTraffic=false) {
  if(!/^sha256:[a-f0-9]{64}$/.test(digest))fail('IMMUTABLE_IMAGE_REQUIRED');
  if(!/^[a-z0-9][a-z0-9-]{4,20}$/.test(revisionSuffix))fail('REVISION_SUFFIX_UNVERIFIED');
  // PARIS chat is user-facing: one instance stays warm. Scale-to-zero made the
  // first turn after any idle period fail — a cold 7B CPU model takes minutes
  // to load, while the live chat route gives up after 45s and the health probe
  // after 15s, so the apps reported the model "unavailable" even though it was
  // healthy (verified live 2026-11-23: workflow run #6 green, homepage/Admin
  // chat both falling back). One warm instance is an always-on 8 CPU / 16 GiB
  // cost; that is the price of a live PARIS, not a free default.
  // Owner resize (2026-11-27, Elizabeth: "make it big and fix it"): 4 CPU /
  // 8 GiB / concurrency 1 serialized every parallel platform call behind a
  // single 47-132s generation. The worker now runs two parallel 8192-token
  // slots on eight threads, so the service takes concurrency 2 per instance
  // and up to 3 instances; the per-request context contract is unchanged.
  // Continuous CPU is required, as on the GPU worker's deploy: throttling is
  // allocated around front-door requests, but llama-server keeps generating
  // after the client or the 300s front door is gone (see watchdog.py), so a
  // throttled instance stretches an orphaned generation's slot occupancy far
  // past its token budget. Continuous CPU lets an overrun burn through its
  // budget at full speed until the watchdog's bound recycles the instance.
  return ['run','deploy',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,
    ...(stageWithoutTraffic?['--no-traffic']:[]),
    '--image',`${MODEL_IMAGE_REPOSITORY}@${digest}`,'--revision-suffix',revisionSuffix,
    '--service-account',MODEL_IDENTITY,'--port','8080','--cpu',CPU_CAPACITY.cpu,'--memory',CPU_CAPACITY.memory,
    '--min','1','--min-instances','1','--max-instances',String(CPU_CAPACITY.maxInstances),'--concurrency','2','--timeout','300s','--cpu-boost','--no-cpu-throttling',
    '--update-env-vars='+Object.entries(CPU_CACHE_ENV).map(([key,value])=>key+'='+value).join(','),
    '--startup-probe','httpGet.path=/health,httpGet.port=8080,periodSeconds=10,timeoutSeconds=5,failureThreshold=24',
    '--set-secrets',`LLM_WORKER_SECRET=${SECRET}:latest`,'--quiet'];
}

export function privateCpuPromotionArguments(revision) {
  if(!/^elevate-owned-cpu-llm-[a-z0-9-]+$/.test(revision??''))fail('PROMOTION_REVISION_UNVERIFIED');
  return ['run','services','update-traffic',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,
    '--to-revisions='+revision+'=100','--quiet'];
}

const cloudRunServiceUrl=`https://run.googleapis.com/v2/projects/${PROJECT}/locations/${CPU_REGION}/services/${CPU_SERVICE}`;

async function cloudRunJson(url,{method='GET',body,run=google,timeoutMs=30000}={}) {
  const accessToken=run(['auth','print-access-token','--project',PROJECT],undefined,{timeoutMs});
  let response;
  try{
    response=await fetch(url,{
      method,
      headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),
      signal:AbortSignal.timeout(timeoutMs),
    });
  }catch(cause){
    const error=Error('Cloud Run API request failed');
    error.code=cause?.name==='TimeoutError'?'timeout':'transport_failed';
    throw error;
  }
  if(!response.ok){
    const error=Error('Cloud Run API request failed');
    error.code=[409,412].includes(response.status)?'version_conflict':'api_request_failed';
    error.httpStatus=response.status;
    throw error;
  }
  return response.json();
}

function singleServingRevision(traffic,revisionField) {
  const routed=(traffic??[]).filter(item=>item.percent>0);
  return routed.length===1&&routed[0]?.percent===100?routed[0]?.[revisionField]??null:null;
}

function reconciledTrafficGeneration(service) {
  const normalize=value=>{
    if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
    if(typeof value!=='string'&&typeof value!=='number')return null;
    const text=String(value);
    if(!/^[1-9][0-9]{0,18}$/.test(text))return null;
    const generation=BigInt(text);
    return generation<=9223372036854775807n?generation:null;
  };
  const generation=normalize(service.generation);
  const observed=normalize(service.observedGeneration);
  return service.reconciling===false&&generation!==null&&generation===observed?generation:null;
}

export async function promotePrivateCpuRevision({
  revision,
  previousRevision,
  allowLatestCurrent=false,
  run=google,
  timeoutMs=30000,
  reconciliationTimeoutMs=120000,
  pollIntervalMs=2000,
  request=cloudRunJson,
}={}) {
  if(!/^elevate-owned-cpu-llm-[a-z0-9-]+$/.test(revision??''))fail('PROMOTION_REVISION_UNVERIFIED');
  if(!/^elevate-owned-cpu-llm-[a-z0-9-]+$/.test(previousRevision??''))fail('PREVIOUS_REVISION_UNVERIFIED');
  const snapshot=await request(cloudRunServiceUrl,{run,timeoutMs});
  const desiredTargets=(snapshot.traffic??[]).filter(item=>item.percent>0);
  const desiredRevision=singleServingRevision(snapshot.traffic,'revision');
  const observedRevision=singleServingRevision(snapshot.trafficStatuses,'revision');
  const latestDesired=desiredTargets.length===1&&desiredTargets[0]?.percent===100&&String(desiredTargets[0]?.type??'').endsWith('_LATEST')&&!desiredTargets[0]?.revision;
  const unpinnedTag=(snapshot.traffic??[]).some(target=>target.tag&&(!target.revision||String(target.type??'').endsWith('_LATEST')));
  const initialGeneration=reconciledTrafficGeneration(snapshot);
  if(initialGeneration===null||typeof snapshot.etag!=='string'||!snapshot.etag.trim())fail('TRAFFIC_STATE_UNRECONCILED');
  if(unpinnedTag)fail('TRAFFIC_STATE_UNRECONCILED');
  if((desiredRevision!==previousRevision&&!(allowLatestCurrent&&latestDesired))||observedRevision!==previousRevision)fail('TRAFFIC_CHANGED_DURING_DEPLOY');
  const tags=(snapshot.traffic??[]).filter(target=>target.tag).map(target=>({
    type:target.type??'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION',
    revision:target.revision,
    tag:target.tag,
  }));
  const patchOptions={
    method:'PATCH',run,timeoutMs,
    body:{name:snapshot.name??`projects/${PROJECT}/locations/${CPU_REGION}/services/${CPU_SERVICE}`,etag:snapshot.etag,traffic:[{type:'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION',revision,percent:100},...tags]},
  };
  try{
    await request(`${cloudRunServiceUrl}?updateMask=traffic`,patchOptions);
  }catch(error){
    if(!['timeout','transport_failed'].includes(error?.code))throw error;
  }

  const deadline=Date.now()+reconciliationTimeoutMs;
  for(;;){
    let current;
    try{
      current=await request(cloudRunServiceUrl,{run,timeoutMs});
    }catch(error){
      if(!['timeout','transport_failed'].includes(error?.code)||Date.now()>=deadline)throw error;
      await pause(pollIntervalMs);
      continue;
    }
    const desiredEntries=(current.traffic??[]).filter(item=>item.percent>0);
    const observedEntries=(current.trafficStatuses??[]).filter(item=>item.percent>0);
    const desired=singleServingRevision(current.traffic,'revision');
    const observed=singleServingRevision(current.trafficStatuses,'revision');
    const allowed=new Set([previousRevision,revision]);
    const hasForeign=[...desiredEntries,...observedEntries].some(item=>item.revision&&!allowed.has(item.revision));
    if(hasForeign||desiredEntries.length>1||observedEntries.length>1)fail('TRAFFIC_CHANGED_DURING_PROMOTION');
    const currentGeneration=reconciledTrafficGeneration(current);
    // Moving traffic to a different revision or pinning a LATEST target changes
    // the desired service spec. An unchanged generation cannot attest that write.
    if(currentGeneration!==null&&currentGeneration>initialGeneration&&desired===revision&&observed===revision)return current;
    if(Date.now()>=deadline)fail('TRAFFIC_PROMOTION_UNRESOLVED');
    await pause(pollIntervalMs);
  }
}

export function reviewPrivateModelPolicy(policy,adminIdentity) {
  if(!/^[a-z0-9-]+@elegant-racer-299721\.iam\.gserviceaccount\.com$/.test(adminIdentity??''))fail('ADMIN_IDENTITY_UNVERIFIED');
  if(policy.bindings?.some(binding=>binding.members?.some(member=>['allUsers','allAuthenticatedUsers'].includes(member))))fail('PUBLIC_ACCESS_FORBIDDEN');
  const invokers=policy.bindings?.filter(binding=>binding.role==='roles/run.invoker'&&!binding.condition).flatMap(binding=>binding.members??[])??[];
  const required=[DEPLOY_IDENTITY,adminIdentity];
  return {private:true,requiredInvokers:required,principalsWithoutServiceBinding:required.filter(identity=>!invokers.includes('serviceAccount:'+identity))};
}

export async function preflightPrivateCpuRelease({run=google,capacity=inspectRegionalCapacity,commandTimeoutMs=30000}={}) {
  const boundedRun=(args,input,options={})=>run(args,input,{...options,timeoutMs:options.timeoutMs??commandTimeoutMs});
  const config=loadGoogleConfig('admin',boundedRun);
  const token=modelCredential(config);
  boundedRun(['iam','service-accounts','describe',MODEL_IDENTITY,'--project',PROJECT,'--format=value(email)']);
  const policy=JSON.parse(boundedRun(['secrets','get-iam-policy',SECRET,'--project',PROJECT,'--format=json']));
  const admin=JSON.parse(boundedRun(['run','services','describe','elevate-admin-migration','--project',PROJECT,'--region','us-central1','--format=json']));
  const adminIdentity=admin.spec?.template?.spec?.serviceAccountName;
  reviewPrivateModelPolicy({bindings:[]},adminIdentity);
  for(const identity of [MODEL_IDENTITY,adminIdentity]) {
    if(!policy.bindings?.some(binding=>binding.role==='roles/secretmanager.secretAccessor'&&!binding.condition&&binding.members?.includes('serviceAccount:'+identity)))fail('EXISTING_SECRET_READER_REQUIRED');
  }
  if(boundedRun(['secrets','versions','access','latest','--secret',SECRET,'--project',PROJECT])!==token)fail('EXISTING_TOKEN_MISMATCH');
  // Retain all serving/tagged old revisions and active executions in the bound,
  // plus the full new revision envelope. This conservative overlap bound also
  // covers post-cutover demand; one candidate instance cannot prove capacity.
  const allocation=await capacity({region:CPU_REGION,task:{containers:[{resources:{limits:{cpu:CPU_CAPACITY.cpu,memory:CPU_CAPACITY.memory}}}]},taskCount:CPU_CAPACITY.maxInstances,run:boundedRun});
  if(!allocation.fits)fail('REGIONAL_CAPACITY_REQUIRED');
  return {region:CPU_REGION,adminIdentity,existingIdentityAndSecretVerified:true,capacity:allocation};
}

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function deployPrivateCpuCandidate({digest,run=google,preflight=preflightPrivateCpuRelease,trafficPromoter=promotePrivateCpuRevision,revisionSuffix=releaseRevisionSuffix(),pollIntervalMs=10000,readinessTimeoutMs=300000,servingTimeoutMs=120000,commandTimeoutMs=30000,deployCommandTimeoutMs=360000}={}) {
  const ready=await preflight({run});
  // Promotion trace: every post-deploy decision lands here, and any failure
  // after the deploy call carries it out on the thrown error so the release
  // log shows WHY promotion did or did not happen. Before this trace existed,
  // run 49058385122 failed with only REVISION_NOT_SERVING while the promotion
  // branch had been silently skipped — the skip itself was invisible.
  const trace={createdRevision:null,previousRevision:null,createdReadyStatus:null,createdReadyReason:null,alreadyServing:false,promotionIssued:false,promotionArguments:null,promotionApplied:false,servingRevision:null,lastCommandFailure:null};
  const tracedRun=(args,timeoutMs=commandTimeoutMs)=>{
    try{return run(args,undefined,{timeoutMs});}
    catch(error){
      trace.lastCommandFailure={command:args.slice(0,3).join(' '),code:error.code??null,processFailure:error.processFailure??null,quotaIds:Array.isArray(error.quotaIds)?error.quotaIds:[]};
      throw error;
    }
  };
  const describe=()=>JSON.parse(tracedRun(['run','services','describe',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const describeRevision=name=>JSON.parse(tracedRun(['run','revisions','describe',name,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  try{
    // Derive the prior serving revision from production traffic. A newer
    // ready revision can exist without ever receiving traffic, so the
    // service-level latestReadyRevisionName is not serving-state evidence.
    // Only explicit not_found proves this is a first deployment. Every other
    // read or parse failure stops before production is mutated.
    let before=null;
    try{
      before=describe();
    }catch(error){
      if(error?.code!=='not_found')throw error;
      trace.lastCommandFailure=null;
    }
    let previousServingRevision=null;
    if(before){
      const beforeTraffic=(before.status?.traffic??[]).filter(item=>item.percent>0);
      if(beforeTraffic.length!==1||beforeTraffic[0]?.percent!==100||!beforeTraffic[0]?.revisionName)fail('PREVIOUS_TRAFFIC_UNVERIFIED');
      previousServingRevision=beforeTraffic[0].revisionName;
      const desiredTraffic=before.spec?.traffic??[];
      const desiredBefore=desiredTraffic.filter(item=>item.percent>0);
      if(desiredTraffic.some(item=>item.latestRevision===true)||desiredBefore.length!==1||desiredBefore[0]?.percent!==100||desiredBefore[0]?.revisionName!==previousServingRevision)fail('PREVIOUS_TRAFFIC_UNPINNED');
    }
    trace.previousRevision=previousServingRevision;
    // A new Cloud Run service is IAM-private by default. Never add allUsers,
    // disable invocation IAM, create credentials, or grant access automatically.
    tracedRun(privateCpuDeploymentArguments(digest,revisionSuffix,Boolean(before)),deployCommandTimeoutMs);
    let resource=describe();
    const base=resource.status?.url;
    if(!/^https:\/\/elevate-owned-cpu-llm-[a-z0-9.-]+\.run\.app$/.test(base??''))fail('SERVICE_URL_UNVERIFIED');
    const container=resource.spec?.template?.spec?.containers?.[0];
    const limits=container?.resources?.limits;
    if(resource.spec?.template?.spec?.serviceAccountName!==MODEL_IDENTITY || limits?.cpu!==CPU_CAPACITY.cpu || limits?.memory!==CPU_CAPACITY.memory || limits?.['nvidia.com/gpu'])fail('RESOURCE_READBACK_FAILED');
    const policy=JSON.parse(tracedRun(['run','services','get-iam-policy',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
    const invocation=reviewPrivateModelPolicy(policy,ready.adminIdentity);
    // The deploy uses a unique revision suffix, so the release owns an exact
    // candidate name. Never promote the service-wide latest-created pointer:
    // it can be stale or advanced by a concurrent deployment.
    const createdRevision=`${CPU_SERVICE}-${revisionSuffix}`;
    trace.createdRevision=createdRevision;
    if(resource.status?.latestCreatedRevisionName!==createdRevision)fail('CREATED_REVISION_MISMATCH');
    // Existing services are staged with --no-traffic after the desired route
    // is proven to be pinned to the verified prior revision. This prevents a
    // LATEST target or tag from exposing the candidate before exact image,
    // readiness, IAM, and capacity checks complete. On 2026-12-12 (revision
    // 00009-92d) and again on 2026-12-13
    // (00010-wv4) the created revision became ready, was never written into
    // the traffic spec, and Cloud Run retired it unserved while 100% of
    // traffic stayed on the pre-fix revision.
    //
    // Readiness is read from the created revision's OWN Ready condition
    // (revisions describe), never from the service's latestReadyRevisionName.
    // PR #3307 gated promotion on latestReadyRevisionName===createdRevision;
    // in run 49058385122 that field still named the pre-deploy revision at
    // the post-deploy read — as it had in both earlier incidents — while
    // 00011-vbn's own Ready condition read True (reason Retired) in the
    // diagnose readback. Under the pinned spec the service-level field does
    // not advance to a ready-but-unserved revision, so the #3307 gate was
    // unsatisfiable by construction and the promotion was silently skipped.
    // Poll the revision's own condition: Unknown means still starting, False
    // is terminal, True is the only state that may receive traffic. Never
    // route traffic to an unready revision: if the created revision never
    // readies, skip the promotion and let the guard below fail the release
    // with production traffic untouched.
    const routedAfterDeploy=(resource.status?.traffic??[]).filter(item=>item.percent>0);
    const alreadyServing=Boolean(createdRevision)&&routedAfterDeploy.length===1&&routedAfterDeploy[0]?.revisionName===createdRevision&&routedAfterDeploy[0]?.percent===100;
    trace.alreadyServing=alreadyServing;
    if(previousServingRevision&&!alreadyServing){
      // Another operator or release can change production traffic while this
      // deploy is creating its candidate. Never overwrite that newer routing
      // decision. Promotion is allowed only while the same prior revision
      // still owns all production traffic.
      const previousTrafficUnchanged=routedAfterDeploy.length===1&&routedAfterDeploy[0]?.revisionName===previousServingRevision&&routedAfterDeploy[0]?.percent===100;
      if(!previousTrafficUnchanged)fail('TRAFFIC_CHANGED_DURING_DEPLOY');
    }
    let createdReady=false;
    if(createdRevision){
      const deadline=Date.now()+readinessTimeoutMs;
      for(;;){
        const revision=describeRevision(createdRevision);
        const revisionImage=revision.spec?.containers?.[0]?.image;
        if(revisionImage!==`${MODEL_IMAGE_REPOSITORY}@${digest}`)fail('REVISION_IMAGE_MISMATCH');
        const condition=revision.status?.conditions?.find(item=>item.type==='Ready');
        trace.createdReadyStatus=condition?.status??null;
        trace.createdReadyReason=condition?.reason??null;
        if(condition?.status==='True'){createdReady=true;break;}
        if(condition?.status==='False')break;
        if(Date.now()>=deadline)break;
        await pause(pollIntervalMs);
      }
    }
    let promotionApplied=false;
    const firstDeploymentNeedsPin=!previousServingRevision&&alreadyServing;
    const promotionRequired=firstDeploymentNeedsPin||!alreadyServing;
    if(createdRevision&&createdReady&&promotionRequired){
      trace.promotionArguments={method:'PATCH',service:CPU_SERVICE,revision:createdRevision,updateMask:'traffic'};
      trace.promotionIssued=true;
      try{
        await trafficPromoter({revision:createdRevision,previousRevision:previousServingRevision??createdRevision,allowLatestCurrent:firstDeploymentNeedsPin,run:tracedRun,timeoutMs:commandTimeoutMs,reconciliationTimeoutMs:servingTimeoutMs,pollIntervalMs});
      }catch(error){
        trace.lastCommandFailure={command:'run.googleapis.com services patch',code:error.code??null,httpStatus:error.httpStatus??null,processFailure:error.processFailure??null,quotaIds:Array.isArray(error.quotaIds)?error.quotaIds:[]};
        throw error;
      }
      promotionApplied=true;
      trace.promotionApplied=true;
      // update-traffic writes the production route synchronously. The
      // service-level latestReady pointer can lag behind a successful traffic
      // change, so final activation evidence comes from the exact traffic
      // entry below rather than that pointer.
    }
    // Always refresh service traffic after candidate validation. The initial
    // snapshot may become stale while the exact revision readiness is polled.
    resource=describe();
    const routed=(resource.status?.traffic??[]).filter(item=>item.percent>0);
    const servingRevision=routed.length===1&&routed[0]?.percent===100?routed[0]?.revisionName:null;
    trace.servingRevision=servingRevision??null;
    // A deploy that only updates the service template while the previous
    // revision keeps serving is a silent no-op. On 2026-12-12 this step
    // reported success with the new image digest while latestCreated advanced
    // to a revision that never became ready and 100% of traffic stayed on the
    // pre-fix revision, so the "redeployed" fix never served a single request.
    // Refuse success unless the revision this deploy created is the ready
    // revision receiving all production traffic.
    const desiredRouted=(resource.spec?.traffic??[]).filter(item=>item.percent>0);
    const desiredServingRevision=desiredRouted.length===1&&desiredRouted[0]?.percent===100&&!desiredRouted[0]?.latestRevision?desiredRouted[0]?.revisionName:null;
    if(!createdRevision||!createdReady||servingRevision!==createdRevision||desiredServingRevision!==createdRevision||(previousServingRevision&&createdRevision===previousServingRevision))fail('REVISION_NOT_SERVING');
    return {service:CPU_SERVICE,region:CPU_REGION,url:base,revision:servingRevision,previousRevision:previousServingRevision,imageDigest:digest,promotionRequired,promotionApplied,createdRevision,createdReadyStatus:trace.createdReadyStatus,createdReadyReason:trace.createdReadyReason,promotionTrace:trace,...invocation,productionEndpointChanged:false};
  }catch(error){
    if(!error.promotionTrace)error.promotionTrace=trace;
    throw error;
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mode=process.env.CPU_RELEASE_MODE??'preflight';
  (mode==='deploy'?deployPrivateCpuCandidate({digest:process.env.CPU_IMAGE_DIGEST}):preflightPrivateCpuRelease()).then(report=>{
    console.log(JSON.stringify(report));
    if(report.url&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'model_url='+report.url+'\n');
    if(report.revision&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'model_revision='+report.revision+'\n');
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,'\nPrivate CPU model release evidence:\n```json\n'+JSON.stringify(report,null,2)+'\n```\n');

  }).catch(error=>{console.error(JSON.stringify({operation:'private_cpu_release',code:error.message?.startsWith('PRIVATE_CPU_RELEASE_')?error.message:error.code||'preflight_failed',...(error.promotionTrace?{promotionTrace:error.promotionTrace}:{})}));process.exitCode=1;});
}

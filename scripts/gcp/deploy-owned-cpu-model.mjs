import {pathToFileURL} from 'node:url';
import {appendFileSync} from 'node:fs';
import {google,loadGoogleConfig,PROJECT} from './runtime-config.mjs';
import {inspectRegionalCapacity} from './regional-capacity.mjs';
import {modelCredential} from './deploy-owned-llm.mjs';

export const CPU_SERVICE='elevate-owned-cpu-llm';
export const CPU_REGION='us-east1';
// Share the production resource envelope with the fail-closed quota preflight.
export const CPU_CAPACITY=Object.freeze({cpu:'8',memory:'16Gi',maxInstances:6});
// The engine defaults to an additional 8 GiB prompt cache. That cannot fit
// alongside model weights and the active context in a 16 GiB container.
export const CPU_CACHE_ENV={LLAMA_ARG_CACHE_RAM:'0',LLAMA_ARG_CTX_CHECKPOINTS:'0'};
const MODEL_IDENTITY=`elevate-llm-runtime@${PROJECT}.iam.gserviceaccount.com`;
const DEPLOY_IDENTITY=`elevate-github-deploy@${PROJECT}.iam.gserviceaccount.com`;
const SECRET='elevate-owned-llm-token';
const fail=code=>{throw Error('PRIVATE_CPU_RELEASE_'+code);};

export function privateCpuDeploymentArguments(digest) {
  if(!/^sha256:[a-f0-9]{64}$/.test(digest))fail('IMMUTABLE_IMAGE_REQUIRED');
  // Warm fleet (owner order 2026-12-25, Elizabeth, superseding the
  // 2026-12-16 scale-to-zero order below): one instance stays warm so
  // the endpoint answers within deadline. The Dec 16 trade-off — first
  // PARIS chat after idle fails or times out while the cold 7B CPU
  // model loads (minutes) — proved to be the mechanism killing repair
  // prepares and the private-inference surface: readiness probes hung
  // the full 55s against a cold or still-loading fleet and the repair
  // gate read busy/cold as dead (Dec 25, 2026: repairs 016a94ce and
  // 06d79803 killed by OWNED_MODEL_TEMPORARILY_UNAVAILABLE timeouts;
  // readiness ledger shows 55,002ms failed probes against 64-88ms
  // successes on a warm fleet). The owner ordered the endpoint made to
  // answer within deadline and cold starts eliminated, accepting the
  // ~$158/mo reservation the Dec 16 order had stopped. Do not scale
  // back to zero without a new owner order; reduce-model-idle.mjs is
  // retired (its CLI refuses) and the cost-controls workflow no longer
  // invokes it.
  // Owner resize (2026-11-27, Elizabeth: "make it big and fix it"): 4 CPU /
  // 8 GiB / concurrency 1 serialized every parallel platform call behind a
  // single 47-132s generation. The worker now runs two parallel 8192-token
  // slots on eight threads, so the service takes concurrency 2 per instance
  // and up to 3 instances; the per-request context contract is unchanged.
  // Seats (owner ruling 2026-12-27 21:06 ET, Elizabeth: "We SHOULD need
  // more seats if they're all working together — that's how they're
  // supposed to be. They supposed to all work together, not fighting and
  // competing."): the crew's lanes run concurrently by design, so the
  // worker now runs four parallel 8192-token slots per instance (the
  // entrypoint's --parallel 4 over a 32768 window; per-request context
  // contract unchanged), the service takes concurrency 4 per instance,
  // and the fleet may spread to 6 instances — 4 warm seats on the single
  // warm instance, 24 seats at full spread — replacing the 2-seat queue
  // the lanes contended for (Dec 27 proof window: 429 slot rejections and
  // clamp deaths concentrated on the last-starting lane).
  // Continuous CPU is required, as on the GPU worker's deploy: throttling is
  // allocated around front-door requests, but llama-server keeps generating
  // after the client or the 300s front door is gone (see watchdog.py), so a
  // throttled instance stretches an orphaned generation's slot occupancy far
  // past its token budget. Continuous CPU lets an overrun burn through its
  // budget at full speed until the watchdog's bound recycles the instance.
  return ['run','deploy',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,
    '--image',`us-central1-docker.pkg.dev/${PROJECT}/elevate/owned-cpu-llm@${digest}`,
    '--service-account',MODEL_IDENTITY,'--port','8080','--cpu',CPU_CAPACITY.cpu,'--memory',CPU_CAPACITY.memory,
    '--min','1','--min-instances','1','--max-instances',String(CPU_CAPACITY.maxInstances),'--concurrency','4','--timeout','300s','--cpu-boost','--no-cpu-throttling',
    '--update-env-vars='+Object.entries(CPU_CACHE_ENV).map(([key,value])=>key+'='+value).join(','),
    '--startup-probe','httpGet.path=/health,httpGet.port=8080,periodSeconds=10,timeoutSeconds=5,failureThreshold=24',
    '--set-secrets',`LLM_WORKER_SECRET=${SECRET}:latest`,'--quiet'];
}

export function privateCpuPromotionArguments(revision) {
  if(!/^elevate-owned-cpu-llm-[a-z0-9-]+$/.test(revision??''))fail('PROMOTION_REVISION_UNVERIFIED');
  return ['run','services','update-traffic',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,
    '--to-revisions='+revision+'=100','--quiet'];
}

export function reviewPrivateModelPolicy(policy,adminIdentity) {
  if(!/^[a-z0-9-]+@elegant-racer-299721\.iam\.gserviceaccount\.com$/.test(adminIdentity??''))fail('ADMIN_IDENTITY_UNVERIFIED');
  if(policy.bindings?.some(binding=>binding.members?.some(member=>['allUsers','allAuthenticatedUsers'].includes(member))))fail('PUBLIC_ACCESS_FORBIDDEN');
  const invokers=policy.bindings?.filter(binding=>binding.role==='roles/run.invoker'&&!binding.condition).flatMap(binding=>binding.members??[])??[];
  const required=[DEPLOY_IDENTITY,adminIdentity];
  return {private:true,requiredInvokers:required,principalsWithoutServiceBinding:required.filter(identity=>!invokers.includes('serviceAccount:'+identity))};
}

export async function preflightPrivateCpuRelease({run=google,capacity=inspectRegionalCapacity}={}) {
  const config=loadGoogleConfig('admin',run);
  const token=modelCredential(config);
  run(['iam','service-accounts','describe',MODEL_IDENTITY,'--project',PROJECT,'--format=value(email)']);
  const policy=JSON.parse(run(['secrets','get-iam-policy',SECRET,'--project',PROJECT,'--format=json']));
  const admin=JSON.parse(run(['run','services','describe','elevate-admin-migration','--project',PROJECT,'--region','us-central1','--format=json']));
  const adminIdentity=admin.spec?.template?.spec?.serviceAccountName;
  reviewPrivateModelPolicy({bindings:[]},adminIdentity);
  for(const identity of [MODEL_IDENTITY,adminIdentity]) {
    if(!policy.bindings?.some(binding=>binding.role==='roles/secretmanager.secretAccessor'&&!binding.condition&&binding.members?.includes('serviceAccount:'+identity)))fail('EXISTING_SECRET_READER_REQUIRED');
  }
  if(run(['secrets','versions','access','latest','--secret',SECRET,'--project',PROJECT])!==token)fail('EXISTING_TOKEN_MISMATCH');
  // Retain all serving/tagged old revisions and active executions in the bound,
  // plus the full new revision envelope. This conservative overlap bound also
  // covers post-cutover demand; one candidate instance cannot prove capacity.
  const allocation=await capacity({region:CPU_REGION,task:{containers:[{resources:{limits:{cpu:CPU_CAPACITY.cpu,memory:CPU_CAPACITY.memory}}}]},taskCount:CPU_CAPACITY.maxInstances,run});
  if(!allocation.fits)fail('REGIONAL_CAPACITY_REQUIRED');
  return {region:CPU_REGION,adminIdentity,existingIdentityAndSecretVerified:true,capacity:allocation};
}

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function deployPrivateCpuCandidate({digest,run=google,preflight=preflightPrivateCpuRelease,pollIntervalMs=10000,readinessTimeoutMs=300000,servingTimeoutMs=120000}={}) {
  const ready=await preflight({run});
  // Promotion trace: every post-deploy decision lands here, and any failure
  // after the deploy call carries it out on the thrown error so the release
  // log shows WHY promotion did or did not happen. Before this trace existed,
  // run 49058385122 failed with only REVISION_NOT_SERVING while the promotion
  // branch had been silently skipped — the skip itself was invisible.
  const trace={createdRevision:null,previousRevision:null,createdReadyStatus:null,createdReadyReason:null,alreadyServing:false,promotionIssued:false,promotionArguments:null,promotionApplied:false,servingRevision:null,lastCommandFailure:null};
  const tracedRun=args=>{
    try{return run(args);}
    catch(error){
      trace.lastCommandFailure={command:args.slice(0,3).join(' '),code:error.code??null,message:String(error.message??'').slice(0,300),...(error.stderrTail?{stderrTail:error.stderrTail}:{})};
      throw error;
    }
  };
  const describe=()=>JSON.parse(tracedRun(['run','services','describe',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const describeRevision=name=>JSON.parse(tracedRun(['run','revisions','describe',name,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  try{
    // Remember which revision serves now so the readback below can prove this
    // deploy actually replaced it. A first deploy has no previous revision.
    let previousReadyRevision=null;
    try{previousReadyRevision=describe().status?.latestReadyRevisionName??null;}catch{previousReadyRevision=null;}
    trace.previousRevision=previousReadyRevision;
    // A new Cloud Run service is IAM-private by default. Never add allUsers,
    // disable invocation IAM, create credentials, or grant access automatically.
    tracedRun(privateCpuDeploymentArguments(digest));
    let resource=describe();
    const base=resource.status?.url;
    if(!/^https:\/\/elevate-owned-cpu-llm-[a-z0-9.-]+\.run\.app$/.test(base??''))fail('SERVICE_URL_UNVERIFIED');
    const container=resource.spec?.template?.spec?.containers?.[0];
    const limits=container?.resources?.limits;
    if(resource.spec?.template?.spec?.serviceAccountName!==MODEL_IDENTITY || limits?.cpu!==CPU_CAPACITY.cpu || limits?.memory!==CPU_CAPACITY.memory || limits?.['nvidia.com/gpu'])fail('RESOURCE_READBACK_FAILED');
    const policy=JSON.parse(tracedRun(['run','services','get-iam-policy',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
    const invocation=reviewPrivateModelPolicy(policy,ready.adminIdentity);
    // Identify the created revision from latestCreatedRevisionName read AFTER
    // the deploy call — the one field that provably advances on every deploy.
    const createdRevision=resource.status?.latestCreatedRevisionName??null;
    trace.createdRevision=createdRevision;
    // gcloud run deploy routes traffic automatically only while the service's
    // traffic spec targets the latest revision. This service's traffic is
    // pinned to a named revision — the memory-repair cutover moves traffic
    // with update-traffic --to-revisions=<rev>=100 — so deploy updates the
    // template, creates the revision, and exits without touching the traffic
    // spec. On 2026-12-12 (revision 00009-92d) and again on 2026-12-13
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
    let createdReady=false;
    if(createdRevision&&createdRevision!==previousReadyRevision&&!alreadyServing){
      const deadline=Date.now()+readinessTimeoutMs;
      for(;;){
        const condition=describeRevision(createdRevision).status?.conditions?.find(item=>item.type==='Ready');
        trace.createdReadyStatus=condition?.status??null;
        trace.createdReadyReason=condition?.reason??null;
        if(condition?.status==='True'){createdReady=true;break;}
        if(condition?.status==='False')break;
        if(Date.now()>=deadline)break;
        await pause(pollIntervalMs);
      }
    }
    let promotionApplied=false;
    if(createdRevision&&createdRevision!==previousReadyRevision&&createdReady&&!alreadyServing){
      trace.promotionArguments=privateCpuPromotionArguments(createdRevision);
      trace.promotionIssued=true;
      tracedRun(trace.promotionArguments);
      promotionApplied=true;
      trace.promotionApplied=true;
      resource=describe();
      // The traffic spec is written synchronously by update-traffic, but the
      // service status fields can lag it. Settle only that lag: wait while
      // traffic already names the created revision yet latestReady has not
      // followed. If traffic did not move at all, fail fast below — waiting
      // cannot fix a promotion that never took.
      const settleDeadline=Date.now()+servingTimeoutMs;
      while((resource.status?.traffic??[]).some(item=>item.revisionName===createdRevision&&item.percent===100)&&resource.status?.latestReadyRevisionName!==createdRevision&&Date.now()<settleDeadline){
        await pause(pollIntervalMs);
        resource=describe();
      }
    }
    const servingRevision=resource.status?.latestReadyRevisionName;
    trace.servingRevision=servingRevision??null;
    // A deploy that only updates the service template while the previous
    // revision keeps serving is a silent no-op. On 2026-12-12 this step
    // reported success with the new image digest while latestCreated advanced
    // to a revision that never became ready and 100% of traffic stayed on the
    // pre-fix revision, so the "redeployed" fix never served a single request.
    // Refuse success unless the revision this deploy created is the ready
    // revision receiving all production traffic.
    const routed=(resource.status?.traffic??[]).filter(item=>item.percent>0);
    if(!createdRevision||servingRevision!==createdRevision||(previousReadyRevision&&createdRevision===previousReadyRevision)||routed.length!==1||routed[0]?.revisionName!==servingRevision||routed[0]?.percent!==100)fail('REVISION_NOT_SERVING');
    return {service:CPU_SERVICE,region:CPU_REGION,url:base,revision:servingRevision,previousRevision:previousReadyRevision,imageDigest:digest,promotionRequired:!alreadyServing,promotionApplied,createdRevision,createdReadyStatus:trace.createdReadyStatus,createdReadyReason:trace.createdReadyReason,promotionTrace:trace,...invocation,productionEndpointChanged:false};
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

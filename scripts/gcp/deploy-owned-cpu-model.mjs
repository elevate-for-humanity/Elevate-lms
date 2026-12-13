import {pathToFileURL} from 'node:url';
import {appendFileSync} from 'node:fs';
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
const fail=code=>{throw Error('PRIVATE_CPU_RELEASE_'+code);};

export function privateCpuDeploymentArguments(digest) {
  if(!/^sha256:[a-f0-9]{64}$/.test(digest))fail('IMMUTABLE_IMAGE_REQUIRED');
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
    '--image',`us-central1-docker.pkg.dev/${PROJECT}/elevate/owned-cpu-llm@${digest}`,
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

export async function deployPrivateCpuCandidate({digest,run=google,preflight=preflightPrivateCpuRelease}={}) {
  const ready=await preflight({run});
  const describe=()=>JSON.parse(run(['run','services','describe',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  // Remember which revision serves now so the readback below can prove this
  // deploy actually replaced it. A first deploy has no previous revision.
  let previousReadyRevision=null;
  try{previousReadyRevision=describe().status?.latestReadyRevisionName??null;}catch{previousReadyRevision=null;}
  // A new Cloud Run service is IAM-private by default. Never add allUsers,
  // disable invocation IAM, create credentials, or grant access automatically.
  run(privateCpuDeploymentArguments(digest));
  let resource=describe();
  const base=resource.status?.url;
  if(!/^https:\/\/elevate-owned-cpu-llm-[a-z0-9.-]+\.run\.app$/.test(base??''))fail('SERVICE_URL_UNVERIFIED');
  const container=resource.spec?.template?.spec?.containers?.[0];
  const limits=container?.resources?.limits;
  if(resource.spec?.template?.spec?.serviceAccountName!==MODEL_IDENTITY || limits?.cpu!==CPU_CAPACITY.cpu || limits?.memory!==CPU_CAPACITY.memory || limits?.['nvidia.com/gpu'])fail('RESOURCE_READBACK_FAILED');
  const policy=JSON.parse(run(['run','services','get-iam-policy',CPU_SERVICE,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const invocation=reviewPrivateModelPolicy(policy,ready.adminIdentity);
  let createdRevision=resource.status?.latestCreatedRevisionName;
  // gcloud run deploy routes traffic automatically only while the service's
  // traffic spec targets the latest revision. This service's traffic is
  // pinned to a named revision — the memory-repair cutover moves traffic
  // with update-traffic --to-revisions=<rev>=100 — so deploy updates the
  // template, creates the revision, and exits without touching the traffic
  // spec. On 2026-12-12 (revision 00009-92d) and again on 2026-12-13
  // (00010-wv4) the created revision became ready, was never written into
  // the traffic spec, and Cloud Run retired it unserved while 100% of
  // traffic stayed on the pre-fix revision. Promote explicitly, by name,
  // once the created revision is the ready revision. Never route traffic
  // to an unready revision: if the created revision is not ready, skip the
  // promotion and let the guard below fail the release with production
  // traffic untouched.
  const routedAfterDeploy=(resource.status?.traffic??[]).filter(item=>item.percent>0);
  const alreadyServing=Boolean(createdRevision)&&routedAfterDeploy.length===1&&routedAfterDeploy[0]?.revisionName===createdRevision&&routedAfterDeploy[0]?.percent===100;
  let promotionApplied=false;
  if(createdRevision&&createdRevision!==previousReadyRevision&&resource.status?.latestReadyRevisionName===createdRevision&&!alreadyServing){
    run(privateCpuPromotionArguments(createdRevision));
    promotionApplied=true;
    resource=describe();
    createdRevision=resource.status?.latestCreatedRevisionName;
  }
  const servingRevision=resource.status?.latestReadyRevisionName;
  // A deploy that only updates the service template while the previous
  // revision keeps serving is a silent no-op. On 2026-12-12 this step
  // reported success with the new image digest while latestCreated advanced
  // to a revision that never became ready and 100% of traffic stayed on the
  // pre-fix revision, so the "redeployed" fix never served a single request.
  // Refuse success unless the revision this deploy created is the ready
  // revision receiving all production traffic.
  const routed=(resource.status?.traffic??[]).filter(item=>item.percent>0);
  if(!createdRevision||servingRevision!==createdRevision||(previousReadyRevision&&createdRevision===previousReadyRevision)||routed.length!==1||routed[0]?.revisionName!==servingRevision||routed[0]?.percent!==100)fail('REVISION_NOT_SERVING');
  return {service:CPU_SERVICE,region:CPU_REGION,url:base,revision:servingRevision,previousRevision:previousReadyRevision,imageDigest:digest,promotionRequired:!alreadyServing,promotionApplied,...invocation,productionEndpointChanged:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mode=process.env.CPU_RELEASE_MODE??'preflight';
  (mode==='deploy'?deployPrivateCpuCandidate({digest:process.env.CPU_IMAGE_DIGEST}):preflightPrivateCpuRelease()).then(report=>{
    console.log(JSON.stringify(report));
    if(report.url&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'model_url='+report.url+'\n');
    if(report.revision&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'model_revision='+report.revision+'\n');
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,'\nPrivate CPU model release evidence:\n```json\n'+JSON.stringify(report,null,2)+'\n```\n');

  }).catch(error=>{console.error(JSON.stringify({operation:'private_cpu_release',code:error.message?.startsWith('PRIVATE_CPU_RELEASE_')?error.message:error.code||'preflight_failed'}));process.exitCode=1;});
}

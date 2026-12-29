import {pathToFileURL} from 'node:url';
import {appendFileSync} from 'node:fs';
import {google,PROJECT} from './runtime-config.mjs';
import {CPU_REGION,CPU_CACHE_ENV,reviewPrivateModelPolicy} from './deploy-owned-cpu-model.mjs';

// Engine separation (owner order, Dec 29, 2026 — "Separate the engines
// and reconnect them so they are not struggling"): the CPU tier's one
// shared warm worker is split into dedicated capacity pools behind
// the same owned-model endpoint contract, so one engine family's
// burst cannot take another family's seats.
// - house:    the EXISTING service (elevate-owned-cpu-llm, min 1 /
//             max 6) — PARIS repair + crew lanes + diagnostics. Its
//             deploy stays with deploy-owned-cpu-model.mjs; this
//             script never touches it.
// - customer: NEW elevate-owned-cpu-llm-customer (min 0 / max 4) —
//             Invicta studio chat + customer jobs. Scale-to-zero at
//             stage 1: a warm floor (~+$158/mo, the same reservation
//             price as the house instance) is an owner spend decision
//             and is NOT enabled here.
// - build:    NEW elevate-owned-cpu-llm-build (min 0 / max 2) —
//             Course Builder + Dev Studio jobs. Queued batch work
//             tolerates a cold start; scale-to-zero permanently.
// Pools deploy from the house service's CURRENTLY SERVING image
// digest — the identical, already-accepted worker build — so a pool
// release never rebuilds or re-accepts the model. The deploy
// discipline (readiness from the created revision's own Ready
// condition, explicit promotion, refuse success unless the created
// revision serves 100%) mirrors deploy-owned-cpu-model.mjs, whose
// incident history wrote those rules.
export const CPU_POOLS=Object.freeze({
 customer:Object.freeze({pool:'customer',service:'elevate-owned-cpu-llm-customer',minInstances:0,maxInstances:4,concurrency:4}),
 build:Object.freeze({pool:'build',service:'elevate-owned-cpu-llm-build',minInstances:0,maxInstances:2,concurrency:4}),
});
const MODEL_IDENTITY=`elevate-llm-runtime@${PROJECT}.iam.gserviceaccount.com`;
const DEPLOY_IDENTITY=`elevate-github-deploy@${PROJECT}.iam.gserviceaccount.com`;
const SECRET='elevate-owned-llm-token';
const fail=code=>{throw Error('CPU_POOL_RELEASE_'+code);};

export function poolProfile(pool) {
 const profile=CPU_POOLS[pool];
 if(!profile)fail('POOL_UNVERIFIED');
 return profile;
}

export function poolDeploymentArguments(pool,digest) {
 const profile=poolProfile(pool);
 if(!/^sha256:[a-f0-9]{64}$/.test(digest))fail('IMMUTABLE_IMAGE_REQUIRED');
 return ['run','deploy',profile.service,'--project',PROJECT,'--region',CPU_REGION,
  '--image',`us-central1-docker.pkg.dev/${PROJECT}/elevate/owned-cpu-llm@${digest}`,
  '--service-account',MODEL_IDENTITY,'--port','8080','--cpu','8','--memory','16Gi',
  '--min-instances',String(profile.minInstances),'--max-instances',String(profile.maxInstances),
  '--concurrency',String(profile.concurrency),'--timeout','300s','--cpu-boost','--no-cpu-throttling',
  '--update-env-vars='+Object.entries(CPU_CACHE_ENV).map(([key,value])=>key+'='+value).join(','),
  '--startup-probe','httpGet.path=/health,httpGet.port=8080,periodSeconds=10,timeoutSeconds=5,failureThreshold=24',
  '--set-secrets',`LLM_WORKER_SECRET=${SECRET}:latest`,'--no-allow-unauthenticated','--quiet'];
}

export function poolPromotionArguments(pool,revision) {
 const profile=poolProfile(pool);
 if(!new RegExp(`^${profile.service}-[a-z0-9-]+$`).test(revision??''))fail('PROMOTION_REVISION_UNVERIFIED');
 return ['run','services','update-traffic',profile.service,'--project',PROJECT,'--region',CPU_REGION,
  '--to-revisions='+revision+'=100','--quiet'];
}

export function poolServiceUrlPattern(pool) {
 const profile=poolProfile(pool);
 return new RegExp(`^https://${profile.service}-[a-z0-9.-]+\\.run\\.app$`);
}

/** The image digest the house service's serving revision runs — the
 * only image a pool may deploy, so pools never introduce an
 * unaccepted worker build. */
export function servingHouseImageDigest(houseService,houseRevisionResource) {
 const traffic=(houseService?.status?.traffic??[]).filter(item=>item.percent>0);
 if(traffic.length!==1||traffic[0].percent!==100)fail('HOUSE_SERVING_UNVERIFIED');
 const serving=traffic[0].revisionName;
 const containers=houseRevisionResource?.spec?.containers??houseRevisionResource?.spec?.template?.spec?.containers??[];
 const image=containers[0]?.image??'';
 const digest=/@(?<digest>sha256:[a-f0-9]{64})$/.exec(image)?.groups?.digest;
 if(!digest)fail('HOUSE_IMAGE_DIGEST_UNVERIFIED');
 return {servingRevision:serving,digest};
}

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function deployCpuPool({pool,run=google,pollIntervalMs=10000,readinessTimeoutMs=300000,servingTimeoutMs=120000}={}) {
 const profile=poolProfile(pool);
 const service=profile.service;
 const trace={createdRevision:null,previousRevision:null,createdReadyStatus:null,createdReadyReason:null,alreadyServing:false,promotionIssued:false,promotionApplied:false,servingRevision:null,lastCommandFailure:null,missingInvokers:null,healedInvokers:[]};
 const tracedRun=args=>{
  try{return run(args);}
  catch(error){
   trace.lastCommandFailure={command:args.slice(0,3).join(' '),code:error.code??null,message:String(error.message??'').slice(0,300),...(error.stderrTail?{stderrTail:error.stderrTail}:{})};
   throw error;
  }
 };
 const describe=()=>JSON.parse(tracedRun(['run','services','describe',service,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
 const describeRevision=(targetService,name)=>JSON.parse(tracedRun(['run','revisions','describe',name,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
 try{
  // Source image: the house service's serving revision, read live.
  const house=JSON.parse(tracedRun(['run','services','describe','elevate-owned-cpu-llm','--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const houseTraffic=(house.status?.traffic??[]).filter(item=>item.percent>0);
  const houseServingName=houseTraffic.length===1&&houseTraffic[0].percent===100?houseTraffic[0].revisionName:null;
  if(!houseServingName)fail('HOUSE_SERVING_UNVERIFIED');
  const houseRevision=describeRevision('elevate-owned-cpu-llm',houseServingName);
  const {digest}=servingHouseImageDigest(house,houseRevision);
  // Invoker policy seed: the pool must be invocable by exactly the
  // principals that can invoke the house service today. Direct
  // service-level bindings are mirrored below; access the house
  // enjoys through INHERITED project-level grants needs no mirror —
  // a fresh service in the same project inherits the same effective
  // access (the house activation's own note: reviewPrivateModelPolicy
  // reports principalsWithoutServiceBinding rather than failing,
  // because effective permissions may be inherited). The first live
  // run proved the point: the house policy carries no direct
  // run.invoker binding for the deploy identity at all, yet the
  // deploy identity operates the service — its access is inherited.
  const housePolicy=JSON.parse(tracedRun(['run','services','get-iam-policy','elevate-owned-cpu-llm','--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const houseInvokers=(housePolicy.bindings??[]).filter(binding=>binding.role==='roles/run.invoker'&&!binding.condition).flatMap(binding=>binding.members??[]);

  let previousReadyRevision=null;
  let exists=true;
  try{previousReadyRevision=describe().status?.latestReadyRevisionName??null;}catch{exists=false;previousReadyRevision=null;}
  trace.previousRevision=previousReadyRevision;
  tracedRun(poolDeploymentArguments(pool,digest));
  let resource=describe();
  const base=resource.status?.url;
  if(!poolServiceUrlPattern(pool).test(base??''))fail('SERVICE_URL_UNVERIFIED');
  const container=resource.spec?.template?.spec?.containers?.[0];
  const limits=container?.resources?.limits;
  if(resource.spec?.template?.spec?.serviceAccountName!==MODEL_IDENTITY||limits?.cpu!=='8'||limits?.memory!=='16Gi'||limits?.['nvidia.com/gpu'])fail('RESOURCE_READBACK_FAILED');
  const annotations=resource.spec?.template?.metadata?.annotations??{};
  if(Number(annotations['autoscaling.knative.dev/minScale']??0)!==profile.minInstances)fail('MIN_SCALE_READBACK_FAILED');
  if(Number(annotations['autoscaling.knative.dev/maxScale']??0)!==profile.maxInstances)fail('MAX_SCALE_READBACK_FAILED');
  // Mirror the house invoker set onto the pool service: a new Cloud
  // Run service starts IAM-private with no invokers at all (the
  // fresh-service case), and an existing service can DRIFT from the
  // house set when the house policy gains a direct invoker the pool
  // never received — the Dec 29, 2026 warm-on-arrival activation run
  // proved the drift case, failing this check on the customer
  // service hours after stage 1 had mirrored it cleanly. The mirror
  // therefore ENSURES the set: grant whatever is missing (additive,
  // run.invoker only, members copied from the house's own direct
  // set), re-read, and only then let the completeness check judge.
  // Healed members are named on the trace and the report — a heal
  // is a reported fact, not a silent patch.
  const readPolicy=()=>JSON.parse(tracedRun(['run','services','get-iam-policy',service,'--project',PROJECT,'--region',CPU_REGION,'--format=json']));
  const invokersOf=policy=>(policy.bindings??[]).filter(binding=>binding.role==='roles/run.invoker'&&!binding.condition).flatMap(binding=>binding.members??[]);
  let policy=readPolicy();
  let missingInvokers=houseInvokers.filter(member=>!invokersOf(policy).includes(member));
  if(missingInvokers.length){
   trace.missingInvokers=[...missingInvokers];
   for(const member of missingInvokers){
    tracedRun(['run','services','add-iam-policy-binding',service,'--project',PROJECT,'--region',CPU_REGION,`--member=${member}`,'--role=roles/run.invoker','--condition=None','--quiet']);
    trace.healedInvokers.push(member);
   }
   policy=readPolicy();
   missingInvokers=houseInvokers.filter(member=>!invokersOf(policy).includes(member));
  }
  const admin=JSON.parse(tracedRun(['run','services','describe','elevate-admin-migration','--project',PROJECT,'--region','us-central1','--format=json']));
  const adminIdentity=admin.spec?.template?.spec?.serviceAccountName;
  const invocation=reviewPrivateModelPolicy(policy,adminIdentity);
  if(missingInvokers.length)fail('INVOKER_MIRROR_INCOMPLETE');

  const createdRevision=resource.status?.latestCreatedRevisionName??null;
  trace.createdRevision=createdRevision;
  const routedAfterDeploy=(resource.status?.traffic??[]).filter(item=>item.percent>0);
  const alreadyServing=Boolean(createdRevision)&&routedAfterDeploy.length===1&&routedAfterDeploy[0]?.revisionName===createdRevision&&routedAfterDeploy[0]?.percent===100;
  trace.alreadyServing=alreadyServing;
  let createdReady=false;
  if(createdRevision&&createdRevision!==previousReadyRevision&&!alreadyServing){
   const deadline=Date.now()+readinessTimeoutMs;
   for(;;){
    const condition=describeRevision(service,createdRevision).status?.conditions?.find(item=>item.type==='Ready');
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
   trace.promotionIssued=true;
   tracedRun(poolPromotionArguments(pool,createdRevision));
   promotionApplied=true;
   trace.promotionApplied=true;
   resource=describe();
   const settleDeadline=Date.now()+servingTimeoutMs;
   while((resource.status?.traffic??[]).some(item=>item.revisionName===createdRevision&&item.percent===100)&&resource.status?.latestReadyRevisionName!==createdRevision&&Date.now()<settleDeadline){
    await pause(pollIntervalMs);
    resource=describe();
   }
  }
  const servingRevision=resource.status?.latestReadyRevisionName;
  trace.servingRevision=servingRevision??null;
  const routed=(resource.status?.traffic??[]).filter(item=>item.percent>0);
  if(!createdRevision||servingRevision!==createdRevision||(previousReadyRevision&&createdRevision===previousReadyRevision)||routed.length!==1||routed[0]?.revisionName!==servingRevision||routed[0]?.percent!==100)fail('REVISION_NOT_SERVING');
  return {pool,service,region:CPU_REGION,url:base,revision:servingRevision,previousRevision:previousReadyRevision,imageDigest:digest,houseServingRevision:houseServingName,minInstances:profile.minInstances,maxInstances:profile.maxInstances,concurrency:profile.concurrency,promotionRequired:!alreadyServing,promotionApplied,createdRevision,createdReadyStatus:trace.createdReadyStatus,createdReadyReason:trace.createdReadyReason,promotionTrace:trace,...invocation,mirroredInvokers:houseInvokers.length,healedInvokers:trace.healedInvokers,productionEndpointChanged:false};
 }catch(error){
  if(!error.promotionTrace)error.promotionTrace=trace;
  throw error;
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 deployCpuPool({pool:process.env.CPU_POOL}).then(report=>{
  console.log(JSON.stringify(report));
  if(report.url&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'pool_url='+report.url+'\n');
  if(report.revision&&process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'pool_revision='+report.revision+'\n');
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,'\nCPU pool release evidence ('+report.pool+'):\n```json\n'+JSON.stringify(report,null,2)+'\n```\n');
 }).catch(error=>{console.error(JSON.stringify({operation:'cpu_pool_release',pool:process.env.CPU_POOL??null,code:error.message?.startsWith('CPU_POOL_RELEASE_')?error.message:error.code||'pool_release_failed',...(error.promotionTrace?{promotionTrace:error.promotionTrace}:{})}));process.exitCode=1;});
}

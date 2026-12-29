import {pathToFileURL} from 'node:url';
import {google,loadGoogleConfig,PROJECT,validateConfig} from './runtime-config.mjs';
import {CPU_REGION} from './deploy-owned-cpu-model.mjs';
import {CPU_POOLS} from './deploy-owned-cpu-pools.mjs';

// Engine separation activation (Dec 29, 2026): additive pool stamping,
// modeled directly on configureOwnedModelGpuTier in
// activate-owned-cpu-model.mjs. Stamping a pool writes ONLY that
// pool's URL key (ELEVATE_LLM_<POOL>_CPU_URL) into each component's
// runtime configuration and service env — the shared
// ELEVATE_LLM_CPU_URL / ELEVATE_LLM_URL connection, the tier flags,
// and every other key are deliberately untouched, so an unstamped
// family keeps resolving exactly as it does today and a stamped one
// gains its own seats. The pool bearer stays the shared worker token
// secret reference (stage 1: one worker build, one bearer — the
// split is capacity, not credentials), so no secret VALUES are
// written here at all.
// Components: admin + lms + marketing + store consume pools through
// the provider; ultimate-worker is the Course Builder worker's own
// config document (its ELEVATE_LLM_BUILD_CPU_URL is what its
// build-pool routing resolves).
export const POOL_COMPONENTS=['admin','lms','marketing','store','ultimate-worker'];
const OWNED_MODEL_TOKEN_SECRET='elevate-owned-llm-token';
const IDENTITY_RE=/^[a-z0-9-]+@elegant-racer-299721\.iam\.gserviceaccount\.com$/;
const fail=code=>{throw Error('CPU_POOL_ACTIVATION_'+code);};

export const POOL_URL_ENV_KEYS=Object.freeze({
 house:'ELEVATE_LLM_HOUSE_CPU_URL',
 customer:'ELEVATE_LLM_CUSTOMER_CPU_URL',
 build:'ELEVATE_LLM_BUILD_CPU_URL',
});

// Activation targets all three pools: house is the EXISTING service
// (stamping it only NAMES the endpoint every legacy caller already
// resolves to, so house routing becomes explicit in configuration),
// customer and build are the new services from CPU_POOLS.
export const POOL_TARGETS=Object.freeze({
 house:Object.freeze({pool:'house',service:'elevate-owned-cpu-llm',region:CPU_REGION}),
 customer:Object.freeze({pool:'customer',service:CPU_POOLS.customer.service,region:CPU_REGION}),
 build:Object.freeze({pool:'build',service:CPU_POOLS.build.service,region:CPU_REGION}),
});

export function poolTarget(pool,base) {
 const target=POOL_TARGETS[pool];
 if(!target)return null;
 // The house service name is a PREFIX of the customer/build service
 // names (elevate-owned-cpu-llm vs elevate-owned-cpu-llm-customer),
 // so the house pattern must refuse the sibling pools' suffixes or
 // a customer URL would validate as the house endpoint.
 const suffix=pool==='house'?'(?!customer-|build-)[a-z0-9.-]+':'[a-z0-9.-]+';
 const pattern=new RegExp(`^https://${target.service}-${suffix}\\.run\\.app$`);
 if(!pattern.test(base??''))return null;
 return target;
}

/** The additive stamp: the pool URL key and nothing else changes. */
export function preparePoolConfiguration(config,component,pool,base) {
 if(!poolTarget(pool,base))fail('ENDPOINT_UNVERIFIED');
 const key=POOL_URL_ENV_KEYS[pool];
 return validateConfig({...config,runtimeEnvironment:{...config.runtimeEnvironment,[key]:base}},component);
}

function ensureOwnedModelSecretReader(run,member) {
 const policy=JSON.parse(run(['secrets','get-iam-policy',OWNED_MODEL_TOKEN_SECRET,'--project',PROJECT,'--format=json']));
 if(policy.bindings?.some(binding=>binding.role==='roles/secretmanager.secretAccessor'&&!binding.condition&&binding.members?.includes(member)))return;
 run(['secrets','add-iam-policy-binding',OWNED_MODEL_TOKEN_SECRET,'--project',PROJECT,`--member=${member}`,'--role=roles/secretmanager.secretAccessor','--condition=None','--quiet']);
}

export async function configureOwnedModelPool({pool,base,run=google,components=POOL_COMPONENTS,region='us-central1'}={}) {
 const target=poolTarget(pool,base);
 if(!target)fail('ENDPOINT_UNVERIFIED');
 const key=POOL_URL_ENV_KEYS[pool];
 // The pool service must be private and actually serving the URL
 // being stamped before any component is pointed at it.
 const modelService=JSON.parse(run(['run','services','describe',target.service,'--project',PROJECT,'--region',target.region,'--format=json']));
 if(modelService.status?.url!==base)fail('ENDPOINT_NOT_OWNED');
 const modelTraffic=(modelService.status?.traffic??[]).filter(item=>item.percent>0);
 if(modelTraffic.length!==1||modelTraffic[0].percent!==100)fail('POOL_NOT_SERVING');
 const results=[];
 for(const component of components) {
  // The Course Builder worker is a Cloud Run JOB (elevate-course-builder,
  // us-central1 — lib/gcp/direct-course-worker-launch.ts), not a
  // service: it has no elevate-ultimate-worker-migration service, no
  // traffic spec, and its env lives on the job definition. The first
  // live activation proved this by failing 'not_found' on exactly
  // that component after the four services stamped cleanly. The job
  // path below stamps its config document and updates the job's env
  // and the pool invoker grant for the job's own identity.
  const isWorkerJob=component==='ultimate-worker';
  const service=isWorkerJob?'elevate-course-builder':`elevate-${component}-migration`;
  try {
   const original=loadGoogleConfig(component,run);
   const next=preparePoolConfiguration(original,component,pool,base);
   const payload=JSON.stringify(next);
   const added=JSON.parse(run(['secrets','versions','add',`elevate-${component}-runtime-config`,'--project',PROJECT,'--data-file=-','--format=json'],payload));
   const version=added.name?.split('/').at(-1);
   if(!/^\d+$/.test(version??'')||run(['secrets','versions','access',version,'--secret',`elevate-${component}-runtime-config`,'--project',PROJECT])!==payload)
    {results.push({component,service,configured:false,code:'POOL_CONFIGURATION_READBACK_FAILED'});continue;}
   let identity;
   if(isWorkerJob){
    const job=JSON.parse(run(['run','jobs','describe',service,'--project',PROJECT,'--region','us-central1','--format=json']));
    identity=job.spec?.template?.spec?.template?.spec?.serviceAccountName;
   } else {
    const describe=JSON.parse(run(['run','services','describe',service,'--project',PROJECT,'--region',region,'--format=json']));
    identity=describe.spec?.template?.spec?.serviceAccountName;
   }
   if(!IDENTITY_RE.test(identity??'')){results.push({component,service,configured:false,code:'CONSUMER_IDENTITY_UNVERIFIED'});continue;}
   ensureOwnedModelSecretReader(run,`serviceAccount:${identity}`);
   if(isWorkerJob){
    run(['run','jobs','update',service,'--project',PROJECT,'--region','us-central1',
     `--update-env-vars=${key}=${base}`,
     `--update-secrets=ELEVATE_LLM_CPU_SECRET=${OWNED_MODEL_TOKEN_SECRET}:latest`,'--quiet']);
   } else {
    run(['run','services','update',service,'--project',PROJECT,'--region',region,
     `--update-env-vars=${key}=${base}`,
     `--update-secrets=ELEVATE_LLM_CPU_SECRET=${OWNED_MODEL_TOKEN_SECRET}:latest`,'--quiet']);
   }
   let invokerGranted=false;
   try {
    run(['run','services','add-iam-policy-binding',target.service,'--project',PROJECT,'--region',target.region,`--member=serviceAccount:${identity}`,'--role=roles/run.invoker','--condition=None','--quiet']);
    invokerGranted=true;
   } catch(error) { invokerGranted=false; }
   let trafficRouted=false;
   if(!isWorkerJob){
    try {
     run(['run','services','update-traffic',service,'--project',PROJECT,'--region',region,'--to-latest','--quiet']);
     const routed=JSON.parse(run(['run','services','describe',service,'--project',PROJECT,'--region',region,'--format=json']));
     trafficRouted=Boolean(routed.status?.traffic?.some(item=>item.latestRevision===true&&item.percent>0));
    } catch(error) { trafficRouted=false; }
   }
   results.push({component,service,identity,version,configured:true,invokerGranted,trafficRouted,...(isWorkerJob?{targetKind:'job'}:{})});
  } catch(error) {
   results.push({component,service,configured:false,code:error.message?.startsWith('CPU_POOL_ACTIVATION_')?error.message:(error.code||'pool_configuration_failed')});
  }
 }
 return results;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 const pool=process.env.CPU_POOL;
 const base=process.env.CPU_POOL_URL;
 configureOwnedModelPool({pool,base}).then(results=>{
  console.log(JSON.stringify({pool,base,results}));
  if(results.some(result=>!result.configured))process.exitCode=1;
 }).catch(error=>{console.error(JSON.stringify({operation:'cpu_pool_activation',pool:pool??null,code:error.message?.startsWith('CPU_POOL_ACTIVATION_')?error.message:error.code||'pool_activation_failed'}));process.exitCode=1;});
}

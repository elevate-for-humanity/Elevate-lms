import test from 'node:test';
import assert from 'node:assert/strict';
import {POOL_URL_ENV_KEYS,poolTarget,preparePoolConfiguration,configureOwnedModelPool} from './activate-owned-cpu-pools.mjs';

const customerUrl='https://elevate-owned-cpu-llm-customer-aabnh2y32a-ue.a.run.app';
const buildUrl='https://elevate-owned-cpu-llm-build-aabnh2y32a-ue.a.run.app';
const houseUrl='https://elevate-owned-cpu-llm-aabnh2y32a-ue.a.run.app';

test('pool targets accept only the pool\u2019s own service URL',()=>{
 assert.equal(poolTarget('customer',customerUrl).service,'elevate-owned-cpu-llm-customer');
 assert.equal(poolTarget('build',buildUrl).service,'elevate-owned-cpu-llm-build');
 assert.equal(poolTarget('customer',buildUrl),null);
 assert.equal(poolTarget('customer',houseUrl),null);
 assert.equal(poolTarget('house',houseUrl).service,'elevate-owned-cpu-llm');
 assert.equal(poolTarget('house',customerUrl),null);
 assert.equal(poolTarget('nope',houseUrl),null);
 assert.equal(POOL_URL_ENV_KEYS.customer,'ELEVATE_LLM_CUSTOMER_CPU_URL');
 assert.equal(POOL_URL_ENV_KEYS.build,'ELEVATE_LLM_BUILD_CPU_URL');
});

test('the pool stamp is additive: only the pool URL key changes',()=>{
 const config={version:1,component:'lms',runtimeEnvironment:{ELEVATE_LLM_CPU_URL:houseUrl,ELEVATE_LLM_URL:houseUrl,PARIS_GPU_ENABLED:'true',UNRELATED:'keep'},volumes:[],runtimeFiles:{}};
 const next=preparePoolConfiguration(config,'lms','customer',customerUrl);
 assert.equal(next.runtimeEnvironment.ELEVATE_LLM_CUSTOMER_CPU_URL,customerUrl);
 assert.equal(next.runtimeEnvironment.ELEVATE_LLM_CPU_URL,houseUrl);
 assert.equal(next.runtimeEnvironment.PARIS_GPU_ENABLED,'true');
 assert.equal(next.runtimeEnvironment.UNRELATED,'keep');
 assert.throws(()=>preparePoolConfiguration(config,'lms','customer',buildUrl),/ENDPOINT_UNVERIFIED/);
});

function configFor(component){
 return {version:1,component,runtimeEnvironment:{ELEVATE_LLM_CPU_URL:houseUrl},volumes:[],runtimeFiles:{}};
}
function fakeRun(){
 const store=new Map();
 const calls=[];
 const run=(args,input)=>{
  calls.push(args);
  const joined=args.join(' ');
  if(args[0]==='run'&&args[2]==='describe'&&args[3]==='elevate-owned-cpu-llm-customer'){
   return JSON.stringify({status:{url:customerUrl,traffic:[{revisionName:'elevate-owned-cpu-llm-customer-00001-abc',percent:100}]}});
  }
  if(args[0]==='secrets'&&args[1]==='versions'&&args[2]==='access'){
   const secret=args[args.indexOf('--secret')+1]??'';
   const component=secret.replace('elevate-','').replace('-runtime-config','');
   if(args.includes('latest'))return JSON.stringify(store.get(component)??configFor(component));
   return JSON.stringify(store.get(component));
  }
  if(args[0]==='secrets'&&args[1]==='versions'&&args[2]==='add'){
   const secret=args[3]??'';
   const component=secret.replace('elevate-','').replace('-runtime-config','');
   store.set(component,JSON.parse(input));
   return JSON.stringify({name:`projects/484736877039/secrets/${secret}/versions/7`});
  }
  if(args[0]==='secrets'&&args[1]==='get-iam-policy')return JSON.stringify({bindings:[{role:'roles/secretmanager.secretAccessor',members:['serviceAccount:elevate-lms-runtime@elegant-racer-299721.iam.gserviceaccount.com','serviceAccount:elevate-admin-runtime@elegant-racer-299721.iam.gserviceaccount.com']}]});
  if(args[0]==='secrets'&&args[1]==='add-iam-policy-binding')return '';
  if(args[0]==='run'&&args[1]==='jobs'&&args[2]==='describe'){
   return JSON.stringify({spec:{template:{spec:{template:{spec:{serviceAccountName:'elevate-course-worker-runtime@elegant-racer-299721.iam.gserviceaccount.com'}}}}}});
  }
  if(args[0]==='run'&&args[1]==='jobs'&&args[2]==='update')return '';
  if(args[0]==='run'&&args[2]==='describe'){
   const component=args[3].replace('elevate-','').replace('-migration','');
   return JSON.stringify({spec:{template:{spec:{serviceAccountName:`elevate-${component}-runtime@elegant-racer-299721.iam.gserviceaccount.com`}}},status:{traffic:[{latestRevision:true,percent:100}]}});
  }
  if(args[0]==='run'&&(args[2]==='update'||args[2]==='add-iam-policy-binding'||args[2]==='update-traffic'))return '';
  throw Error('Unexpected command: '+joined);
 };
 return {run,calls,store};
}

test('configureOwnedModelPool stamps every component, grants invokers, and routes traffic',async()=>{
 const {run,calls,store}=fakeRun();
 const results=await configureOwnedModelPool({pool:'customer',base:customerUrl,run,components:['lms','admin']});
 assert.deepEqual(results.map(result=>result.configured),[true,true]);
 for(const component of ['lms','admin']){
  assert.equal(store.get(component).runtimeEnvironment.ELEVATE_LLM_CUSTOMER_CPU_URL,customerUrl);
  assert.equal(store.get(component).runtimeEnvironment.ELEVATE_LLM_CPU_URL,houseUrl);
 }
 const grants=calls.filter(args=>args[2]==='add-iam-policy-binding'&&args[3]==='elevate-owned-cpu-llm-customer');
 assert.equal(grants.length,2);
});

test('configureOwnedModelPool stamps the course worker through its Cloud Run job, not a service',async()=>{
 const {run,calls,store}=fakeRun();
 const results=await configureOwnedModelPool({pool:'customer',base:customerUrl,run,components:['ultimate-worker']});
 assert.equal(results.length,1);
 assert.equal(results[0].configured,true);
 assert.equal(results[0].targetKind,'job');
 assert.equal(results[0].service,'elevate-course-builder');
 assert.equal(store.get('ultimate-worker').runtimeEnvironment.ELEVATE_LLM_CUSTOMER_CPU_URL,customerUrl);
 const jobUpdates=calls.filter(args=>args[1]==='jobs'&&args[2]==='update');
 assert.equal(jobUpdates.length,1);
 assert.ok(jobUpdates[0].some(arg=>arg.includes('ELEVATE_LLM_CUSTOMER_CPU_URL='+customerUrl)));
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,0);
});

test('configureOwnedModelPool refuses a pool URL that is not serving',async()=>{
 const {run}=fakeRun();
 await assert.rejects(configureOwnedModelPool({pool:'build',base:buildUrl,run,components:['lms']}),/ENDPOINT_NOT_OWNED/);
});

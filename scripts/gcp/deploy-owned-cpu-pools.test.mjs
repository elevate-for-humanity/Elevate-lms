import test from 'node:test';
import assert from 'node:assert/strict';
import {CPU_POOLS,poolDeploymentArguments,poolPromotionArguments,poolServiceUrlPattern,servingHouseImageDigest,deployCpuPool} from './deploy-owned-cpu-pools.mjs';
const digest='sha256:'+'a'.repeat(64);

test('pool profiles: customer and build are scale-to-zero with bounded ceilings',()=>{
 assert.equal(CPU_POOLS.customer.service,'elevate-owned-cpu-llm-customer');
 assert.equal(CPU_POOLS.customer.minInstances,0);
 assert.equal(CPU_POOLS.customer.maxInstances,4);
 assert.equal(CPU_POOLS.build.service,'elevate-owned-cpu-llm-build');
 assert.equal(CPU_POOLS.build.minInstances,0);
 assert.equal(CPU_POOLS.build.maxInstances,2);
 assert.throws(()=>poolDeploymentArguments('house',digest),/POOL_UNVERIFIED/);
});

test('pool deployment arguments are immutable-image, private, and carry the pool envelope',()=>{
 const args=poolDeploymentArguments('customer',digest);
 for(const flag of ['--region','--cpu','--memory','--concurrency','--min-instances','--max-instances','--no-allow-unauthenticated','--quiet'])assert.ok(args.includes(flag),flag);
 assert.equal(args[args.indexOf('--min-instances')+1],'0');
 assert.equal(args[args.indexOf('--max-instances')+1],'4');
 assert.ok(args.some(arg=>arg.includes('@'+digest)));
 assert.ok(!args.some(arg=>/allUsers|--gpu/.test(arg)));
 assert.throws(()=>poolDeploymentArguments('customer','latest'),/IMMUTABLE_IMAGE/);
 const buildArgs=poolDeploymentArguments('build',digest);
 assert.equal(buildArgs[buildArgs.indexOf('--max-instances')+1],'2');
});

test('promotion arguments name only the pool\u2019s own revisions',()=>{
 assert.deepEqual(poolPromotionArguments('build','elevate-owned-cpu-llm-build-00001-abc'),
  ['run','services','update-traffic','elevate-owned-cpu-llm-build','--project','elegant-racer-299721','--region','us-east1','--to-revisions=elevate-owned-cpu-llm-build-00001-abc=100','--quiet']);
 assert.throws(()=>poolPromotionArguments('build','elevate-owned-cpu-llm-00001-abc'),/PROMOTION_REVISION_UNVERIFIED/);
 assert.throws(()=>poolPromotionArguments('build',undefined),/PROMOTION_REVISION_UNVERIFIED/);
});

test('pool URL pattern accepts only the pool\u2019s own run.app host',()=>{
 assert.ok(poolServiceUrlPattern('customer').test('https://elevate-owned-cpu-llm-customer-aabnh2y32a-ue.a.run.app'));
 assert.ok(!poolServiceUrlPattern('customer').test('https://elevate-owned-cpu-llm-aabnh2y32a-ue.a.run.app'));
 assert.ok(!poolServiceUrlPattern('build').test('https://elevate-owned-cpu-llm-customer-aabnh2y32a-ue.a.run.app'));
});

test('the source image is the house serving revision\u2019s digest, and only a 100% single-route serving counts',()=>{
 const house={status:{traffic:[{revisionName:'elevate-owned-cpu-llm-00007-xyz',percent:100}]}};
 const revision={spec:{containers:[{image:'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@'+digest}]}};
 assert.deepEqual(servingHouseImageDigest(house,revision),{servingRevision:'elevate-owned-cpu-llm-00007-xyz',digest});
 assert.throws(()=>servingHouseImageDigest({status:{traffic:[{revisionName:'a',percent:50},{revisionName:'b',percent:50}]}},revision),/HOUSE_SERVING_UNVERIFIED/);
 assert.throws(()=>servingHouseImageDigest(house,{spec:{containers:[{image:'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm:latest'}]}}),/HOUSE_IMAGE_DIGEST_UNVERIFIED/);
});

const modelIdentity='elevate-llm-runtime@elegant-racer-299721.iam.gserviceaccount.com';
const deployIdentity='serviceAccount:elevate-github-deploy@elegant-racer-299721.iam.gserviceaccount.com';
const adminIdentity='elevate-admin-migration@elegant-racer-299721.iam.gserviceaccount.com';
const componentIdentity='serviceAccount:elevate-lms-runtime@elegant-racer-299721.iam.gserviceaccount.com';
const houseInvokers=[deployIdentity,componentIdentity];
function poolServiceResource({service,url,latestReady,latestCreated,traffic,minScale=0,maxScale=4}){
 return {status:{url,latestReadyRevisionName:latestReady,latestCreatedRevisionName:latestCreated,traffic},
  spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':String(minScale),'autoscaling.knative.dev/maxScale':String(maxScale)}},spec:{serviceAccountName:modelIdentity,containers:[{resources:{limits:{cpu:'8',memory:'16Gi'}}}]}}}};
}
function fakeRun({pool,created,createdReady=true,preexisting=false,invokers=houseInvokers,poolInvokers=null}){
 const service=CPU_POOLS[pool].service;
 const url=`https://${service}-aabnh2y32a-ue.a.run.app`;
 const oldRevision=`${service}-00001-aaa`;
 let state=preexisting
  ? poolServiceResource({service,url,latestReady:oldRevision,latestCreated:oldRevision,traffic:[{revisionName:oldRevision,percent:100}],minScale:CPU_POOLS[pool].minInstances,maxScale:CPU_POOLS[pool].maxInstances})
  : null;
 const calls=[];
 const poolMembers=new Set(poolInvokers??(preexisting?invokers:[]));
 const run=args=>{
  calls.push(args);
  const joined=args.join(' ');
  if(args[1]==='services'&&args[2]==='describe'&&args[3]==='elevate-owned-cpu-llm'){
   return JSON.stringify({status:{url:'https://elevate-owned-cpu-llm-aabnh2y32a-ue.a.run.app',traffic:[{revisionName:'elevate-owned-cpu-llm-00007-xyz',percent:100}]}});
  }
  if(args[1]==='revisions'&&args[2]==='describe'&&args[3]==='elevate-owned-cpu-llm-00007-xyz'){
   return JSON.stringify({spec:{containers:[{image:'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@'+digest}]}});
  }
  if(args[1]==='services'&&args[2]==='get-iam-policy'&&args[3]==='elevate-owned-cpu-llm'){
   return JSON.stringify({bindings:[{role:'roles/run.invoker',members:invokers}]});
  }
  if(args[1]==='services'&&args[2]==='describe'&&args[3]==='elevate-admin-migration'){
   return JSON.stringify({spec:{template:{spec:{serviceAccountName:adminIdentity}}}});
  }
  if(args[1]==='deploy'&&args[2]===service){
   state=preexisting
    ? poolServiceResource({service,url,latestReady:oldRevision,latestCreated:created,traffic:[{revisionName:oldRevision,percent:100}],minScale:CPU_POOLS[pool].minInstances,maxScale:CPU_POOLS[pool].maxInstances})
    : poolServiceResource({service,url,latestReady:created,latestCreated:created,traffic:[{revisionName:created,percent:100}],minScale:CPU_POOLS[pool].minInstances,maxScale:CPU_POOLS[pool].maxInstances});
   return '';
  }
  if(args[1]==='services'&&args[2]==='describe'&&args[3]===service){
   if(!state)throw Object.assign(Error('not found'),{code:'not_found'});
   return JSON.stringify(state);
  }
  if(args[1]==='services'&&args[2]==='add-iam-policy-binding'&&args[3]===service){
   const memberArg=args.find(arg=>arg.startsWith('--member='));
   if(memberArg)poolMembers.add(memberArg.slice('--member='.length));
   return '';
  }
  if(args[1]==='services'&&args[2]==='get-iam-policy'&&args[3]===service){
   return JSON.stringify({bindings:[{role:'roles/run.invoker',members:[...poolMembers]}]});
  }
  if(args[1]==='revisions'&&args[2]==='describe'&&args[3]===created){
   return JSON.stringify({status:{conditions:[{type:'Ready',...(createdReady?{status:'True'}:{status:'False',reason:'ContainerMissing'})}]}});
  }
  if(args[1]==='services'&&args[2]==='update-traffic'&&args[3]===service){
   state=poolServiceResource({service,url,latestReady:created,latestCreated:created,traffic:[{revisionName:created,percent:100}],minScale:CPU_POOLS[pool].minInstances,maxScale:CPU_POOLS[pool].maxInstances});
   return '';
  }
  throw Error('Unexpected command: '+joined);
 };
 return {run,calls,url,oldRevision};
}

test('first pool deploy mirrors the house invoker set and serves the created revision',async()=>{
 const created='elevate-owned-cpu-llm-customer-00001-abc';
 const {run,calls,url}=fakeRun({pool:'customer',created});
 const report=await deployCpuPool({pool:'customer',run,pollIntervalMs:1,readinessTimeoutMs:1000,servingTimeoutMs:1000});
 assert.equal(report.url,url);
 assert.equal(report.revision,created);
 assert.equal(report.imageDigest,digest);
 assert.equal(report.houseServingRevision,'elevate-owned-cpu-llm-00007-xyz');
 assert.equal(report.minInstances,0);
 assert.equal(report.mirroredInvokers,houseInvokers.length);
 const grants=calls.filter(args=>args[2]==='add-iam-policy-binding');
 assert.equal(grants.length,houseInvokers.length);
});

test('pool deploy proceeds when the house policy has no direct invokers (access is inherited, as the first live run proved)',async()=>{
 const created='elevate-owned-cpu-llm-customer-00001-abc';
 const {run,calls}=fakeRun({pool:'customer',created,invokers:[]});
 const report=await deployCpuPool({pool:'customer',run,pollIntervalMs:1,readinessTimeoutMs:1000,servingTimeoutMs:1000});
 assert.equal(report.revision,created);
 assert.equal(report.mirroredInvokers,0);
 assert.equal(calls.filter(args=>args[2]==='add-iam-policy-binding').length,0);
});

test('pool deploy heals invoker drift on an existing service and names the healed member',async()=>{
 const created='elevate-owned-cpu-llm-customer-00002-bbb';
 const {run,calls}=fakeRun({pool:'customer',created,createdReady:true,preexisting:true,poolInvokers:[deployIdentity]});
 const report=await deployCpuPool({pool:'customer',run,pollIntervalMs:1,readinessTimeoutMs:1000,servingTimeoutMs:1000});
 assert.equal(report.revision,created);
 assert.deepEqual(report.healedInvokers,[componentIdentity]);
 const grants=calls.filter(args=>args[2]==='add-iam-policy-binding');
 assert.equal(grants.length,1);
 assert.ok(grants[0].some(arg=>arg===`--member=${componentIdentity}`));
});

test('pool deploy refuses success when the created revision never readies',async()=>{
 const created='elevate-owned-cpu-llm-build-00002-bbb';
 const {run,calls}=fakeRun({pool:'build',created,createdReady:false,preexisting:true});
 await assert.rejects(deployCpuPool({pool:'build',run,pollIntervalMs:1,readinessTimeoutMs:50,servingTimeoutMs:50}),/REVISION_NOT_SERVING/);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,0);
});

test('pool deploy promotes a ready created revision when traffic stays pinned to the old one',async()=>{
 const created='elevate-owned-cpu-llm-build-00002-bbb';
 const {run,calls}=fakeRun({pool:'build',created,createdReady:true,preexisting:true});
 const report=await deployCpuPool({pool:'build',run,pollIntervalMs:1,readinessTimeoutMs:1000,servingTimeoutMs:1000});
 assert.equal(report.revision,created);
 assert.equal(report.promotionApplied,true);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,1);
 assert.equal(calls.filter(args=>args[2]==='add-iam-policy-binding').length,0);
});

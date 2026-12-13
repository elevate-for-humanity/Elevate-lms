import test from 'node:test';
import assert from 'node:assert/strict';
import {privateCpuDeploymentArguments,privateCpuPromotionArguments,reviewPrivateModelPolicy,preflightPrivateCpuRelease,deployPrivateCpuCandidate} from './deploy-owned-cpu-model.mjs';
const admin='elevate-admin-runtime@elegant-racer-299721.iam.gserviceaccount.com';
test('CPU release is immutable, bounded, keeps one warm instance and never enables public access or GPUs',()=>{
 const args=privateCpuDeploymentArguments('sha256:'+'a'.repeat(64));
 for(const pair of [['--region','us-east1'],['--cpu','8'],['--memory','16Gi'],['--concurrency','2'],['--max-instances','3'],['--min','1'],['--min-instances','1']])assert.equal(args[args.indexOf(pair[0])+1],pair[1]);
 assert.ok(!args.some(arg=>/allow-unauthenticated|invoker-iam|--gpu|allUsers/.test(arg)));
 assert.ok(args.includes('--cpu-boost'));
 assert.ok(!args.includes('--no-cpu-boost'));
 assert.ok(args.includes('--no-cpu-throttling'));
 assert.ok(args.includes('--update-env-vars=LLAMA_ARG_CACHE_RAM=0,LLAMA_ARG_CTX_CHECKPOINTS=0'));
 assert.throws(()=>privateCpuDeploymentArguments('latest'),/IMMUTABLE_IMAGE/);
});
test('reports explicit service bindings without confusing them with effective IAM access',()=>{
 const required=reviewPrivateModelPolicy({bindings:[]},admin).requiredInvokers;
 assert.equal(required.length,2);
 assert.deepEqual(reviewPrivateModelPolicy({bindings:[{role:'roles/run.invoker',members:required.map(x=>'serviceAccount:'+x)}]},admin).principalsWithoutServiceBinding,[]);
 for(const member of ['allUsers','allAuthenticatedUsers'])assert.throws(()=>reviewPrivateModelPolicy({bindings:[{role:'roles/run.invoker',members:[member]}]},admin),/PUBLIC_ACCESS/);
});
const modelIdentity='elevate-llm-runtime@elegant-racer-299721.iam.gserviceaccount.com';
function serviceResource({latestReady,latestCreated,traffic}){return {status:{url:'https://elevate-owned-cpu-llm-aabnh2y32a-ue.a.run.app',latestReadyRevisionName:latestReady,latestCreatedRevisionName:latestCreated,traffic},spec:{template:{spec:{serviceAccountName:modelIdentity,containers:[{resources:{limits:{cpu:'8',memory:'16Gi'}}}]}}}};}
function deployRun({before,after}){
 let describes=0;
 return args=>{
  if(args[1]==='deploy')return '';
  if(args[1]==='services'&&args[2]==='update-traffic')return '';
  if(args[1]==='services'&&args[2]==='describe'){describes+=1;return JSON.stringify(describes===1?before:after);}
  if(args[1]==='services'&&args[2]==='get-iam-policy')return JSON.stringify({bindings:[{role:'roles/run.invoker',members:['serviceAccount:elevate-github-deploy@elegant-racer-299721.iam.gserviceaccount.com','serviceAccount:'+admin]}]});
  throw Error('Unexpected command: '+args.join(' '));
 };
}
const deployDigest='sha256:'+'b'.repeat(64);
const deployPreflight=async()=>({adminIdentity:admin});
const oldRevision='elevate-owned-cpu-llm-00003-quw';
test('deploy refuses success when the created revision never becomes ready and the old revision keeps all traffic',async()=>{
 const before=serviceResource({latestReady:oldRevision,latestCreated:oldRevision,traffic:[{revisionName:oldRevision,percent:100}]});
 // The 2026-12-12 incident shape: the template updated, latestCreated moved
 // to a revision that never readied, traffic never shifted — yet the old
 // code returned a success report naming the old revision.
 const after=serviceResource({latestReady:oldRevision,latestCreated:'elevate-owned-cpu-llm-00009-92d',traffic:[{revisionName:oldRevision,percent:100},{revisionName:'elevate-owned-cpu-llm-00010-xad',tag:'elevate-owned-cpu-llm-mem'}]});
 await assert.rejects(deployPrivateCpuCandidate({digest:deployDigest,run:deployRun({before,after}),preflight:deployPreflight}),/REVISION_NOT_SERVING/);
});
test('deploy refuses success when the new revision is ready but traffic still routes to the old revision',async()=>{
 const before=serviceResource({latestReady:oldRevision,latestCreated:oldRevision,traffic:[{revisionName:oldRevision,percent:100}]});
 // The promotion is issued, but this fake's readback never moves traffic —
 // a promotion that does not take must still fail the release.
 const after=serviceResource({latestReady:'elevate-owned-cpu-llm-00004-abc',latestCreated:'elevate-owned-cpu-llm-00004-abc',traffic:[{revisionName:oldRevision,percent:100}]});
 await assert.rejects(deployPrivateCpuCandidate({digest:deployDigest,run:deployRun({before,after}),preflight:deployPreflight}),/REVISION_NOT_SERVING/);
});
test('promotion arguments route exactly the created revision to 100 percent and reject foreign names',()=>{
 assert.deepEqual(privateCpuPromotionArguments('elevate-owned-cpu-llm-00010-wv4'),
  ['run','services','update-traffic','elevate-owned-cpu-llm','--project','elegant-racer-299721','--region','us-east1','--to-revisions=elevate-owned-cpu-llm-00010-wv4=100','--quiet']);
 assert.throws(()=>privateCpuPromotionArguments('elevate-admin-migration-00774-dbd'),/PROMOTION_REVISION_UNVERIFIED/);
 assert.throws(()=>privateCpuPromotionArguments(undefined),/PROMOTION_REVISION_UNVERIFIED/);
});
// A stateful fake of the live service across one deploy: gcloud run deploy
// updates the template and creates the revision but — because production
// traffic is pinned to a named revision — never touches the traffic spec.
function liveServiceRun({created,createdReady=true,promotionTakesEffect=true}={}){
 const staged='elevate-owned-cpu-llm-00010-xad';
 const pinned=[{revisionName:oldRevision,percent:100},{revisionName:staged,tag:'elevate-owned-cpu-llm-mem'}];
 let state=serviceResource({latestReady:oldRevision,latestCreated:oldRevision,traffic:pinned});
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[1]==='deploy'){
   state=serviceResource({latestReady:createdReady?created:oldRevision,latestCreated:created,traffic:pinned});
   return '';
  }
  if(args[1]==='services'&&args[2]==='update-traffic'){
   assert.deepEqual(args,privateCpuPromotionArguments(created));
   if(promotionTakesEffect)state=serviceResource({latestReady:created,latestCreated:created,traffic:[{revisionName:created,percent:100},{revisionName:staged,tag:'elevate-owned-cpu-llm-mem'}]});
   return '';
  }
  if(args[1]==='services'&&args[2]==='describe')return JSON.stringify(state);
  if(args[1]==='services'&&args[2]==='get-iam-policy')return JSON.stringify({bindings:[{role:'roles/run.invoker',members:['serviceAccount:elevate-github-deploy@elegant-racer-299721.iam.gserviceaccount.com','serviceAccount:'+admin]}]});
  throw Error('Unexpected command: '+args.join(' '));
 };
 return {run,calls};
}
test('deploy promotes the created revision when deploy leaves traffic pinned to the old revision',async()=>{
 // The 2026-12-13 incident shape end to end: revision 00010-wv4 created
 // ready, traffic pinned to 00003-quw with the memory tag alongside. The
 // explicit promotion is the only thing that writes wv4 into the traffic
 // spec; with it, the guard passes and the report names wv4.
 const {run,calls}=liveServiceRun({created:'elevate-owned-cpu-llm-00010-wv4'});
 const report=await deployPrivateCpuCandidate({digest:deployDigest,run,preflight:deployPreflight});
 assert.equal(report.revision,'elevate-owned-cpu-llm-00010-wv4');
 assert.equal(report.previousRevision,oldRevision);
 assert.equal(report.promotionRequired,true);
 assert.equal(report.promotionApplied,true);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,1);
});
test('deploy fails closed when the promotion is issued but traffic never moves',async()=>{
 const {run,calls}=liveServiceRun({created:'elevate-owned-cpu-llm-00010-wv4',promotionTakesEffect:false});
 await assert.rejects(deployPrivateCpuCandidate({digest:deployDigest,run,preflight:deployPreflight}),/REVISION_NOT_SERVING/);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,1);
});
test('deploy never promotes a created revision that is not ready, and leaves production traffic untouched',async()=>{
 const {run,calls}=liveServiceRun({created:'elevate-owned-cpu-llm-00009-92d',createdReady:false});
 await assert.rejects(deployPrivateCpuCandidate({digest:deployDigest,run,preflight:deployPreflight}),/REVISION_NOT_SERVING/);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,0);
});
test('deploy issues no promotion when the created revision already serves all traffic',async()=>{
 const before=serviceResource({latestReady:oldRevision,latestCreated:oldRevision,traffic:[{revisionName:oldRevision,percent:100}]});
 const after=serviceResource({latestReady:'elevate-owned-cpu-llm-00004-abc',latestCreated:'elevate-owned-cpu-llm-00004-abc',traffic:[{revisionName:'elevate-owned-cpu-llm-00004-abc',percent:100}]});
 const calls=[];
 const baseRun=deployRun({before,after});
 const run=args=>{calls.push(args);return baseRun(args);};
 const report=await deployPrivateCpuCandidate({digest:deployDigest,run,preflight:deployPreflight});
 assert.equal(report.revision,'elevate-owned-cpu-llm-00004-abc');
 assert.equal(report.promotionRequired,false);
 assert.equal(report.promotionApplied,false);
 assert.equal(calls.filter(args=>args[2]==='update-traffic').length,0);
});
test('deploy reports the new revision once it is ready and receiving all traffic',async()=>{
 const before=serviceResource({latestReady:oldRevision,latestCreated:oldRevision,traffic:[{revisionName:oldRevision,percent:100}]});
 const after=serviceResource({latestReady:'elevate-owned-cpu-llm-00004-abc',latestCreated:'elevate-owned-cpu-llm-00004-abc',traffic:[{revisionName:'elevate-owned-cpu-llm-00004-abc',percent:100}]});
 const report=await deployPrivateCpuCandidate({digest:deployDigest,run:deployRun({before,after}),preflight:deployPreflight});
 assert.equal(report.revision,'elevate-owned-cpu-llm-00004-abc');
 assert.equal(report.previousRevision,oldRevision);
 assert.equal(report.imageDigest,deployDigest);
});
test('missing existing model identity blocks before compute, configuration or IAM mutations',async()=>{
 const calls=[];
 const run=(args)=>{calls.push(args);if(args.includes('elevate-admin-runtime-config'))return JSON.stringify({version:1,component:'admin',runtimeEnvironment:{ELEVATE_LLM_SECRET:'a'.repeat(32)},volumes:[],runtimeFiles:{}});throw Object.assign(Error('blocked'),{code:'not_found'});};
 await assert.rejects(preflightPrivateCpuRelease({run}));
 assert.ok(calls.every(args=>!args.some(x=>['deploy','update','add','create','add-iam-policy-binding'].includes(x))));
});

test('preflight budgets the complete new model envelope without dropping the old serving bound',async()=>{
 const model='elevate-llm-runtime@elegant-racer-299721.iam.gserviceaccount.com';
 const fixture='a'.repeat(32);
 const calls=[];
 const run=args=>{
   calls.push(args);
   if(args.includes('elevate-admin-runtime-config'))return JSON.stringify({version:1,component:'admin',runtimeEnvironment:{ELEVATE_LLM_SECRET:fixture},volumes:[],runtimeFiles:{}});
   if(args[0]==='iam')return model;
   if(args[0]==='secrets'&&args[1]==='get-iam-policy')return JSON.stringify({bindings:[{role:'roles/secretmanager.secretAccessor',members:['serviceAccount:'+model,'serviceAccount:'+admin]}]});
   if(args[0]==='run'&&args[1]==='services')return JSON.stringify({spec:{template:{spec:{serviceAccountName:admin}}}});
   if(args[0]==='secrets'&&args[1]==='versions')return fixture;
   throw Error('Unexpected command');
 };
 const capacity=({region,task,taskCount})=>{
   assert.equal(region,'us-east1');
   assert.equal(taskCount,3);
   assert.deepEqual(task.containers,[{resources:{limits:{cpu:'8',memory:'16Gi'}}}]);
   // Old 2 x 4 CPU / 8 GiB plus all 3 new slots: 32 CPU / 64 GiB.
   const required={cpu:8000+8000*taskCount,memory:(16+16*taskCount)*2**30};
   const granted={cpu:20000,memory:40*2**30};
   return {required,granted,fits:required.cpu<=granted.cpu&&required.memory<=granted.memory};
 };
 await assert.rejects(preflightPrivateCpuRelease({run,capacity}),/REGIONAL_CAPACITY_REQUIRED/);
 const accepted=await preflightPrivateCpuRelease({run,capacity:args=>({...capacity(args),granted:{cpu:32000,memory:64*2**30},fits:true})});
 assert.equal(accepted.capacity.required.cpu,32000);
 assert.equal(accepted.capacity.required.memory,64*2**30);
 assert.ok(calls.every(args=>!args.some(x=>['deploy','update','add','create','add-iam-policy-binding'].includes(x))));
});

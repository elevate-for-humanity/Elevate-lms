import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {repairStudioPublicRoute,inspectStudioHostRoute,planStudioHostPatch} from './repair-studio-public-route.mjs';
import {STUDIO_RUNTIME_INPUTS} from './plan-approved-studio-release.mjs';

const project='elegant-racer-299721',region='us-central1',zone='us-central1-a';
const ref='https://www.googleapis.com/compute/v1/projects/'+project;
const api='https://compute.googleapis.com/compute/v1/projects/'+project+'/';
const canonical='https://elevate-studio-browser-aabnh2y32a-uc.a.run.app',publicUrl='https://browser.elevateforhumanity.org';
const sha='a'.repeat(40),approved='b'.repeat(40),digest='sha256:'+'c'.repeat(64);
const revision='elevate-studio-browser-00099-zez';
const image='us-central1-docker.pkg.dev/'+project+'/elevate/studio-browser@'+digest;
const vmName='elevate-studio-browser-trial',mapPath='global/urlMaps/elevate-public-routes';
const groupPath='zones/'+zone+'/instanceGroups/elevate-studio-browser-group';
const memberPath=groupPath+'/listInstances';
const oldBackend='global/backendServices/elevate-studio-browser-backend';
const backendPath='global/backendServices/elevate-studio-browser-cloud-run-backend';
const negPath='regions/'+region+'/networkEndpointGroups/elevate-studio-browser-cloud-run-neg';
const secret='fixture-studio-secret-not-production',token='fixture-google-token-not-production';
const owner='EFH Studio public route; protected Google release controller; v1';
const clone=value=>structuredClone(value);
const ready=()=>({service:'studio-browser',ready:true,commit:sha,activeSessions:1,browserGeneration:1,
 browserLaunchTimestamp:'2026-12-20T18:58:11.488Z',providerAuthStorage:{ready:true,persistent:true},
 workspaceRecovery:{ready:true,persistent:true,storage:{ready:true,persistent:true},lastSaveError:null},
 browserWorkspaceRecovery:{ready:true,persistent:true},terminalRecovery:{ready:true,persistent:true}});

function fixture(){
 const f={events:[],writes:[],commands:[],admissions:0,mapReads:0,publicReads:0,
  env:{GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',
   GITHUB_WORKFLOW_REF:'elevate-for-humanity/Elevate-lms/.github/workflows/release-approved-google-web.yml@refs/heads/main',
   GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:approved,REQUESTED_SHA:approved,
   GOOGLE_RELEASE_HOLD:'false',STUDIO_CANDIDATE_ONLY:'false',GITHUB_OUTPUT:'/unused-output'},
  map:{name:'elevate-public-routes',fingerprint:'initial-map',defaultService:ref+'/global/backendServices/elevate-marketing-backend',
   hostRules:[{hosts:['www.elevateforhumanity.org'],pathMatcher:'marketing'},
    {hosts:['browser.elevateforhumanity.org'],pathMatcher:'studio-browser'}],
   pathMatchers:[{name:'marketing',defaultService:ref+'/global/backendServices/elevate-marketing-backend',pathRules:[{paths:['/test'],service:ref+'/global/backendServices/testing'}]},
    {name:'studio-browser',defaultService:ref+'/'+oldBackend}]},
  vm:{name:vmName,status:'TERMINATED',zone:ref+'/zones/'+zone,labels:{purpose:'studio-browser-ready'},disks:[
   {source:ref+'/zones/'+zone+'/disks/studio-boot',boot:true,autoDelete:true},
   {source:ref+'/zones/'+zone+'/disks/elevate-studio-browser-auth-trial',boot:false,autoDelete:false}]},
  old:{name:'elevate-studio-browser-backend',selfLink:ref+'/'+oldBackend,loadBalancingScheme:'EXTERNAL',protocol:'HTTP',
   backends:[{group:ref+'/zones/'+zone+'/instanceGroups/elevate-studio-browser-group'}],healthChecks:[ref+'/global/healthChecks/legacy']},
  group:{kind:'compute#instanceGroup',name:'elevate-studio-browser-group',selfLink:ref+'/'+groupPath,zone:ref+'/zones/'+zone,id:'12345',size:1},
  neg:null,backend:null,health:ready(),scheme:'EXTERNAL',members:[{instance:ref+'/zones/'+zone+'/instances/'+vmName}],
  resource:{metadata:{name:'elevate-studio-browser'},status:{url:canonical,traffic:[{revisionName:revision,percent:100}]}},
  revision:{metadata:{name:revision,labels:{'serving.knative.dev/service':'elevate-studio-browser'}},
   status:{conditions:[{type:'Ready',status:'True'}]},spec:{containers:[{image,env:[{name:'GIT_SHA',value:sha},
    {name:'STUDIO_BROWSER_SECRET',valueFrom:{secretKeyRef:{name:'studio-browser-shared-secret',key:'latest'}}}]}]}}};
 f.options={env:f.env,wait:async()=>{},
  admit:async env=>{assert.equal(env,f.env);if(++f.admissions===f.denyAdmission)throw Error('STUDIO_APPROVED_SOURCE_REQUIRED');return {approvedSha:approved,candidateOnly:false};},
  runGit:args=>{f.commands.push(['git',...args]);if(args[0]==='merge-base')return '';
   assert.equal(args[0],'diff');assert.deepEqual(args.slice(args.indexOf('--')+1),[...STUDIO_RUNTIME_INPUTS]);return f.sourceDelta??'';},
  run:args=>{f.commands.push(['gcloud',...args]);
   if(args[0]==='auth'){assert.deepEqual(args,['auth','print-access-token']);return token;}
   if(args[0]==='secrets'){assert.equal(args[2],'access');return secret;}
   assert.equal(args[0],'run');assert.equal(args[2],'describe');
   if(args[1]==='services')return JSON.stringify(f.resource);
   assert.equal(args[1],'revisions');return JSON.stringify(f.revision);
  },
  request:async(url,options={})=>{
   const method=options.method??'GET';f.events.push({url,method});
   assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);
   if(!url.startsWith(api)){
    assert.ok(url.startsWith(canonical+'/')||url.startsWith(publicUrl+'/'));
    if(url.endsWith('/workspace/files')){
     assert.equal(method,'GET');
     const authenticated=options.headers?.['x-studio-browser-secret']===secret;
     if(authenticated)assert.deepEqual(options.headers,{'x-studio-browser-secret':secret});
     const isPublic=url.startsWith(publicUrl);
     return new Response('private fixture content never read',{status:isPublic&&f.publicAuthorizationFailure?200:
      authenticated?(f.canonicalAuthorizationFailure?403:200):401});
    }
    assert.ok(url.endsWith('/health'));assert.equal(method,'GET');
    if(url.startsWith(publicUrl)){
     f.publicReads++;
     if(f.healthyInitially||(f.map.pathMatchers[1].defaultService===ref+'/'+backendPath&&!f.publicFailure&&f.publicReads>(f.recoverAfter??0)))
      return Response.json({...f.health,...f.publicHealthDelta});
     return new Response('unconditional drop overload',{status:f.initialPublicStatus??503});
    }
    return Response.json({...f.health,...(f.writes.some(w=>w.method==='PATCH')?f.afterHealthDelta:{})});
   }
   assert.equal(options.headers.Authorization,'Bearer '+token);
   const path=url.slice(api.length).split('?')[0];
   f.beforeApi?.({path,method});
   // The documented listInstances POST is a read operation. It must not
   // satisfy the mutation mock or require a requestId.
   if(path===memberPath){
    assert.equal(method,'POST');assert.deepEqual(JSON.parse(options.body),{instanceState:'ALL'});
    if(f.memberHttpStatus)return new Response('{}',{status:f.memberHttpStatus});
    return Response.json({kind:'compute#instanceGroupsListInstances',items:clone(f.members),...(f.memberInventoryDelta??{})});
   }
   if(method==='GET'){
    if(path===mapPath){f.mapReads++;return Response.json(clone(f.map));}
    if(path==='zones/'+zone+'/instances/'+vmName)return Response.json(clone(f.vm));
    if(path===groupPath)return f.groupHttpStatus?new Response('{}',{status:f.groupHttpStatus}):Response.json(clone(f.group));
    if(path===oldBackend)return Response.json(clone(f.old));
    if(path===negPath)return f.neg?Response.json(clone(f.neg)):new Response('{}',{status:404});
    if(path===backendPath)return f.backend?Response.json(clone(f.backend)):new Response('{}',{status:404});
    if(path==='global/targetHttpsProxies')return Response.json({items:[{selfLink:ref+'/global/targetHttpsProxies/elevate-https-proxy',urlMap:ref+'/'+mapPath}],...(f.pagination?{nextPageToken:'more'}:{})});
    if(path==='global/forwardingRules')return Response.json({items:[{target:ref+'/global/targetHttpsProxies/elevate-https-proxy',portRange:'443-443',loadBalancingScheme:f.scheme,IPAddress:'34.110.235.233'}]});
    throw Error('Unexpected API GET '+path);
   }
   assert.ok(['POST','PATCH'].includes(method));assert.match(url,/\?requestId=[0-9a-f-]{36}$/);
   const body=JSON.parse(options.body);f.writes.push({path,method,body});
   let target;
   if(method==='POST'){
    if(path==='regions/'+region+'/networkEndpointGroups'){
     assert.equal(f.neg,null);f.neg={...body,selfLink:ref+'/'+negPath,region:ref+'/regions/'+region};target=negPath;
    }else{
     assert.equal(path,'global/backendServices');assert.equal(f.backend,null);
     f.backend={...body,selfLink:ref+'/'+backendPath,
      backends:body.backends.map(b=>({...b,balancingMode:'UTILIZATION',capacityScaler:1}))};target=backendPath;
    }
   }else{
    assert.equal(path,mapPath);
    if(f.rejectCas||body.fingerprint!==f.map.fingerprint)return new Response('{}',{status:412});
    if(f.rejectRollback&&f.writes.filter(w=>w.method==='PATCH').length>1)return new Response('{}',{status:403});
    f.map.pathMatchers=clone(body.pathMatchers);f.map.fingerprint='updated-'+f.writes.length;target=mapPath;
    f.afterPatch?.();
    if(f.uncertainPatch)throw Error('private request failure '+token);
   }
   return Response.json({name:'operation-'+f.writes.length,status:'DONE',targetLink:ref+'/'+target,
    ...(f.operationError?{error:{errors:[{message:'private operation failure '+secret}]}}:{})});
  }};
 return f;
}
const execute=f=>repairStudioPublicRoute(f.options);

test('import has no process, network or filesystem mutation side effects',()=>{
 const result=execFileSync(process.execPath,['--input-type=module','-e',String.raw`
 import {createRequire,syncBuiltinESMExports} from 'node:module';
 const require=createRequire(import.meta.url),deny=()=>{throw Error('unexpected side effect');};
 require('node:child_process').spawnSync=deny;require('node:child_process').execFileSync=deny;
 require('node:fs').appendFileSync=deny;syncBuiltinESMExports();globalThis.fetch=deny;
 await import(process.argv[1]);console.log('safe');`,new URL('./repair-studio-public-route.mjs',import.meta.url).href],{encoding:'utf8'});
 assert.equal(result.trim(),'safe');
});

test('repairs only the dead VM edge and retains the exact healthy browser process and active session',async()=>{
 const f=fixture(),original=clone(f.map),originalVm=clone(f.vm),result=await execute(f);
 assert.equal(result.publicBrowserReady,true);assert.equal(result.publicRuntimeMatches,true);
 assert.equal(result.routeChanged,true);assert.equal(result.runtimeReplaced,false);assert.equal(result.browserProcessPreserved,true);
 assert.equal(result.activeSessionsBefore,1);assert.equal(result.activeSessionsAfter,1);
 assert.equal(result.browserRevision,revision);assert.equal(result.browserCommit,sha);assert.equal(result.approvedSha,approved);
 assert.equal(result.imageDigest,digest);assert.equal(result.anonymousWorkspaceDenied,true);assert.equal(result.authorizedWorkspace,true);
 assert.deepEqual(f.map.hostRules,original.hostRules);assert.deepEqual(f.map.pathMatchers[0],original.pathMatchers[0]);
 assert.equal(f.map.defaultService,original.defaultService);assert.deepEqual(f.vm,originalVm);
 assert.equal(f.admissions,5);assert.equal(f.writes.length,3);
 assert.deepEqual(f.writes.map(w=>[w.method,w.path]),[['POST','regions/'+region+'/networkEndpointGroups'],['POST','global/backendServices'],['PATCH',mapPath]]);
 assert.ok(f.commands.every(c=>c[0]==='git'||c[1]==='auth'||c[1]==='secrets'||(c[1]==='run'&&c[3]==='describe')));
 assert.ok(f.events.every(e=>!/(?:session|exec|restart|delete|iam|disk|certificate|dns)/i.test(new URL(e.url).pathname)));
 assert.ok(!JSON.stringify(result).includes(secret));assert.ok(!JSON.stringify(result).includes(token));
 const body=f.writes[1].body;
 assert.deepEqual(body.backends,[{group:ref+'/'+negPath}]);assert.equal(body.healthChecks,undefined);assert.equal(body.timeoutSec,undefined);
 assert.deepEqual(f.writes[0].body.cloudRun,{service:'elevate-studio-browser'});
});

test('preserves the frontend EXTERNAL_MANAGED scheme',async()=>{
 const f=fixture();f.scheme=f.old.loadBalancingScheme='EXTERNAL_MANAGED';await execute(f);
 assert.equal(f.writes[1].body.loadBalancingScheme,'EXTERNAL_MANAGED');
});

test('an already healthy legacy edge makes no Compute, secret or runtime mutation',async()=>{
 const f=fixture();f.healthyInitially=true;f.vm.status='RUNNING';const result=await execute(f);
 assert.equal(result.routeChanged,false);assert.equal(result.publicBrowserReady,true);assert.equal(f.writes.length,0);
 assert.equal(f.commands.some(c=>c[1]==='auth'||c[1]==='secrets'),false);
});

test('a repeated invocation verifies the owned serverless route without creating duplicates',async()=>{
 const f=fixture();await execute(f);f.writes.length=0;f.publicReads=0;f.recoverAfter=2;
 const result=await execute(f);
 assert.equal(result.routeChanged,false);assert.equal(result.publicRuntimeMatches,true);assert.equal(f.writes.length,0);
});

for(const [title,change,error] of [
 ['direct candidate',f=>{f.env.STUDIO_CANDIDATE_ONLY='true';},/NATIVE_CONTROLLER_REQUIRED/],
 ['different controller',f=>{f.env.GITHUB_WORKFLOW_REF='other';},/NATIVE_CONTROLLER_REQUIRED/],
 ['CI rejected',f=>{f.denyAdmission=1;},/APPROVED_SOURCE_REQUIRED/],
 ['runtime source differs',f=>{f.sourceDelta='services/studio-browser/server.mjs';},/RUNTIME_RECONCILIATION_REQUIRED/],
 ['desired runtime config differs',f=>{f.sourceDelta='scripts/gcp/repair-studio-browser-cloud-run.mjs';},/RUNTIME_RECONCILIATION_REQUIRED/],
 ['public403',f=>{f.initialPublicStatus=403;},/FAILURE_REQUIRES_DIAGNOSIS_403/],
 ['running legacy VM',f=>{f.vm.status='RUNNING';},/LEGACY_VM_STATE_REQUIRES_REVIEW/],
 ['legacy VM ownership',f=>{f.vm.labels.purpose='another-owner';},/LEGACY_VM_STATE_REQUIRES_REVIEW/],
 ['legacy VM identity',f=>{f.vm.serviceAccounts=[{email:'other'}];},/LEGACY_VM_STATE_REQUIRES_REVIEW/],
 ['auto-delete legacy auth disk',f=>{f.vm.disks[1].autoDelete=true;},/LEGACY_VM_STATE_REQUIRES_REVIEW/],
 ['wrong legacy disk',f=>{f.vm.disks[1].source=ref+'/zones/'+zone+'/disks/other';},/LEGACY_VM_STATE_REQUIRES_REVIEW/],
 ['existing IAP',f=>{f.old.iap={enabled:true};},/BACKEND_POLICY_REQUIRES_REVIEW/],
 ['existing Cloud Armor',f=>{f.old.securityPolicy='protected-policy';},/BACKEND_POLICY_REQUIRES_REVIEW/],
 ['existing edge security policy',f=>{f.old.edgeSecurityPolicy='protected-edge-policy';},/BACKEND_POLICY_REQUIRES_REVIEW/],
 ['existing custom auth header',f=>{f.old.customRequestHeaders=['private-secret'];},/BACKEND_POLICY_REQUIRES_REVIEW/],
 ['extra legacy backend',f=>{f.old.backends.push(clone(f.old.backends[0]));},/BACKEND_POLICY_REQUIRES_REVIEW/],
 ['extra legacy VM member',f=>{f.members.push({instance:ref+'/zones/'+zone+'/instances/another-live-vm'});},/LEGACY_GROUP_UNVERIFIED/],
 ['wrong legacy VM member',f=>{f.members[0].instance=ref+'/zones/'+zone+'/instances/another-live-vm';},/LEGACY_GROUP_UNVERIFIED/],
 ['empty inventory conflicting with positive group size',f=>{f.members=[];},/LEGACY_GROUP_UNVERIFIED/],
 ['missing inventory conflicting with positive group size',f=>{f.memberInventoryDelta={items:undefined};},/LEGACY_GROUP_UNVERIFIED/],
 ['wrong group identity',f=>{f.group.selfLink=ref+'/zones/'+zone+'/instanceGroups/foreign-group';},/LEGACY_GROUP_METADATA_UNVERIFIED/],
 ['missing group size cannot prove emptiness',f=>{f.members=[];delete f.group.size;},/LEGACY_GROUP_METADATA_UNVERIFIED/],
 ['unavailable group metadata',f=>{f.groupHttpStatus=403;},/LEGACY_GROUP_METADATA_HTTP_403/],
 ['no-results warning with members',f=>{f.memberInventoryDelta={warning:{code:'NO_RESULTS_ON_PAGE'}};},/LEGACY_GROUP_INVENTORY_INCOMPLETE/],
 ['lookalike member URL',f=>{f.members[0].instance='https://other.example'+ref.slice('https://www.googleapis.com'.length)+'/zones/'+zone+'/instances/'+vmName;},/LEGACY_GROUP_UNVERIFIED/],
 ['page token',f=>{f.memberInventoryDelta={nextPageToken:'more-members'};},/LEGACY_GROUP_INVENTORY_INCOMPLETE/],
 ['partial warning',f=>{f.memberInventoryDelta={warning:{code:'PARTIAL_SUCCESS'}};},/LEGACY_GROUP_INVENTORY_INCOMPLETE/],
 ['invalid membership shape',f=>{f.memberInventoryDelta={items:null};},/LEGACY_GROUP_RESPONSE_UNVERIFIED/],
 ['wrong resource kind',f=>{f.memberInventoryDelta={kind:'unexpected'};},/LEGACY_GROUP_RESPONSE_UNVERIFIED/],
 ['membership IAM denied',f=>{f.memberHttpStatus=403;},/LEGACY_GROUP_HTTP_403/],
 ['membership resource missing',f=>{f.memberHttpStatus=404;},/LEGACY_GROUP_HTTP_404/],
 ['frontend scheme mismatch',f=>{f.scheme='EXTERNAL_MANAGED';},/FRONTEND_SCHEME_UNVERIFIED/],
 ['truncated frontend inventory',f=>{f.pagination=true;},/FRONTEND_INVENTORY_INCOMPLETE/],
 ['canonical credential rejects',f=>{f.canonicalAuthorizationFailure=true;},/AUTHORIZED_WORKSPACE_UNAVAILABLE/],
 ['unexpected secret reference',f=>{f.revision.spec.containers[0].env[1].valueFrom.secretKeyRef.name='other';},/CREDENTIAL_BINDING_UNVERIFIED/],
 ])test('rejects '+title+' before any infrastructure write',async()=>{
  const f=fixture();change(f);await assert.rejects(execute(f),error);assert.equal(f.writes.length,0);
 });

for(const [title,change] of [
 ['another host shares matcher',f=>{f.map.hostRules.push({hosts:['other.example'],pathMatcher:'studio-browser'});}],
 ['extra host in browser rule',f=>{f.map.hostRules[1].hosts.push('other.example');}],
 ['duplicate browser rule',f=>{f.map.hostRules.push(clone(f.map.hostRules[1]));}],
 ['path route policy',f=>{f.map.pathMatchers[1].pathRules=[{paths:['/*'],service:'other'}];}],
 ['header policy',f=>{f.map.pathMatchers[1].headerAction={};}],
 ['unknown backend',f=>{f.map.pathMatchers[1].defaultService=ref+'/global/backendServices/other';}],
 ])test('does not alter '+title,async()=>{const f=fixture();change(f);await assert.rejects(execute(f),/UNVERIFIED/);assert.equal(f.writes.length,0);});

test('patch is a fingerprint-conditioned replacement of only the owned backend pointer',()=>{
 const f=fixture(),before=clone(f.map),patch=planStudioHostPatch(f.map,ref+'/'+backendPath);
 assert.deepEqual(Object.keys(patch),['fingerprint','pathMatchers']);assert.equal(patch.fingerprint,before.fingerprint);
 assert.deepEqual(patch.pathMatchers[0],before.pathMatchers[0]);assert.deepEqual(f.map,before);
 assert.equal(inspectStudioHostRoute(before).migrated,false);
 assert.throws(()=>planStudioHostPatch(before,'https://other.example'),/PATCH_TARGET_UNVERIFIED/);
});

test('a fresh source admission rejection prevents public routing mutation',async()=>{
 const f=fixture();f.denyAdmission=5;await assert.rejects(execute(f),/APPROVED_SOURCE_REQUIRED/);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,0);
});

test('a VM started by another actor is never rerouted or stopped',async()=>{
 const f=fixture();let vmReads=0;f.beforeApi=({path})=>{if(path.endsWith('/instances/'+vmName)&&++vmReads===2)f.vm.status='RUNNING';};
 await assert.rejects(execute(f),/LEGACY_VM_STATE_REQUIRES_REVIEW/);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,0);assert.equal(f.vm.status,'RUNNING');
});

test('a stale map fingerprint fails without a retry or rollback write',async()=>{
 const f=fixture();f.rejectCas=true;await assert.rejects(execute(f),/COMPUTE_HTTP_412/);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,1);
 assert.equal(f.map.pathMatchers[1].defaultService,ref+'/'+oldBackend);
});

test('an operation error never becomes completed release evidence',async()=>{
 const f=fixture();f.operationError=true;await assert.rejects(execute(f),/COMPUTE_OPERATION_FAILED/);
 assert.equal(f.writes.length,1);
});

test('lost successful PATCH response is reconciled by reads with no duplicate write',async()=>{
 const f=fixture();f.uncertainPatch=true;const result=await execute(f);
 assert.equal(result.publicBrowserReady,true);assert.equal(result.writeAcknowledged,false);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,1);
});

for(const [title,change,error] of [
 ['public health remains503',f=>{f.publicFailure=true;},/HEALTH_HTTP_503/],
 ['anonymous public workspace exposed',f=>{f.publicAuthorizationFailure=true;},/ANONYMOUS_WORKSPACE_EXPOSED/],
 ['wrong public commit',f=>{f.publicHealthDelta={commit:'d'.repeat(40)};},/HEALTH_IDENTITY_OR_STORAGE_UNVERIFIED/],
 ['public storage not persistent',f=>{f.publicHealthDelta={providerAuthStorage:{ready:true,persistent:false}};},/HEALTH_IDENTITY_OR_STORAGE_UNVERIFIED/],
 ['browser process changed',f=>{f.afterHealthDelta={browserGeneration:2};},/BROWSER_PROCESS_CHANGED/],
 ])test('rolls back only its pointer when '+title,async()=>{
  const f=fixture(),before=clone(f.map);change(f);await assert.rejects(execute(f),error);
  assert.equal(f.writes.filter(w=>w.method==='PATCH').length,2);
  assert.deepEqual(f.map.pathMatchers,before.pathMatchers);assert.deepEqual(f.map.hostRules,before.hostRules);
  assert.equal(f.neg!==null,true);assert.equal(f.backend!==null,true);
 });

test('rollback retains unrelated changes from another actor',async()=>{
 const f=fixture();f.publicFailure=true;
 f.afterPatch=()=>{f.map.pathMatchers[0].description='concurrent approved edit';};
 await assert.rejects(execute(f),/HEALTH_HTTP_503/);
 assert.equal(f.map.pathMatchers[0].description,'concurrent approved edit');
 assert.equal(f.map.pathMatchers[1].defaultService,ref+'/'+oldBackend);
});

test('an uncertain routing write that fails verification is not overwritten by guessed rollback',async()=>{
 const f=fixture();f.uncertainPatch=true;f.publicFailure=true;
 await assert.rejects(execute(f),/WRITE_OUTCOME_UNCERTAIN/);assert.equal(f.writes.filter(w=>w.method==='PATCH').length,1);
});

test('rollback failures require review and never claim success',async()=>{
 const f=fixture();f.publicFailure=true;f.rejectRollback=true;
 await assert.rejects(execute(f),/ROLLBACK_REQUIRES_REVIEW/);
});

test('errors never expose credential-bearing provider messages',async()=>{
 const f=fixture();f.uncertainPatch=true;f.publicFailure=true;
 await assert.rejects(execute(f),error=>!error.message.includes(token)&&!error.message.includes(secret));
});

test('accepts the exact Compute API origin for the one verified stopped legacy VM without accepting a suffix',async()=>{
 const f=fixture();f.members[0].instance=api+'zones/'+zone+'/instances/'+vmName;
 const result=await execute(f);assert.equal(result.publicRuntimeMatches,true);
 const reads=f.events.filter(e=>e.url===api+memberPath);
 assert.equal(reads.length,3);assert.ok(reads.every(e=>e.method==='POST'));
 assert.ok(!f.commands.some(c=>c[1]==='compute'));
});


test('a confirmed empty exact legacy group can route to the preserved healthy Cloud Run browser',async()=>{
 for(const inventory of [{items:[]},{items:undefined,warning:{code:'NO_RESULTS_ON_PAGE'}}]){
  const g=fixture();g.members=[];g.group.size=0;g.memberInventoryDelta=inventory;
  const result=await repairStudioPublicRoute(g.options);
  assert.equal(result.publicBrowserReady,true);assert.equal(result.runtimeReplaced,false);
  assert.equal(g.writes.filter(x=>x.method==='PATCH').length,1);
  assert.equal(g.map.pathMatchers[1].defaultService,ref+'/'+backendPath);
 }
});
test('group replacement during route preparation stops before patch',async()=>{
 const f=fixture();let reads=0;f.beforeApi=({path,method})=>{if(path===groupPath&&method==='GET'&&++reads===2)f.group.id='54321';};
 await assert.rejects(repairStudioPublicRoute(f.options),/LEGACY_GROUP_CHANGED/);
 assert.equal(f.writes.filter(x=>x.method==='PATCH').length,0);
});

test('waits beyond the former short edge propagation window without a second write',async()=>{
 const f=fixture();let elapsed=0;const progress=[];
 f.recoverAfter=30;
 f.options.now=()=>elapsed;
 f.options.wait=async ms=>{elapsed+=ms;};
 f.options.reportProgress=value=>progress.push(value);
 const result=await execute(f);
 assert.equal(result.publicRuntimeMatches,true);assert.ok(result.publicChecks>24);
 assert.ok(result.propagationElapsedMs>=240000);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,1);
 assert.ok(progress.length>=4);assert.ok(progress.every(row=>row.status==='STUDIO_PUBLIC_ROUTE_HEALTH_HTTP_503'));
});

test('persistent 503 rolls back after a bounded propagation window',async()=>{
 const f=fixture();let elapsed=0;f.publicFailure=true;
 f.options.now=()=>elapsed;f.options.wait=async ms=>{elapsed+=ms;};
 await assert.rejects(execute(f),/HEALTH_HTTP_503/);
 assert.equal(elapsed,480000);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,2);
 assert.equal(f.map.pathMatchers[1].defaultService,ref+'/'+oldBackend);
});

test('an exact identity mismatch is not retried as propagation',async()=>{
 const f=fixture();let waited=0;f.publicHealthDelta={commit:'f'.repeat(40)};
 f.options.wait=async ms=>{waited+=ms;};
 await assert.rejects(execute(f),/HEALTH_IDENTITY_OR_STORAGE_UNVERIFIED/);
 assert.equal(waited,0);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,2);
});

test('never waits through a changed public route or replaces another owner',async()=>{
 const f=fixture();f.publicFailure=true;
 f.afterPatch=()=>{f.map.pathMatchers[1].defaultService=ref+'/'+oldBackend;};
 await assert.rejects(execute(f),/CUTOVER_ROUTE_NOT_VISIBLE/);
 assert.equal(f.writes.filter(w=>w.method==='PATCH').length,1);
});

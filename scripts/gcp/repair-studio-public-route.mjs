import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {google} from './runtime-config.mjs';
import {requireApprovedStudioRelease} from './require-approved-studio-release.mjs';
import {planApprovedStudioRelease,readServingBrowser} from './plan-approved-studio-release.mjs';

const project='elegant-racer-299721',region='us-central1',zone='us-central1-a';
const service='elevate-studio-browser',host='browser.elevateforhumanity.org';
const vm='elevate-studio-browser-trial',mapName='elevate-public-routes',matcherName='studio-browser';
const oldBackend='elevate-studio-browser-backend',oldGroup='elevate-studio-browser-group';
const negName='elevate-studio-browser-cloud-run-neg',backendName='elevate-studio-browser-cloud-run-backend';
const apiRoot='https://compute.googleapis.com/compute/v1/projects/'+project;
const refRoot='https://www.googleapis.com/compute/v1/projects/'+project;
const mapPath='global/urlMaps/'+mapName,backendPath='global/backendServices/'+backendName;
const negPath='regions/'+region+'/networkEndpointGroups/'+negName;
const owner='EFH Studio public route; protected Google release controller; v1';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const git=args=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000}).trim();
const copy=value=>structuredClone(value);
const nonempty=value=>Array.isArray(value)?value.length>0:Boolean(value);
const safe=code=>Error('STUDIO_PUBLIC_ROUTE_'+code);

// This deliberately accepts only the already-owned, single-host matcher.
// The shared URL map, its other hosts and the HTTPS frontend stay intact.
export function inspectStudioHostRoute(map){
 if(map?.name!==mapName||typeof map.fingerprint!=='string'||!map.fingerprint)throw safe('MAP_UNVERIFIED');
 const rules=(map.hostRules??[]).filter(row=>row.hosts?.includes(host));
 if(rules.length!==1||rules[0].hosts.length!==1||rules[0].pathMatcher!==matcherName||
    (map.hostRules??[]).filter(row=>row.pathMatcher===matcherName).length!==1)throw safe('HOST_OWNERSHIP_UNVERIFIED');
 const matches=(map.pathMatchers??[]).filter(row=>row.name===matcherName);
 if(matches.length!==1)throw safe('MATCHER_UNVERIFIED');
 const matcher=matches[0];
 if(Object.keys(matcher).some(key=>!['name','description','defaultService','pathRules','routeRules'].includes(key))||
    nonempty(matcher.pathRules)||nonempty(matcher.routeRules))throw safe('MATCHER_POLICY_UNVERIFIED');
 const old=refRoot+'/global/backendServices/'+oldBackend,next=refRoot+'/'+backendPath;
 if(![old,next].includes(matcher.defaultService))throw safe('BACKEND_OWNER_UNVERIFIED');
 return {matcher:copy(matcher),migrated:matcher.defaultService===next};
}

export function planStudioHostPatch(map,target){
 const route=inspectStudioHostRoute(map);
 if(![refRoot+'/global/backendServices/'+oldBackend,refRoot+'/'+backendPath].includes(target))throw safe('PATCH_TARGET_UNVERIFIED');
 return {fingerprint:map.fingerprint,pathMatchers:map.pathMatchers.map(row=>
  row.name===matcherName?{...row,defaultService:target}:copy(row))};
}

function inspectStoppedVm(instance){
 const disks=instance?.disks;
 if(instance?.name!==vm||instance.status!=='TERMINATED'||
    instance.zone!==refRoot+'/zones/'+zone||
    !['studio-isolation-trial','studio-browser-ready'].includes(instance.labels?.purpose)||
    nonempty(instance.serviceAccounts)||!Array.isArray(disks)||!disks.length||
    !disks.some(d=>d.source===refRoot+'/zones/'+zone+'/disks/elevate-studio-browser-auth-trial'&&d.boot===false&&d.autoDelete===false)||
    disks.some(d=>d.boot!==true&&d.autoDelete!==false))throw safe('LEGACY_VM_STATE_REQUIRES_REVIEW');
 return {name:instance.name,status:instance.status,disks:copy(disks)};
}

async function inspectLegacyGroup(api){
 // Compute listInstances is a read-only POST. Explicit ALL includes the
 // stopped, preserved legacy VM; do not depend on gcloud's presentation JSON.
 const path='zones/'+zone+'/instanceGroups/'+oldGroup+'/listInstances';
 let inventory;
 try{inventory=await api(path,{method:'POST',body:{instanceState:'ALL'}});}
 catch(error){
  const status=/^STUDIO_PUBLIC_ROUTE_COMPUTE_HTTP_(\d{3})$/.exec(error?.message||'');
  if(status)throw safe('LEGACY_GROUP_HTTP_'+status[1]);
  throw safe('LEGACY_GROUP_READ_UNVERIFIED');
 }
 // Google can omit items for an empty unmanaged group and return
 // NO_RESULTS_ON_PAGE. Do not infer emptiness from a malformed response:
 // corroborate the exact group resource and its explicit instance count.
 if(inventory?.kind!=='compute#instanceGroupsListInstances')
  throw safe('LEGACY_GROUP_RESPONSE_UNVERIFIED_KIND');
 if(inventory.nextPageToken||
    (inventory.warning&&inventory.warning.code!=='NO_RESULTS_ON_PAGE'))
  throw safe('LEGACY_GROUP_INVENTORY_INCOMPLETE');
 const omitted=inventory.items===undefined;
 if(!omitted&&!Array.isArray(inventory.items))
  throw safe('LEGACY_GROUP_RESPONSE_UNVERIFIED_ITEMS');
 const members=omitted?[]:inventory.items;
 if(inventory.warning&&members.length!==0)throw safe('LEGACY_GROUP_INVENTORY_INCOMPLETE');
 if(members.length>1)throw safe('LEGACY_GROUP_UNVERIFIED');
 let group;
 try{group=await api('zones/'+zone+'/instanceGroups/'+oldGroup);}
 catch(error){
  const status=/^STUDIO_PUBLIC_ROUTE_COMPUTE_HTTP_(\d{3})$/.exec(error?.message||'');
  if(status)throw safe('LEGACY_GROUP_METADATA_HTTP_'+status[1]);
  throw safe('LEGACY_GROUP_METADATA_UNVERIFIED');
 }
 const groupPath='/zones/'+zone+'/instanceGroups/'+oldGroup;
 if(group?.kind!=='compute#instanceGroup'||group.name!==oldGroup||
    ![refRoot+groupPath,apiRoot+groupPath].includes(group.selfLink)||
    ![refRoot+'/zones/'+zone,apiRoot+'/zones/'+zone].includes(group.zone)||
    !/^\d+$/.test(group.id||'')||!Number.isInteger(group.size))
  throw safe('LEGACY_GROUP_METADATA_UNVERIFIED');
 if(group.size!==members.length)throw safe('LEGACY_GROUP_UNVERIFIED');
 // An exactly identified empty legacy group is safe only because the old
 // backend, stopped VM and preserved disk are independently verified.
 if(members.length===0)return {id:group.id,size:0};
 const memberPath='/zones/'+zone+'/instances/'+vm;
 // Both Google Compute API origins are canonical; the full project, zone
 // and instance must match, never a suffix or an unqualified instance name.
 if(![refRoot+memberPath,apiRoot+memberPath].includes(members[0]?.instance))
  throw safe('LEGACY_GROUP_UNVERIFIED');
 return {id:group.id,size:1};
}

function inspectBackend(backend,{serverless,scheme}={}){
 const name=serverless?backendName:oldBackend;
 const group=serverless?refRoot+'/'+negPath:refRoot+'/zones/'+zone+'/instanceGroups/'+oldGroup;
 if(backend?.name!==name||backend.selfLink!==refRoot+'/global/backendServices/'+name||
    !['EXTERNAL','EXTERNAL_MANAGED'].includes(backend.loadBalancingScheme)||
    (scheme&&backend.loadBalancingScheme!==scheme)||backend.protocol!=='HTTP'||
    backend.backends?.length!==1||backend.backends[0].group!==group||
    backend.iap?.enabled===true||backend.securityPolicy||backend.edgeSecurityPolicy||
    nonempty(backend.customRequestHeaders)||nonempty(backend.customResponseHeaders)||backend.enableCDN===true||
    backend.securitySettings||backend.authorizationPolicy||backend.localityLbPolicies?.length)
  throw safe('BACKEND_POLICY_REQUIRES_REVIEW');
 // Compute can return inert VM-era defaults even for a serverless backend.
 // Never send them in a create request; accept only the documented defaults.
 if(serverless&&(backend.description!==owner||nonempty(backend.healthChecks)||
    ![undefined,'UTILIZATION'].includes(backend.backends[0].balancingMode)||
    ![undefined,1].includes(backend.backends[0].capacityScaler)))throw safe('SERVERLESS_BACKEND_UNVERIFIED');
 return backend.loadBalancingScheme;
}

function inspectNeg(neg){
 if(neg?.name!==negName||neg.selfLink!==refRoot+'/'+negPath||neg.description!==owner||
    neg.region!==refRoot+'/regions/'+region||neg.networkEndpointType!=='SERVERLESS'||
    neg.cloudRun?.service!==service||Object.keys(neg.cloudRun).some(key=>key!=='service')||
    neg.cloudFunction||neg.appEngine||neg.serverlessDeployment)throw safe('SERVERLESS_TARGET_UNVERIFIED');
}

async function health(url,request,expectedSha){
 let response;
 try{response=await request(url+'/health',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});}
 catch{throw safe('HEALTH_UNREACHABLE');}
 if(response.status!==200)throw safe('HEALTH_HTTP_'+response.status);
 if(response.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw safe('HEALTH_FORMAT_UNVERIFIED');
 let body;try{body=await response.json();}catch{throw safe('HEALTH_FORMAT_UNVERIFIED');}
 if(body?.service!=='studio-browser'||body.ready!==true||body.commit!==expectedSha||
    body.providerAuthStorage?.ready!==true||body.providerAuthStorage?.persistent!==true||
    body.workspaceRecovery?.ready!==true||body.workspaceRecovery?.persistent!==true||
    body.workspaceRecovery?.storage?.ready!==true||body.workspaceRecovery?.storage?.persistent!==true||
    body.workspaceRecovery.lastSaveError||body.browserWorkspaceRecovery?.ready!==true||
    body.browserWorkspaceRecovery?.persistent!==true||body.terminalRecovery?.ready!==true||
    body.terminalRecovery?.persistent!==true||!Number.isSafeInteger(body.activeSessions)||body.activeSessions<0||
    !Number.isSafeInteger(body.browserGeneration)||body.browserGeneration<1||
    typeof body.browserLaunchTimestamp!=='string'||!Number.isFinite(Date.parse(body.browserLaunchTimestamp)))
  throw safe('HEALTH_IDENTITY_OR_STORAGE_UNVERIFIED');
 return {commit:body.commit,activeSessions:body.activeSessions,browserGeneration:body.browserGeneration,
  browserLaunchTimestamp:body.browserLaunchTimestamp};
}

async function workspaceStatus(url,key,request){
 for(const [credential,status] of [[null,401],[key,200]]){
  let response;
  try{response=await request(url+'/workspace/files',{redirect:'error',cache:'no-store',
   signal:AbortSignal.timeout(20000),...(credential?{headers:{'x-studio-browser-secret':credential}}:{})});}
  catch{throw safe('WORKSPACE_UNREACHABLE');}
  await response.body?.cancel(); // Never inspect or log workspace filenames/content.
  if(response.status!==status)throw safe(credential?'AUTHORIZED_WORKSPACE_UNAVAILABLE':'ANONYMOUS_WORKSPACE_EXPOSED');
 }
}

export async function repairStudioPublicRoute({env=process.env,run=google,runGit=git,request=fetch,
 admit=requireApprovedStudioRelease,wait=pause,now=Date.now,reportProgress=()=>{}}={}){
 const caller='elevate-for-humanity/Elevate-lms/.github/workflows/release-approved-google-web.yml@refs/heads/main';
 if(env.GITHUB_WORKFLOW_REF!==caller||env.STUDIO_CANDIDATE_ONLY!=='false')throw safe('NATIVE_CONTROLLER_REQUIRED');
 const command=(program,args)=>program==='git'?runGit(args):run(args);
 const plan=await planApprovedStudioRelease({env,run:command,request,admit,writeOutput:()=>{}});
 if(plan.required)throw safe('RUNTIME_RECONCILIATION_REQUIRED');
 const serving=readServingBrowser(command);
 if(serving.sha!==plan.servingSha||serving.revision!==plan.servingRevision||serving.digest!==plan.servingImageDigest)
  throw safe('SERVING_RUNTIME_CHANGED');
 const beforeHealth=await health(serving.url,request,serving.sha);
 const report={approvedSha:plan.approvedSha,host,browserRevision:serving.revision,browserCommit:serving.sha,
  imageDigest:serving.digest,sourceCompatible:true,runtimeReplaced:false,credentialsChanged:false,
  activeSessionsBefore:beforeHealth.activeSessions};
 // An already-healthy legacy public route is left alone. Actual runtime and
 // Admin checks still run in the connected-runtime gate after this step.
 if(!plan.publicRouteRequired)return {...report,routeChanged:false,publicBrowserReady:true};
 if(plan.publicBrowserStatus!==503)throw safe('FAILURE_REQUIRES_DIAGNOSIS_'+(plan.publicBrowserStatus||'UNREACHABLE'));

 const token=run(['auth','print-access-token']);
 if(typeof token!=='string'||token.length<16||/[\r\n]/.test(token))throw safe('GOOGLE_IDENTITY_UNAVAILABLE');
 const api=async(path,{method='GET',body,missing=false}={})=>{
  let response;
  try{response=await request(apiRoot+'/'+path,{method,redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});}catch{throw safe('COMPUTE_REQUEST_UNCERTAIN');}
  if(response.status===404&&missing)return null;
  if(!response.ok)throw safe('COMPUTE_HTTP_'+response.status);
  try{return await response.json();}catch{throw safe('COMPUTE_RESPONSE_UNVERIFIED');}
 };
 const verifyOperation=(operation,target)=>{
  if(operation?.targetLink!==refRoot+'/'+target||!/^operation-[a-zA-Z0-9_-]+$/.test(operation.name||''))
   throw safe('COMPUTE_OPERATION_UNVERIFIED');
 };
 const finish=async(operation,target)=>{
  verifyOperation(operation,target);
  const prefix=target.startsWith('regions/')?'regions/'+region:'global';
  for(let count=0;count<30;count++){
   if(operation.error)throw safe('COMPUTE_OPERATION_FAILED');
   if(operation.status==='DONE')return;
   await wait(2000);operation=await api(prefix+'/operations/'+operation.name);
   if(operation?.targetLink!==refRoot+'/'+target)throw safe('COMPUTE_OPERATION_UNVERIFIED');
  }
  throw safe('COMPUTE_OPERATION_PENDING');
 };
 const readMap=()=>api(mapPath);
 let currentMap=await readMap(),route=inspectStudioHostRoute(currentMap);
 let previousVm,previousMatcher,scheme,previousGroup;
 const canonicalRevision=JSON.parse(run(['run','revisions','describe',serving.revision,
  '--region='+region,'--project='+project,'--format=json']));
 const secretRows=canonicalRevision.spec?.containers?.flatMap(c=>c.env??[]).filter(e=>e.name==='STUDIO_BROWSER_SECRET');
 if(canonicalRevision.metadata?.name!==serving.revision||secretRows?.length!==1)throw safe('CREDENTIAL_BINDING_UNVERIFIED');
 const ref=secretRows[0].valueFrom?.secretKeyRef;
 if(ref?.name!=='studio-browser-shared-secret'||!/^(latest|[0-9]+)$/.test(ref.key||'')||secretRows[0].value)
  throw safe('CREDENTIAL_BINDING_UNVERIFIED');
 const key=run(['secrets','versions','access',ref.key,'--secret='+ref.name,'--project='+project]);
 if(typeof key!=='string'||key.length<16||/[\r\n]/.test(key))throw safe('CREDENTIAL_UNAVAILABLE');
 await workspaceStatus(serving.url,key,request);

 if(!route.migrated){
  previousVm=inspectStoppedVm(await api('zones/'+zone+'/instances/'+vm));
  previousGroup=await inspectLegacyGroup(api);
  const legacy=await api('global/backendServices/'+oldBackend);
  scheme=inspectBackend(legacy);
  const [proxies,rules]=await Promise.all([api('global/targetHttpsProxies'),api('global/forwardingRules')]);
  if(proxies.nextPageToken||rules.nextPageToken)throw safe('FRONTEND_INVENTORY_INCOMPLETE');
  const owned=(proxies.items??[]).filter(p=>p.urlMap===refRoot+'/'+mapPath);
  const frontends=(rules.items??[]).filter(r=>owned.some(p=>p.selfLink===r.target)&&
   (['443','443-443'].includes(r.portRange)||r.ports?.includes('443')));
  if(!frontends.length||frontends.some(r=>r.loadBalancingScheme!==scheme))throw safe('FRONTEND_SCHEME_UNVERIFIED');
  const ensure=async(path,body,verify)=>{
   let resource=await api(path,{missing:true});
   if(!resource){
    await admit(env);
    const collection=path.slice(0,path.lastIndexOf('/'));
    await finish(await api(collection+'?requestId='+randomUUID(),{method:'POST',body}),path);
    resource=await api(path);
   }
   verify(resource);
  };
  await ensure(negPath,{name:negName,description:owner,networkEndpointType:'SERVERLESS',cloudRun:{service}},inspectNeg);
  await ensure(backendPath,{name:backendName,description:owner,protocol:'HTTP',loadBalancingScheme:scheme,
   backends:[{group:refRoot+'/'+negPath}],enableCDN:false,logConfig:{enable:true,sampleRate:1}},
   value=>inspectBackend(value,{serverless:true,scheme}));
  // Reread every mutable prerequisite immediately before the one routing write.
  // No browser, VM, disk, secret, certificate, DNS or IAM mutation is used.
  await admit(env);
  if(!isDeepStrictEqual(readServingBrowser(command),serving))throw safe('SERVING_RUNTIME_CHANGED');
  if(!isDeepStrictEqual(inspectStoppedVm(await api('zones/'+zone+'/instances/'+vm)),previousVm))throw safe('LEGACY_VM_CHANGED');
  if(!isDeepStrictEqual(await inspectLegacyGroup(api),previousGroup))throw safe('LEGACY_GROUP_CHANGED');
  inspectBackend(await api('global/backendServices/'+oldBackend),{scheme});
  inspectNeg(await api(negPath));
  inspectBackend(await api(backendPath),{serverless:true,scheme});
  currentMap=await readMap();route=inspectStudioHostRoute(currentMap);
  if(route.migrated)throw safe('CONCURRENT_ROUTE_CHANGE');
  previousMatcher=route.matcher;
 }else{
  inspectNeg(await api(negPath));
  inspectBackend(await api(backendPath),{serverless:true});
 }

 let writeAttempted=false,writeConfirmed=false;
 try{
  if(previousMatcher){
   const patch=planStudioHostPatch(currentMap,refRoot+'/'+backendPath);
   writeAttempted=true;
   try{
    const operation=await api(mapPath+'?requestId='+randomUUID(),{method:'PATCH',body:patch});
    verifyOperation(operation,mapPath);writeConfirmed=true;await finish(operation,mapPath);
   }catch(error){
    if(error.message==='STUDIO_PUBLIC_ROUTE_COMPUTE_HTTP_412')writeAttempted=false;
    // An uncertain response is read back, never blindly resubmitted.
    if(error.message!=='STUDIO_PUBLIC_ROUTE_COMPUTE_REQUEST_UNCERTAIN')throw error;
    const observed=await readMap();
    if(!isDeepStrictEqual(observed.pathMatchers,patch.pathMatchers)||!isDeepStrictEqual(observed.hostRules,currentMap.hostRules))throw safe('WRITE_OUTCOME_UNCERTAIN');
   }
  }
  // A completed Compute operation is control-plane evidence, not proof
  // Google's distributed HTTPS proxies have observed the new URL map.
  // On Dec 25 the prior run rolled back while the new backend logged no
  // health requests; DNS/frontend and canonical Cloud Run were healthy.
  // Wait a bounded propagation window only for retryable edge failures.
  // Never lengthen an authorization/identity/storage failure or bypass
  // the independent public workspace and exact runtime checks.
  const assertRouteReadback=async()=>{
   const observed=inspectStudioHostRoute(await readMap());
   if(!observed.migrated)throw safe('CUTOVER_ROUTE_NOT_VISIBLE');
   if(previousMatcher&&!isDeepStrictEqual(observed.matcher,{...previousMatcher,defaultService:refRoot+'/'+backendPath}))
    throw safe('CONCURRENT_ROUTE_CHANGE');
  };
  await assertRouteReadback();
  const started=now(),deadline=started+8*60*1000;
  let publicHealth,lastError,publicChecks=0;
  for(let attempt=0;attempt<49&&now()<=deadline;attempt++){
   if(attempt>0&&attempt%6===0){
    await assertRouteReadback();
    if(!isDeepStrictEqual(readServingBrowser(command),serving))throw safe('SERVING_RUNTIME_CHANGED');
    await health(serving.url,request,serving.sha);
    reportProgress({phase:'studio-edge-propagation',attempt,elapsedMs:now()-started,status:lastError?.message});
   }
   publicChecks++;
   try{publicHealth=await health('https://'+host,request,serving.sha);break;}
   catch(error){
    lastError=error;
    if(!/^STUDIO_PUBLIC_ROUTE_HEALTH_(?:UNREACHABLE|HTTP_(?:502|503|504))$/.test(error?.message||''))throw error;
    if(attempt<48&&now()<deadline)await wait(Math.min(10000,deadline-now()));
   }
  }
  if(!publicHealth)throw lastError||safe('HEALTH_PROPAGATION_TIMEOUT');
  await workspaceStatus('https://'+host,key,request);
  if(!isDeepStrictEqual(readServingBrowser(command),serving))throw safe('SERVING_RUNTIME_CHANGED');
  const afterHealth=await health(serving.url,request,serving.sha);
  if(afterHealth.browserGeneration!==beforeHealth.browserGeneration||afterHealth.browserLaunchTimestamp!==beforeHealth.browserLaunchTimestamp)
   throw safe('BROWSER_PROCESS_CHANGED');
  if(publicHealth.browserGeneration!==afterHealth.browserGeneration||publicHealth.browserLaunchTimestamp!==afterHealth.browserLaunchTimestamp)
   throw safe('PUBLIC_RUNTIME_IDENTITY_MISMATCH');
  const finalMap=await readMap(),finalRoute=inspectStudioHostRoute(finalMap);
  if(!finalRoute.migrated)throw safe('FINAL_ROUTE_UNVERIFIED');
  if(previousMatcher&&!isDeepStrictEqual(finalMap.pathMatchers.filter(m=>m.name!==matcherName),currentMap.pathMatchers.filter(m=>m.name!==matcherName)))
   throw safe('CONCURRENT_MAP_CHANGE');
  if(previousVm&&!isDeepStrictEqual(inspectStoppedVm(await api('zones/'+zone+'/instances/'+vm)),previousVm))throw safe('LEGACY_VM_CHANGED');
  if(previousVm&&!isDeepStrictEqual(await inspectLegacyGroup(api),previousGroup))throw safe('LEGACY_GROUP_CHANGED');
  inspectNeg(await api(negPath));
  inspectBackend(await api(backendPath),{serverless:true,scheme});
  return {...report,routeChanged:writeAttempted,writeAcknowledged:writeConfirmed,publicBrowserReady:true,
   publicRuntimeMatches:true,persistentStorage:true,anonymousWorkspaceDenied:true,authorizedWorkspace:true,
   publicChecks,propagationElapsedMs:now()-started,
   browserProcessPreserved:true,activeSessionsAfter:afterHealth.activeSessions,legacyVmAndDisksPreserved:Boolean(previousVm),
   backend:backendName,networkEndpointGroup:negName};
 }catch(error){
  if(writeAttempted&&previousMatcher){
   // A rejected CAS is never rolled back. For an uncertain write, ownership is
   // not established: leave the observed route for diagnosis, not another write.
   if(!writeConfirmed)throw safe('WRITE_OUTCOME_UNCERTAIN');
   try{
    const live=await readMap(),liveRoute=inspectStudioHostRoute(live);
    if(!isDeepStrictEqual(liveRoute.matcher,previousMatcher)){
     if(!isDeepStrictEqual(liveRoute.matcher,{...previousMatcher,defaultService:refRoot+'/'+backendPath}))
      throw safe('ROLLBACK_OWNERSHIP_UNVERIFIED');
     await finish(await api(mapPath+'?requestId='+randomUUID(),{method:'PATCH',
      body:planStudioHostPatch(live,previousMatcher.defaultService)}),mapPath);
    }
    const restored=inspectStudioHostRoute(await readMap());
    if(!isDeepStrictEqual(restored.matcher,previousMatcher))throw safe('ROLLBACK_UNVERIFIED');
   }catch{throw safe('ROLLBACK_REQUIRES_REVIEW');}
  }
  throw error;
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 repairStudioPublicRoute({reportProgress:result=>console.log(JSON.stringify(result))}).then(result=>console.log(JSON.stringify(result))).catch(error=>{
  console.error(/^(?:STUDIO|LMS|RELEASE)_[A-Z0-9_]+$/.test(error?.message||'')?error.message:'STUDIO_PUBLIC_ROUTE_REPAIR_FAILED');
  process.exitCode=1;
 });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {planApprovedStudioRelease,readServingBrowser,STUDIO_IMAGE_INPUTS,STUDIO_RUNTIME_INPUTS} from './plan-approved-studio-release.mjs';

const approved='a'.repeat(40),serving='b'.repeat(40),digest='sha256:'+'d'.repeat(64);
const service='elevate-studio-browser',revision=service+'-00098-old';
const canonical='https://elevate-studio-browser-aabnh2y32a-uc.a.run.app';
const publicHealth='https://browser.elevateforhumanity.org/health';
const image='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/studio-browser@'+digest;
const privateValue='private-health-or-credential-fixture';
const ready=()=>({service:'studio-browser',ready:true,commit:serving,activeSessions:1,
 providerAuthStorage:{ready:true,persistent:true},
 workspaceRecovery:{ready:true,persistent:true,lastSaveError:null,storage:{ready:true,persistent:true}},
 browserWorkspaceRecovery:{ready:true,persistent:true},terminalRecovery:{ready:true,persistent:true,active:0},
 private:privateValue});

function fixture(changes=[]){
 const f={events:[],writes:[],requests:[],commands:[],admissions:0,ancestry:0,serviceReads:0,
  env:{REQUESTED_SHA:approved,GITHUB_SHA:approved,GITHUB_OUTPUT:'/runner/studio-plan-output',
   GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GOOGLE_RELEASE_HOLD:'false'},
  resource:{metadata:{name:service},status:{url:canonical,traffic:[{revisionName:revision,percent:100}]}},
  revision:{metadata:{name:revision,labels:{'serving.knative.dev/service':service}},
   spec:{containers:[{image,env:[{name:'GIT_SHA',value:serving},{name:'STUDIO_BROWSER_SECRET',value:privateValue}]}]},
   status:{conditions:[{type:'Ready',status:'True'}]}},
  health:{canonical:{status:200,body:ready()},public:{status:200,body:{service:'studio-browser',ready:true,providerAuthStorage:{persistent:true}}}}};
 f.options={env:f.env,
  admit:async env=>{
   f.events.push('admit');f.admissions++;
   assert.equal(env,f.env,'the actual release environment reaches both admissions');
   if(f.rejectAdmission===f.admissions)throw Error('STUDIO_APPROVED_SOURCE_REQUIRED');
   return {approvedSha:env.REQUESTED_SHA};
  },
  run:(program,args)=>{
   f.events.push(program+':'+args.slice(0,3).join(':'));f.commands.push({program,args});
   if(program==='git'&&args[0]==='merge-base'){
    f.ancestry++;if(f.rejectAncestry===f.ancestry)throw Error('not an ancestor');return '';
   }
   if(program==='git'&&args[0]==='diff'){
    assert.deepEqual(args.slice(args.indexOf('--')+1),[...STUDIO_RUNTIME_INPUTS]);
    return changes.filter(file=>STUDIO_RUNTIME_INPUTS.some(input=>file===input||file.startsWith(input+'/'))).join('\n');
   }
   assert.equal(program,'gcloud');
   assert.deepEqual(args.slice(-3),['--region=us-central1','--project=elegant-racer-299721','--format=json']);
   if(args[1]==='services'){
    assert.deepEqual(args.slice(0,4),['run','services','describe',service]);
    if(++f.serviceReads===2)f.beforeFinalRead?.();
    return JSON.stringify(f.resource);
   }
   assert.deepEqual(args.slice(0,4),['run','revisions','describe',f.resource.status.traffic[0].revisionName]);
   return JSON.stringify(f.revision);
  },
  request:async(url,options)=>{
   f.events.push('health');f.requests.push({url,options});
   assert.ok([canonical+'/health',publicHealth].includes(url));
   assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
   assert.deepEqual(options.headers,{Accept:'application/json'});
   assert.ok(options.signal instanceof AbortSignal);
   const config=f.health[url===publicHealth?'public':'canonical'];
   if(config.throw)throw Error(privateValue);
   if(config.response)return config.response();
   return Response.json(config.body,{status:config.status});
  },
  writeOutput:(path,body)=>{f.events.push('write');f.writes.push({path,body});},
 };
 return f;
}
const outputs=f=>Object.fromEntries(f.writes[0].body.trim().split('\n').map(line=>line.split('=')));
const plan=f=>planApprovedStudioRelease(f.options);

test('importing the planner does not execute commands, call health or write output',()=>{
 const program=String.raw`
  import {createRequire,syncBuiltinESMExports} from 'node:module';
  const require=createRequire(import.meta.url);
  const deny=()=>{throw Error('import side effect');};
  require('node:child_process').execFileSync=deny;
  require('node:fs').appendFileSync=deny;
  syncBuiltinESMExports();
  globalThis.fetch=deny;
  await import(process.argv[1]);
  console.log('imported');
 `;
 const stdout=execFileSync(process.execPath,['--input-type=module','-e',program,
  new URL('./plan-approved-studio-release.mjs',import.meta.url).href],{encoding:'utf8',timeout:10000});
 assert.equal(stdout.trim(),'imported');
});

test('a healthy source-compatible serving browser is retained even with an active session',async()=>{
 const f=fixture(),result=await plan(f);
 assert.equal(result.required,false);assert.equal(result.publicRouteRequired,false);
 assert.equal(result.sourceCompatible,true);assert.equal(result.canonicalBrowserReady,true);
 assert.equal(result.servingSha,serving);assert.equal(result.servingRevision,revision);assert.equal(result.servingImageDigest,digest);
 assert.equal(f.admissions,2);assert.equal(f.ancestry,2);
 assert.equal(f.events[0],'admit');assert.deepEqual(f.events.slice(-2),['admit','write']);
 assert.equal(f.requests.length,2);assert.equal(f.writes.length,1);
 assert.equal(f.writes[0].path,f.env.GITHUB_OUTPUT);
 assert.ok(f.commands.every(({program,args})=>program==='git'||args[2]==='describe'));
 assert.ok(!JSON.stringify({result,writes:f.writes}).includes(privateValue));
});

test('unchanged runtime plus public HTTP 503 requires route repair without browser replacement',async()=>{
 const f=fixture();f.health.public.status=503;
 const result=await plan(f),output=outputs(f);
 assert.equal(result.required,false);assert.equal(result.sourceRequired,false);assert.equal(result.sourceCompatible,true);
 assert.equal(result.publicRouteRequired,true);assert.equal(result.publicBrowserStatus,503);assert.equal(result.publicBrowserReason,'HTTP_503');
 assert.deepEqual(output,{required:'false',approved_sha:approved,public_route_required:'true',
  canonical_browser_ready:'true',canonical_browser_status:'200',canonical_browser_reason:'READY',
  public_browser_ready:'false',public_browser_status:'503',public_browser_reason:'HTTP_503'});
});

test('controller and verification changes alone do not replace the serving image',async()=>{
 const f=fixture(['scripts/gcp/plan-approved-studio-release.mjs','scripts/gcp/plan-approved-studio-release.test.mjs',
  'scripts/gcp/verify-studio-workspace-preservation.mjs','scripts/gcp/repair-studio-public-route.mjs',
  '.github/workflows/repair-google-studio-browser.yml','.github/workflows/release-approved-google-web.yml']);
 const result=await plan(f);
 assert.equal(result.sourceRequired,false);assert.equal(result.required,false);assert.equal(result.sourceCompatible,true);
 assert.deepEqual([...STUDIO_IMAGE_INPUTS],['.dockerignore','Dockerfile.studio-browser','services/studio-browser']);
});

test('a desired runtime configuration change still requires protected reconciliation with unchanged image inputs',async()=>{
 const f=fixture(['scripts/gcp/repair-studio-browser-cloud-run.mjs']);
 f.health.public.status=503;
 const result=await plan(f);
 assert.deepEqual([...STUDIO_RUNTIME_INPUTS],[...STUDIO_IMAGE_INPUTS,'scripts/gcp/repair-studio-browser-cloud-run.mjs']);
 assert.equal(result.sourceRequired,true);assert.equal(result.required,true);assert.equal(result.sourceCompatible,false);
 assert.equal(result.canonicalBrowserReady,true);assert.equal(result.publicRouteRequired,true);
 assert.equal(f.admissions,2);assert.equal(f.ancestry,2);
});

test('exported serving identity reader returns immutable allowlisted evidence without probes or writes',()=>{
 const f=fixture(),result=readServingBrowser(f.options.run);
 assert.deepEqual(result,{url:canonical,revision,sha:serving,digest});
 assert.equal(f.requests.length,0);assert.equal(f.writes.length,0);
 assert.equal(f.commands.length,2);
 assert.ok(f.commands.every(({program,args})=>program==='gcloud'&&args[2]==='describe'));
 assert.ok(!JSON.stringify(result).includes(privateValue));
});

test('each real image input retains the protected runtime release requirement',async t=>{
 for(const file of ['.dockerignore','Dockerfile.studio-browser','services/studio-browser/server.mjs','services/studio-browser/package-lock.json']){
  await t.test(file,async()=>{
   const f=fixture([file]),result=await plan(f);
   assert.equal(result.sourceRequired,true);assert.equal(result.required,true);assert.equal(result.sourceCompatible,false);
   assert.equal(result.publicRouteRequired,false);assert.equal(f.admissions,2);assert.equal(f.ancestry,2);
  });
 }
});

test('canonical identity mismatches cannot count as a compatible live runtime',async t=>{
 for(const [change,reason] of [[{commit:approved},'COMMIT_MISMATCH'],[{commit:undefined},'COMMIT_MISMATCH'],
  [{service:'marketing'},'SERVICE_MISMATCH'],[{ready:false},'NOT_READY']]){
  await t.test(reason+' '+JSON.stringify(change),async()=>{
   const f=fixture();Object.assign(f.health.canonical.body,change);
   const result=await plan(f);
   assert.equal(result.required,true);assert.equal(result.sourceRequired,false);assert.equal(result.sourceCompatible,false);
   assert.equal(result.canonicalBrowserReady,false);assert.equal(result.canonicalBrowserReason,reason);
   assert.equal(result.publicRouteRequired,false);
  });
 }
});

test('every canonical recovery store must prove readiness and persistence',async t=>{
 const changes=[
  body=>{body.providerAuthStorage.ready=false;},
  body=>{body.providerAuthStorage.persistent=false;},
  body=>{body.workspaceRecovery.ready=false;},
  body=>{body.workspaceRecovery.persistent=false;},
  body=>{body.workspaceRecovery.storage.ready=false;},
  body=>{body.workspaceRecovery.storage.persistent=false;},
  body=>{body.workspaceRecovery.lastSaveError='workspace_checkpoint_unavailable';},
  body=>{body.browserWorkspaceRecovery.ready=false;},
  body=>{body.browserWorkspaceRecovery.persistent=false;},
  body=>{body.terminalRecovery.ready=false;},
  body=>{body.terminalRecovery.persistent=false;},
 ];
 for(const [index,change] of changes.entries())await t.test('store failure '+index,async()=>{
  const f=fixture();change(f.health.canonical.body);
  const result=await plan(f);assert.equal(result.required,true);
  assert.equal(result.canonicalBrowserReason,'PERSISTENCE_UNVERIFIED');assert.equal(result.sourceCompatible,false);
 });
});

test('public readiness requires service identity, ready and persistent provider storage with the legacy VM schema',async t=>{
 for(const change of [{service:'other'},{service:undefined},{ready:false},{providerAuthStorage:{persistent:false}}]){
  await t.test(JSON.stringify(change),async()=>{
   const f=fixture();Object.assign(f.health.public.body,change);
   const result=await plan(f);assert.equal(result.required,false);assert.equal(result.publicRouteRequired,true);
   assert.equal(result.publicBrowserReady,false);
  });
 }
});

test('canonical and public HTTP 403 and 503 remain distinct bounded evidence',async t=>{
 for(const endpoint of ['canonical','public'])for(const status of [403,503]){
  await t.test(endpoint+' HTTP '+status,async()=>{
   const f=fixture();f.health[endpoint].status=status;
   const result=await plan(f),prefix=endpoint==='canonical'?'canonicalBrowser':'publicBrowser';
   assert.equal(result[prefix+'Status'],status);assert.equal(result[prefix+'Reason'],'HTTP_'+status);
   assert.equal(result.required,endpoint==='canonical');assert.equal(result.publicRouteRequired,endpoint==='public');
   assert.ok(f.writes[0].body.includes('_status='+status+'\n'));
  });
 }
});

test('unreachable and invalid health never publish exception bodies or claim readiness',async t=>{
 for(const [failure,reason] of [
  [{throw:true},'UNREACHABLE'],
  [{response:()=>new Response('{',{headers:{'content-type':'application/json'}})},'INVALID_JSON'],
  [{response:()=>new Response(privateValue,{headers:{'content-type':'text/html'}})},'INVALID_CONTENT_TYPE'],
 ]){
  await t.test(reason,async()=>{
   const f=fixture();Object.assign(f.health.canonical,failure);Object.assign(f.health.public,failure);
   const result=await plan(f);
   assert.equal(result.required,true);assert.equal(result.publicRouteRequired,true);
   assert.equal(result.canonicalBrowserReason,reason);assert.equal(result.publicBrowserReason,reason);
   assert.ok(!JSON.stringify({result,writes:f.writes}).includes(privateValue));
  });
 }
});

test('only the canonical HTTPS Cloud Run endpoint can be probed',async t=>{
 for(const url of ['http://elevate-studio-browser-test.run.app','https://example.com',
  'https://secret@example.run.app','https://sc-aaaaaaaa-11111111---elevate-studio-browser-test.run.app',
  canonical+'/other',canonical+'?secret=private',canonical+':444']){
  await t.test(url,async()=>{
   const f=fixture();f.resource.status.url=url;
   await assert.rejects(plan(f),/STUDIO_CANONICAL_ENDPOINT_UNVERIFIED/);
   assert.equal(f.requests.length,0);assert.equal(f.writes.length,0);
  });
 }
});

test('unverified serving traffic, source metadata and mutable or unrelated images fail closed',async t=>{
 const changes=[
  [f=>{f.resource.metadata.name='other';},'REVISION'],
  [f=>{f.resource.status.traffic.push({revisionName:service+'-00099-other',percent:1});},'REVISION'],
  [f=>{f.resource.status.traffic[0].percent=99;},'REVISION'],
  [f=>{f.revision.metadata.name=service+'-00099-other';},'SOURCE'],
  [f=>{f.revision.metadata.labels['serving.knative.dev/service']='other';},'SOURCE'],
  [f=>{f.revision.status.conditions[0].status='False';},'SOURCE'],
  [f=>{f.revision.spec.containers[0].env[0].value='invalid';},'SOURCE'],
  [f=>{f.revision.spec.containers[0].env.push({name:'GIT_SHA',value:serving});},'SOURCE'],
  [f=>{f.revision.spec.containers[0].image=image.split('@')[0]+':latest';},'IMAGE'],
  [f=>{f.revision.spec.containers[0].image=image.replace('/elevate/studio-browser','/unrelated/studio-browser');},'IMAGE'],
 ];
 for(const [index,[change,code]] of changes.entries())await t.test('invalid '+code+' '+index,async()=>{
  const f=fixture();change(f);
  await assert.rejects(plan(f),new RegExp('STUDIO_ACTIVE_'+code+'_UNVERIFIED'));
  assert.equal(f.requests.length,0);assert.equal(f.writes.length,0);
 });
});

test('the initial exact-main CI and hold admission must pass before any inspection',async()=>{
 const f=fixture();f.rejectAdmission=1;
 await assert.rejects(plan(f),/STUDIO_APPROVED_SOURCE_REQUIRED/);
 assert.deepEqual(f.events,['admit']);assert.equal(f.writes.length,0);
});

test('revoked final admission prevents every workflow output after health probes',async()=>{
 const f=fixture();f.rejectAdmission=2;
 await assert.rejects(plan(f),/STUDIO_APPROVED_SOURCE_REQUIRED/);
 assert.equal(f.admissions,2);assert.equal(f.requests.length,2);assert.equal(f.ancestry,2);assert.equal(f.writes.length,0);
 assert.equal(f.events.at(-1),'admit');
});

test('a changed approved source cannot reuse the previous admission or plan',async()=>{
 const f=fixture(),admit=f.options.admit;
 f.options.admit=async env=>{
  if(f.admissions===1)env.REQUESTED_SHA='c'.repeat(40);
  return admit(env);
 };
 await assert.rejects(plan(f),/STUDIO_APPROVED_SOURCE_CHANGED/);
 assert.equal(f.writes.length,0);
});

test('ancestry must hold before probing and again before the final admission',async t=>{
 for(const attempt of [1,2])await t.test('ancestry check '+attempt,async()=>{
  const f=fixture();f.rejectAncestry=attempt;
  await assert.rejects(plan(f),/STUDIO_SOURCE_ANCESTRY_UNVERIFIED/);
  assert.equal(f.requests.length,attempt===1?0:2);assert.equal(f.writes.length,0);
 });
});

test('a concurrently changed serving revision or immutable image emits no stale plan',async()=>{
 const f=fixture();f.beforeFinalRead=()=>{f.revision.spec.containers[0].image=image.replace(digest,'sha256:'+'e'.repeat(64));};
 await assert.rejects(plan(f),/STUDIO_ACTIVE_REVISION_CHANGED/);
 assert.equal(f.requests.length,2);assert.equal(f.writes.length,0);
});

test('a missing workflow output destination performs no cloud or health inspection',async()=>{
 const f=fixture();delete f.env.GITHUB_OUTPUT;
 await assert.rejects(plan(f),/STUDIO_PLAN_OUTPUT_REQUIRED/);
 assert.deepEqual(f.events,['admit']);assert.equal(f.writes.length,0);
});

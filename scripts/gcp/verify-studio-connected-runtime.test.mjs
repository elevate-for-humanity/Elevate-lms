import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyStudioConnectedRuntime,verifyProtectedStudioOrigin,studioConnectedFailureCode} from './verify-studio-connected-runtime.mjs';
const sha='a'.repeat(40),url='https://elevate-studio-browser-example-uc.a.run.app';
function fixture(overrides={}){
 const key='test-key-no-production-access';
 const image='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/studio-browser@';
 const configSha=overrides.configSha??sha;
 const digest=overrides.digest??'sha256:'+'1'.repeat(64);
 const revision=(name)=>({metadata:{name:name+'-00001-aaa',labels:{'serving.knative.dev/service':name}},spec:{containers:[{image:image+digest,env:[{name:'STUDIO_BROWSER_SECRET',value:key},{name:'GIT_SHA',value:configSha},...(name.includes('admin')?[{name:'STUDIO_BROWSER_URL',value:overrides.binding??url},{name:'STUDIO_BROWSER_PUBLIC_URL',value:url}]:[])]}]}});
 const calls=[];
 const run=args=>{
  if(args[1]==='services')return JSON.stringify({metadata:{name:args[3]},status:{url,traffic:[{revisionName:args[3]+'-00001-aaa',percent:100}]}});
  const name=args[3].startsWith('elevate-admin')?'elevate-admin-migration':'elevate-studio-browser';
  const r=revision(name);if(overrides.keyMismatch&&name.includes('admin'))r.spec.containers[0].env[0].value='different-test-key-no-production-access';
  return JSON.stringify(r);
 };
 const request=async(address,options={})=>{
  calls.push({address,options});
  if(address.includes('browser.elevateforhumanity.org'))return overrides.publicStatus?new Response('{}',{status:overrides.publicStatus}):Response.json({service:'studio-browser',ready:true,commit:sha,providerAuthStorage:{persistent:true},...overrides.publicHealth});
  if(address.includes('admin.elevate'))return Response.json({healthy:true,ready:true,revision:'elevate-admin-migration-00001-aaa',dependencies:{supabase:{ok:true}}});
  if(address.endsWith('/health'))return Response.json({ready:true,commit:overrides.commit??sha,providerAuthStorage:{persistent:true},workspaceRecovery:{ready:true,storage:{persistent:overrides.persistent??true}},browserWorkspaceRecovery:{persistent:true},terminalRecovery:{persistent:true}});
  if(address.endsWith('/workspace/files'))return new Response('{}',{status:options.headers?200:overrides.anonymous??401});
  return Response.json({passed:overrides.foundation??true,commit:sha,checks:[{name:'keyboard_and_pointer',passed:true}]});
 };
 return {run,request,calls,key};
}
test('connects serving Admin binding, both credentials, persistence, workspace permissions and browser controls',async()=>{
 const f=fixture(),result=await verifyStudioConnectedRuntime(f);
 assert.equal(result.passed,true);assert.equal(result.browserCommit,sha);assert.equal(result.adminBinding,true);
 assert.ok(!JSON.stringify(result).includes(f.key));
 assert.ok(f.calls.some(c=>c.address.endsWith('/foundation-test')&&c.options.method==='POST'));
});
test('a healthy browser cannot certify an Admin revision bound to another service',async()=>{
 const f=fixture({binding:'https://other.run.app'});await assert.rejects(verifyStudioConnectedRuntime(f),/BINDING_NOT_SERVING/);assert.equal(f.calls.length,0);
});
test('different Admin and browser keys fail before any credential is transmitted',async()=>{
 const f=fixture({keyMismatch:true});await assert.rejects(verifyStudioConnectedRuntime(f),/KEY_MISMATCH/);assert.equal(f.calls.length,0);
});
for(const [overrides,error] of [[{persistent:false},/STORAGE_OR_REVISION/],[{commit:'b'.repeat(40)},/STORAGE_OR_REVISION/],[{anonymous:200},/ANONYMOUS_WORKSPACE_EXPOSED/],[{foundation:false},/FOUNDATION_FAILED/]]){
 test('rejects incomplete connected evidence '+JSON.stringify(overrides),async()=>{await assert.rejects(verifyStudioConnectedRuntime(fixture(overrides)),error);});
}


test('serving gate rejects a self-consistent older checkout or a different image before browsing',async()=>{
 const digest='sha256:'+'1'.repeat(64), origin={sha,imageDigest:digest,runId:44,runAttempt:2};
 const older=fixture({configSha:'b'.repeat(40),commit:'b'.repeat(40)});
 await assert.rejects(verifyStudioConnectedRuntime({...older,origin}),/SERVING_PROTECTED_SOURCE_MISMATCH/);
 assert.equal(older.calls.length,0);
 const imageMismatch=fixture({digest:'sha256:'+'2'.repeat(64)});
 await assert.rejects(verifyStudioConnectedRuntime({...imageMismatch,origin}),/SERVING_PROTECTED_SOURCE_MISMATCH/);
 assert.equal(imageMismatch.calls.length,0);
 assert.deepEqual((await verifyStudioConnectedRuntime({...fixture(),origin})).origin,
  {runId:44,runAttempt:2,commit:sha,imageDigest:digest,verified:true});
});

test('protected Studio origin is exact run, current attempt, SHA, main and existing trusted workflow',async()=>{
 const input={runId:44,runAttempt:2,sha,imageDigest:'sha256:'+'1'.repeat(64),token:'fixture-only-token'};
 const run={id:44,run_attempt:2,head_sha:sha,head_branch:'main',event:'workflow_dispatch',
  head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},path:'.github/workflows/repair-google-studio-browser.yml',status:'in_progress'};
 const verify=overrides=>verifyProtectedStudioOrigin({...input,request:async()=>Response.json({...run,...overrides})});
 assert.equal((await verify({})).runAttempt,2);
 for(const wrong of [{id:45},{run_attempt:1},{head_sha:'b'.repeat(40)},{head_branch:'feature'},{event:'push'},
  {head_repository:{full_name:'another/repo'}},{path:'.github/workflows/irrelevant.yml'},{status:'completed'}])
  await assert.rejects(verify(wrong),/PROTECTED_SOURCE_IDENTITY_MISMATCH/);
});

for(const status of [403,503]){
 test('public browser subdomain HTTP '+status+' fails by name even when Cloud Run is healthy',async()=>{
  await assert.rejects(verifyStudioConnectedRuntime(fixture({publicStatus:status})),
   new RegExp('STUDIO_PUBLIC_BROWSER_UNHEALTHY_'+status));
 });
}

test('CLI preserves safe numeric failure codes without exposing raw provider errors',()=>{
 for(const status of [403,503])assert.equal(studioConnectedFailureCode(Error('STUDIO_PUBLIC_BROWSER_UNHEALTHY_'+status)),
  'STUDIO_PUBLIC_BROWSER_UNHEALTHY_'+status);
 assert.equal(studioConnectedFailureCode(Error('private provider response with token')),'STUDIO_CONNECTED_RUNTIME_VERIFICATION_FAILED');
});
for(const publicHealth of [{service:'marketing'},{ready:false},{commit:'unverified'},
 {providerAuthStorage:{persistent:false}}])test('public readiness requires browser identity and persistence '+JSON.stringify(publicHealth),async()=>{
  await assert.rejects(verifyStudioConnectedRuntime(fixture({publicHealth})),/STUDIO_PUBLIC_BROWSER_UNHEALTHY_200/);
});


import '../courses/inspect-icbp-equation-scene.test.mjs';
import '../courses/icbp-empty-media-release.test.mjs';
import '../courses/resume-icbp-capstone-pair.test.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import {planApprovedCourseRelease} from './plan-approved-course-release.mjs';
const approved='a'.repeat(40), baseline='b'.repeat(40);
const env={GITHUB_SHA:approved,REQUESTED_SHA:approved,GOOGLE_RELEASE_HOLD:'false'};
const registry='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/ultimate-worker';
const digest='sha256:'+'c'.repeat(64), other='sha256:'+'d'.repeat(64);
const imageName='projects/elegant-racer-299721/locations/us-central1/repositories/elevate/dockerImages/ultimate-worker@'+digest;
const imageResponse=tags=>({ok:true,json:async()=>({name:imageName,uri:registry+'@'+digest,tags})});
function setup({split=false,tags=[baseline],required=false,badIdentity=false}={}){
 let reads=0,ci=0,registryReads=0;
 const deps={
  google:args=>{
   if(args[0]==='auth')return 'fixture token';
   assert.deepEqual(args.slice(0,3),['run','jobs','describe']);
   const binding=split&&reads===2?other:digest;reads++;
   return JSON.stringify({spec:{template:{spec:{template:{spec:{containers:[{image:registry+'@'+binding}],serviceAccountName:badIdentity?'other':'elevate-worker-runtime@elegant-racer-299721.iam.gserviceaccount.com'}}}}}});
  },
  request:async (url,options)=>{
   registryReads++;
   assert.equal(url.href,'https://artifactregistry.googleapis.com/v1/'+imageName);
   assert.equal(options.method,'GET');
   assert.equal(options.redirect,'error');
   assert.equal(options.headers.Authorization,'Bearer fixture token');
   assert.ok(options.signal instanceof AbortSignal);
   return imageResponse(tags);
  },
  verifyCI:async()=>{ci++},
  scope:({lastVerifiedWorkerSha,approvedSha})=>{assert.equal(lastVerifiedWorkerSha,baseline);return {required,lastVerifiedWorkerSha,approvedSha}},
 };
 return {deps,counts:()=>({reads,ci,registryReads})};
}
test('scope is tied to five live worker digests before and after exact CI readback',async()=>{
 for(const required of [false,true]){
  const f=setup({required});
  assert.deepEqual(await planApprovedCourseRelease(env,f.deps),
   {required,approvedSha:approved,lastVerifiedWorkerSha:baseline,liveDigest:digest});
  assert.deepEqual(f.counts(),{reads:5,ci:2,registryReads:1});
 }
});
test('unknown, split or ambiguous live worker state fails closed without any build request',async()=>{
 for(const [patch,code] of [[{split:true},/INCONSISTENT/],[{tags:[]},/AMBIGUOUS/],[{tags:[baseline,approved]},/AMBIGUOUS/],[{badIdentity:true},/UNVERIFIED/]]){
  const f=setup(patch);
  await assert.rejects(planApprovedCourseRelease(env,f.deps),code);
 }
 const f=setup();
 await assert.rejects(planApprovedCourseRelease({...env,REQUESTED_SHA:baseline},f.deps),/APPROVED_SHA_REQUIRED/);
 assert.deepEqual(f.counts(),{reads:0,ci:0,registryReads:0});
});

test('distinguishes provider permission, malformed job response, registry failure and source failure without leaking details',async()=>{
 const cases=[
  [d=>{d.google=()=>{throw Object.assign(Error('private marker'),{stderr:'PERMISSION_DENIED private marker'});};}, /^COURSE_JOB_COURSE_BUILDER_PERMISSION_DENIED$/],
  [d=>{d.google=()=>'{private marker';}, /^COURSE_JOB_COURSE_BUILDER_INVALID_RESPONSE$/],
  [d=>{const google=d.google;d.google=args=>args[0]==='auth'?'':google(args);}, /^COURSE_REGISTRY_AUTH_EMPTY$/],
  [d=>{d.request=async()=>({ok:false,status:503,json:async()=>{throw Error('private marker')}});}, /^COURSE_REGISTRY_HTTP_503$/],
  [d=>{d.request=async()=>({ok:false,status:403});}, /^COURSE_REGISTRY_HTTP_403$/],
  [d=>{d.request=async()=>({ok:false,status:404});}, /^COURSE_REGISTRY_HTTP_404$/],
  [d=>{d.request=async()=>{throw Error('private marker');};}, /^COURSE_REGISTRY_UNAVAILABLE$/],
  [d=>{d.request=async()=>({ok:true,json:async()=>{throw Error('private marker')}});}, /^COURSE_REGISTRY_INVALID_RESPONSE$/],
  [d=>{d.request=async()=>({ok:true,json:async()=>null});}, /^COURSE_REGISTRY_INVALID_RESPONSE$/],
  [d=>{d.request=async()=>imageResponse(null);}, /^COURSE_LIVE_SOURCE_TAGS_INVALID$/],
  [d=>{d.request=async()=>imageResponse([baseline,123]);}, /^COURSE_LIVE_SOURCE_TAGS_INVALID$/],
  [d=>{d.request=async()=>({ok:true,json:async()=>({name:imageName,uri:registry+'@'+other,tags:[baseline]})});}, /^COURSE_LIVE_IMAGE_UNVERIFIED$/],
  [d=>{d.request=async()=>({ok:true,json:async()=>({name:imageName+'wrong',uri:registry+'@'+digest,tags:[baseline]})});}, /^COURSE_LIVE_IMAGE_UNVERIFIED$/],
  [d=>{d.scope=()=>{throw Error('git private marker');};}, /^COURSE_SOURCE_COMPARISON_UNVERIFIED$/],
  [d=>{d.verifyCI=async()=>{throw Error('LMS_RELEASE_MAIN_CHANGED');};}, /^COURSE_CI_BEFORE_MAIN_CHANGED$/],
  [d=>{let ci=0;d.verifyCI=async()=>{if(++ci===2)throw Error('LMS_RELEASE_REQUIRED_GATE_FAILED:123');};}, /^COURSE_CI_AFTER_REQUIRED_GATE_FAILED$/],
 ];
 for(const [inject,expected] of cases){
  const {deps}=setup();
  inject(deps);
  await assert.rejects(planApprovedCourseRelease(env,deps),err=>{
   assert.match(err.message,expected);
   assert.doesNotMatch(err.message,/private marker|123/);
   return true;
  });
 }
});

test('workflow command reports only the approved-SHA error on rejection',()=>{
 const cli=fileURLToPath(new URL('./plan-approved-course-release.mjs',import.meta.url));
 const {status,stdout,stderr,error}=spawnSync(process.execPath,[cli],{
  env:{...process.env,GITHUB_SHA:approved,REQUESTED_SHA:baseline,GOOGLE_RELEASE_HOLD:'false'},
  encoding:'utf8',
 });
 assert.ifError(error);
 assert.equal(status,1);
 assert.equal(stdout,'');
 assert.equal(stderr.trim(),'COURSE_PLAN_APPROVED_SHA_REQUIRED');
});

test('release admission never enumerates the registry, even with over 4000 unrelated images',async()=>{
 const f=setup();
 const inventorySize=4001;
 let direct=0;
 const request=f.deps.request;
 f.deps.request=async (url,options)=>{
  if(url.pathname.endsWith('/dockerImages'))throw Error('IMAGE_MANIFEST_AUDIT_LIMIT:'+inventorySize);
  direct++;
  return request(url,options);
 };
 assert.equal((await planApprovedCourseRelease(env,f.deps)).liveDigest,digest);
 assert.equal(direct,1);
 assert.deepEqual(f.counts(),{reads:5,ci:2,registryReads:1});
});

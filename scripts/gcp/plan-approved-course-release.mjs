import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {courseSourceScope} from './course-release-scope.mjs';
import {inventoryFailureReason} from './audit-cost-resources.mjs';
import {listRegistryImages} from './cleanup-old-images.mjs';
import {requireExactLmsCI} from './require-exact-lms-ci.mjs';

const project='elegant-racer-299721';
const registry='us-central1-docker.pkg.dev/'+project+'/elevate/ultimate-worker';
const jobs=[['elevate-course-builder','us-central1'],['elevate-course-builder-parallel','us-east1'],
 ['elevate-course-instruction','us-east1'],['elevate-course-media','us-east1'],['elevate-course-quality','us-east1']];
const shaPattern=/^[a-f0-9]{40}$/;
const digestPattern=/^sha256:[a-f0-9]{64}$/;
const gcloud=args=>execFileSync('gcloud',args,{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}).trim();

// Keep provider bodies, subprocess stderr, tokens and headers out of workflow logs.
function readCloud(operation, read) {
 try { return read(); }
 catch(error) {
  const known=inventoryFailureReason({message: `${error?.code??''} ${error?.stderr??''} ${error?.message??''}`});
  throw Error(`COURSE_${operation}_${known.toUpperCase()}`);
 }
}

async function readExactCI(check, env, stage) {
 try { await check(env,{attempts:1}); }
 catch(error) {
  const code=/^LMS_RELEASE_([A-Z_]+)(?::[0-9]+|[0-9]+)?$/.exec(error?.message??'')?.[1];
  throw Error(`COURSE_CI_${stage}_${code??'UNAVAILABLE'}`);
 }
}

export async function planApprovedCourseRelease(env,{google=gcloud,listImages=listRegistryImages,
 scope=courseSourceScope,verifyCI=requireExactLmsCI}={}) {
 const sha=env.REQUESTED_SHA;
 if(!shaPattern.test(sha||'')||sha!==env.GITHUB_SHA||env.GOOGLE_RELEASE_HOLD!=='false')throw Error('COURSE_PLAN_APPROVED_SHA_REQUIRED');
 await readExactCI(verifyCI,env,'BEFORE');
 const digests=new Set(jobs.map(([name,region])=>{
  const operation='JOB_'+name.replace('elevate-','').replaceAll('-','_').toUpperCase();
  const raw=readCloud(operation,()=>google(['run','jobs','describe',name,'--project='+project,'--region='+region,'--format=json']));
  let row;
  try { row=JSON.parse(raw); } catch { throw Error(`COURSE_${operation}_INVALID_RESPONSE`); }
  const spec=row?.spec?.template?.spec?.template?.spec;
  const image=spec?.containers?.[0]?.image;
  if(spec?.serviceAccountName!=='elevate-worker-runtime@'+project+'.iam.gserviceaccount.com'||
     typeof image!=='string'||!image.startsWith(registry+'@')||!digestPattern.test(image.slice(registry.length+1)))throw Error('COURSE_LIVE_BINDING_UNVERIFIED');
  return image.slice(registry.length+1);
 }));
 if(digests.size!==1)throw Error('COURSE_LIVE_BINDING_INCONSISTENT');
 const [digest]=digests;
 // Provider inventory is read-only. Attribute the exact immutable image to
 // a unique full commit; unknown or mixed worker state never buys a build.
 const token=readCloud('REGISTRY_AUTH',()=>google(['auth','print-access-token']));
 if(typeof token!=='string'||!token.trim())throw Error('COURSE_REGISTRY_AUTH_EMPTY');
 let images;
 try { images=await listImages(token); }
 catch(error) {
  const http=/^IMAGE_API_HTTP_([45]\d{2})$/.exec(error?.message??'')?.[1];
  const reason=new Set(['IMAGE_API_SCHEMA_UNVERIFIED','IMAGE_PAGINATION_CYCLE','IMAGE_MANIFEST_AUDIT_LIMIT']).has(error?.message)
   ? error.message : 'UNAVAILABLE';
  throw Error(http?`COURSE_REGISTRY_HTTP_${http}`:`COURSE_REGISTRY_${reason}`);
 }
 if(!Array.isArray(images))throw Error('COURSE_REGISTRY_INVALID_RESPONSE');
 const matches=images.filter(row=>row?.package===registry&&row.version===digest);
 if(matches.length!==1)throw Error('COURSE_LIVE_IMAGE_UNVERIFIED');
 if(!Array.isArray(matches[0].tags)||matches[0].tags.some(tag=>typeof tag!=='string'))throw Error('COURSE_LIVE_SOURCE_TAGS_INVALID');
 const tags=[...new Set(matches[0].tags.filter(tag=>shaPattern.test(tag)))];
 if(tags.length!==1)throw Error('COURSE_LIVE_SOURCE_AMBIGUOUS');
 const baseline=tags[0];
 let result;
 try { result=scope({lastVerifiedWorkerSha:baseline,approvedSha:sha}); }
 catch (error) {
  const safe=new Set(['COURSE_RELEASE_SOURCE_IDENTITY_REQUIRED','COURSE_RELEASE_SOURCE_PATHS_INVALID','COURSE_RELEASE_SOURCE_INVENTORY_INVALID']);
  throw Error(safe.has(error?.message)?error.message:'COURSE_SOURCE_COMPARISON_UNVERIFIED');
 }
 if(typeof result?.required!=='boolean'||result.lastVerifiedWorkerSha!==baseline||result.approvedSha!==sha)throw Error('COURSE_SCOPE_EVIDENCE_INVALID');
 await readExactCI(verifyCI,env,'AFTER');
 return {required:result.required,approvedSha:sha,lastVerifiedWorkerSha:baseline,liveDigest:digest};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try{
  const plan=await planApprovedCourseRelease(process.env);
  appendFileSync(process.env.GITHUB_OUTPUT,`required=${plan.required}\napproved_sha=${plan.approvedSha}\n`);
  console.log(JSON.stringify(plan));
 }catch(error){console.error(/^COURSE_[A-Z0-9_]+$/.test(error?.message)?error.message:'COURSE_PLAN_VERIFICATION_FAILED');process.exitCode=1;}
 }catch(error){
  // PARIS RECOVERY 2026-12-05: the previous catch printed only the generic
  // COURSE_PLAN_VERIFICATION_FAILED for every non-COURSE failure, which hid the
  // actual failing external call (exact-CI read, gcloud describe, registry
  // listing) behind an undiagnosable release failure — twice in production.
  // Print the stable error code when one exists, plus one sanitised detail
  // line (first stderr line of a failed external call, credentials redacted).
  const code=/^(COURSE|LMS_RELEASE|IMAGE)_[A-Z_]+/.exec(error?.message||'')?.[0];
  const raw=String(error?.stderr||'').split('\n').map(s=>s.trim()).find(Boolean)||String(error?.message||'').split('\n')[0]||'';
  const detail=raw.slice(0,300).replace(/(bearer|token|authorization)(\s*[:=]?\s*(?:bearer\s+)?)\S+/gi,'$1$2<redacted>');
  console.error(code?('COURSE_PLAN_FAILED:'+code):'COURSE_PLAN_VERIFICATION_FAILED');
  if(detail)console.error('COURSE_PLAN_DETAIL:'+detail);
  process.exitCode=1;
 }
}


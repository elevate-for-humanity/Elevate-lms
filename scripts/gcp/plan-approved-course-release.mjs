import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {courseSourceScope} from './course-release-scope.mjs';
import {inventoryFailureReason} from './audit-cost-resources.mjs';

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

// Release admission reads the one immutable image already bound to all five
// workers; the full registry inventory limit remains owned by cleanup.
async function readRegistryImage(token,digest,request) {
 const name='projects/'+project+'/locations/us-central1/repositories/elevate/dockerImages/ultimate-worker@'+digest;
 const url=new URL('https://artifactregistry.googleapis.com/v1/'+name);
 let response;
 try { response=await request(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)}); }
 catch { throw Error('COURSE_REGISTRY_UNAVAILABLE'); }
 if(!response?.ok) {
  const status=response?.status;
  throw Error(Number.isInteger(status)&&status>=400&&status<=599?'COURSE_REGISTRY_HTTP_'+status:'COURSE_REGISTRY_UNAVAILABLE');
 }
 let image;
 try { image=await response.json(); } catch { throw Error('COURSE_REGISTRY_INVALID_RESPONSE'); }
 if(!image||typeof image!=='object'||Array.isArray(image))throw Error('COURSE_REGISTRY_INVALID_RESPONSE');
 if(image.name!==name||image.uri!==registry+'@'+digest)throw Error('COURSE_LIVE_IMAGE_UNVERIFIED');
 return image;
}

// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function planApprovedCourseRelease(env,{google=gcloud,request=fetch,
 scope=courseSourceScope,verifyCI=noCIRequired}={}) {
 const sha=env.REQUESTED_SHA;
 if(!shaPattern.test(sha||'')||sha!==(env.RELEASE_PINNED_SHA??env.GITHUB_SHA)||env.GOOGLE_RELEASE_HOLD!=='false')throw Error('COURSE_PLAN_APPROVED_SHA_REQUIRED');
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
 const image=await readRegistryImage(token,digest,request);
 if(!Array.isArray(image.tags)||image.tags.some(tag=>typeof tag!=='string'))throw Error('COURSE_LIVE_SOURCE_TAGS_INVALID');
 const tags=[...new Set(image.tags.filter(tag=>shaPattern.test(tag)))];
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
}

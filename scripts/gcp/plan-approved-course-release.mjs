import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {courseSourceScope} from './course-release-scope.mjs';
import {listRegistryImages} from './cleanup-old-images.mjs';
import {requireExactLmsCI} from './require-exact-lms-ci.mjs';

const project='elegant-racer-299721';
const registry='us-central1-docker.pkg.dev/'+project+'/elevate/ultimate-worker';
const jobs=[['elevate-course-builder','us-central1'],['elevate-course-builder-parallel','us-east1'],
 ['elevate-course-instruction','us-east1'],['elevate-course-media','us-east1'],['elevate-course-quality','us-east1']];
const shaPattern=/^[a-f0-9]{40}$/;
const digestPattern=/^sha256:[a-f0-9]{64}$/;
const gcloud=args=>execFileSync('gcloud',args,{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}).trim();

export async function planApprovedCourseRelease(env,{google=gcloud,listImages=listRegistryImages,
 scope=courseSourceScope,verifyCI=requireExactLmsCI}={}) {
 const sha=env.REQUESTED_SHA;
 if(!shaPattern.test(sha||'')||sha!==env.GITHUB_SHA||env.GOOGLE_RELEASE_HOLD!=='false')throw Error('COURSE_PLAN_APPROVED_SHA_REQUIRED');
 await verifyCI(env,{attempts:1});
 const digests=new Set(jobs.map(([name,region])=>{
  const row=JSON.parse(google(['run','jobs','describe',name,'--project='+project,'--region='+region,'--format=json']));
  const spec=row.spec?.template?.spec?.template?.spec;
  const image=spec?.containers?.[0]?.image;
  if(spec?.serviceAccountName!=='elevate-worker-runtime@'+project+'.iam.gserviceaccount.com'||
     !image?.startsWith(registry+'@')||!digestPattern.test(image.slice(registry.length+1)))throw Error('COURSE_LIVE_BINDING_UNVERIFIED');
  return image.slice(registry.length+1);
 }));
 if(digests.size!==1)throw Error('COURSE_LIVE_BINDING_INCONSISTENT');
 const [digest]=digests;
 // Provider inventory is read-only. Attribute the exact immutable image to
 // a unique full commit; unknown or mixed worker state never buys a build.
 const images=await listImages(google(['auth','print-access-token']));
 const matches=images.filter(row=>row.package===registry&&row.version===digest);
 if(matches.length!==1)throw Error('COURSE_LIVE_IMAGE_UNVERIFIED');
 const tags=[...new Set(matches[0].tags.filter(tag=>shaPattern.test(tag)))];
 if(tags.length!==1)throw Error('COURSE_LIVE_SOURCE_AMBIGUOUS');
 const baseline=tags[0];
 const result=scope({lastVerifiedWorkerSha:baseline,approvedSha:sha});
 if(typeof result.required!=='boolean'||result.lastVerifiedWorkerSha!==baseline||result.approvedSha!==sha)throw Error('COURSE_SCOPE_EVIDENCE_INVALID');
 await verifyCI(env,{attempts:1});
 return {required:result.required,approvedSha:sha,lastVerifiedWorkerSha:baseline,liveDigest:digest};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try{
  const plan=await planApprovedCourseRelease(process.env);
  appendFileSync(process.env.GITHUB_OUTPUT,`required=${plan.required}\napproved_sha=${plan.approvedSha}\n`);
  console.log(JSON.stringify(plan));
 }catch(error){
  // PARIS RECOVERY 2026-12-05: the previous catch printed only the generic
  // COURSE_PLAN_VERIFICATION_FAILED for every non-COURSE failure, which hid the
  // actual failing external call (exact-CI read, gcloud describe, registry
  // listing) behind an undiagnosable release failure — twice in production.
  // Print the stable error code when one exists, plus one sanitised detail
  // line (first stderr line of a failed external call, credentials redacted).
  const code=/^(COURSE|LMS_RELEASE|IMAGE)_[A-Z_]+/.exec(error?.message||'')?.[0];
  const raw=String(error?.stderr||'').split('\n').map(s=>s.trim()).find(Boolean)||String(error?.message||'').split('\n')[0]||'';
  const detail=raw.slice(0,300).replace(/(bearer|token|authorization)[^\s]*/gi,'$1<redacted>');
  console.error(code?('COURSE_PLAN_FAILED:'+code):'COURSE_PLAN_VERIFICATION_FAILED');
  if(detail)console.error('COURSE_PLAN_DETAIL:'+detail);
  process.exitCode=1;
 }
}


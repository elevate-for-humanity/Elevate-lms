import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {capstoneRecoveryMigration} from '../supabase/icbp-capstone-recovery-schema.mjs';
import {readApprovedReleaseClaim} from '../gcp/claim-approved-release.mjs';
import {readOriginalJobInventory,latestOriginalNamedJobs} from '../gcp/verified-service-release.mjs';
import {inspectExactMainCI} from '../gcp/require-exact-lms-ci.mjs';
import {requireReviewedSchemaRelease} from '../gcp/require-reviewed-schema-release.mjs';
import {classifyCourseSourcePaths,courseSourceScope} from '../gcp/course-release-scope.mjs';

// This one-time continuation uses the already reviewed worker. Source recovery
// code stays outside the worker image and does not request a new deployment.
export const CAPSTONE_SCOPE=Object.freeze({
 courseId:'5a72b6d1-6a05-4294-832b-0a836ac4a74d',buildId:'88b2275e-ab36-4aad-b696-c5ebe491fd4e',
 jobId:'9a7a6ab9-5223-4d96-9293-68300f089f78',successorJobId:'477a6207-8833-4c72-8bc0-d8a45caf3701',
});
// The reviewed migration is the sole source of the allowed runtime identity.
// Its RPC and legacy-write guard must agree. A future deployment requires an
// independently reviewed exact SHA and digest in that same release artifact.
export function readCapstoneRuntimePin(){
 const {version,name,sha256}=capstoneRecoveryMigration;
 const sql=readFileSync(new URL('../../supabase/migrations/'+version+'_'+name+'.sql',import.meta.url),'utf8');
 if(createHash('sha256').update(sql).digest('hex')!==sha256)throw Error('ICBP_CAPSTONE_MIGRATION_DRIFT');
 const sha=[...sql.matchAll(/p_image_sha IS DISTINCT FROM '([a-f0-9]{40})'/g)];
 const digest=[...sql.matchAll(/p_image_digest IS DISTINCT FROM '(sha256:[a-f0-9]{64})'/g)];
 if(sha.length!==1||digest.length!==1||!sql.includes("'imageSha','"+sha[0][1]+"'")||
  !sql.includes("'imageDigest','"+digest[0][1]+"'"))throw Error('ICBP_CAPSTONE_PIN_MISMATCH');
 return Object.freeze({imageSha:sha[0][1],imageDigest:digest[0][1]});
}
export const CAPSTONE_RUNTIME=readCapstoneRuntimePin();
const baseline='f6a5e5dbe82b39b1038c27bb4a2805a9952d9163';
const corrections=[
 'cdd6afbd8d18456771d5f71aa75920c90079a4eb', // retained producer and quantity matching
 '0cbffc42aa36390f1be90eb3f0595cc9c068355d', // repeated-token coverage
 '2133a329cf320647f18c17f96b48a4142be093dd', // load failing-step findings
 '643d3a249e972ffa57157c0a2660c44f5c2bce40', // retain saved caption inspection
 'add2cfad1e476b16386486569dee676e8595b756', // persist validated synchronization before media handoff
];
const reviewedBlobs=new Map([
 ['lib/ai/paris-identity.ts','17ee5e9cbcc134af0122e4196664de051b34c202'],
 ['lib/ai/runtime/command-executor.ts','b23c06f7323a022caeb2386bcbfeb67ba17c26f4'],
 ['lib/ai/tools/executor.ts','f303885633a66c3afe3f59763e418e433ab32c0a'],
 ['tests/worker/paris-single-dispatch-audit.test.mjs','0f7b480897f88fe95410e2e22f02f150f71b5a58'],
]);
const repoRoot=fileURLToPath(new URL('../../',import.meta.url));
const git=args=>execFileSync('git',['--no-replace-objects',...args],{cwd:repoRoot,encoding:'utf8',
 stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:8*1024*1024});
export function verifyCapstoneSource({imageSha,read=git}={}){
 if(imageSha!==CAPSTONE_RUNTIME.imageSha)throw Error('ICBP_CAPSTONE_RUNTIME_SHA_REQUIRED');
 const head=read(['rev-parse','--verify','HEAD^{commit}']).trim();
 if(!/^[a-f0-9]{40}$/.test(head))throw Error('ICBP_CAPSTONE_CHECKOUT_REQUIRED');
 for(const sha of [baseline,...corrections])read(['merge-base','--is-ancestor',sha,imageSha]);
 const plan=courseSourceScope({lastVerifiedWorkerSha:imageSha,approvedSha:head,
  execute:(_command,args)=>read(args)});
 if(plan.required)throw Error('ICBP_CAPSTONE_WORKER_DEPLOYMENT_PENDING');
 const changes=read(['diff','--no-renames','--no-abbrev','--raw','-z',baseline,imageSha,'--']).split('\0');
 if(changes.pop()!==''||changes.length%2)throw Error('ICBP_CAPSTONE_SOURCE_INVENTORY_INVALID');
 for(let i=0;i<changes.length;i+=2){
  const path=changes[i+1];
  if(!classifyCourseSourcePaths([path]).required)continue;
  const match=/^:100644 100644 [a-f0-9]{40} ([a-f0-9]{40}) M$/.exec(changes[i]);
  if(!match||reviewedBlobs.get(path)!==match[1])throw Error('ICBP_CAPSTONE_SOURCE_DRIFT');
 }
 return head;
}
export async function verifyCapstoneRelease({imageSha,env,read=git,request=fetch,inspect=inspectExactMainCI,
  claim=readApprovedReleaseClaim,inventory=readOriginalJobInventory,schema=requireReviewedSchemaRelease}={}){
 const token=env.GH_TOKEN;
 if(!token?.trim())throw Error('ICBP_CAPSTONE_RELEASE_PROOF_REQUIRED');
 const head=verifyCapstoneSource({imageSha,read});
 const current=await inspect({sha:head,token,request});
 if(current?.status!=='verified'||current.sha!==head)throw Error('ICBP_CAPSTONE_MAIN_GATE_REQUIRED');
 const release=await schema({sha:head,token,request});
 if(release?.verified!==true||release.commit!==head||!Number.isSafeInteger(release.schemaJobId)||
    !Number.isSafeInteger(release.controllerRunId))throw Error('ICBP_CAPSTONE_SCHEMA_RELEASE_REQUIRED');
 const marker=await claim({sha:imageSha,token,request});
 if(marker?.sha!==imageSha||!marker.provenance?.artifactId||!Number.isSafeInteger(marker.runId))
  throw Error('ICBP_CAPSTONE_RELEASE_MARKER_REQUIRED');
 const api=async path=>{
  const response=await request('https://api.github.com/repos/elevate-for-humanity/Elevate-lms/'+path,
   {method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
    redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('ICBP_CAPSTONE_RELEASE_PROOF_HTTP_'+response.status);
  return response.json();
 };
 const jobs=latestOriginalNamedJobs(await inventory({api,runId:marker.runId}),marker.runId);
 for(const name of ['schema / supabase-migrations','course / admission','course / build','course / deploy']){
  const job=jobs.get(name);
  if(job?.status!=='completed'||job.conclusion!=='success'||job.head_sha!==imageSha)
   throw Error('ICBP_CAPSTONE_PROTECTED_DEPLOYMENT_REQUIRED');
 }
 const steps=jobs.get('course / deploy').steps;
 for(const name of ['Recheck exact approved SHA before deployment writes',
  'Verify all five deployed worker image digests and runtime identities']){
  if(!Array.isArray(steps)||steps.filter(s=>s.name===name&&s.status==='completed'&&s.conclusion==='success').length!==1)
   throw Error('ICBP_CAPSTONE_DEPLOYMENT_EVIDENCE_REQUIRED');
 }
 return {head,runId:marker.runId};
}
const runtimeVerifier=fileURLToPath(new URL('../gcp/verify-course-runtime-contract.mjs',import.meta.url));
const names=['elevate-course-builder','elevate-course-builder-parallel','elevate-course-instruction','elevate-course-media','elevate-course-quality'];
export function capstoneScopeFromEnv(env){
 return {courseId:env.REPAIR_RESUME_COURSE_ID,buildId:env.REPAIR_RESUME_BUILD_ID,
  jobId:env.REPAIR_RESUME_JOB_ID,successorJobId:env.REPAIR_RESUME_SUCCESSOR_JOB_ID};
}
export function verifyCapstoneRuntime({imageSha,env=process.env,execute=execFileSync}={}){
 if(imageSha!==CAPSTONE_RUNTIME.imageSha)throw Error('ICBP_CAPSTONE_RUNTIME_SHA_REQUIRED');
 // The existing verifier checks the registry digest and service identity of
 // both builders and all three roles. It performs only gcloud describe calls.
 const childEnv={...env,IMAGE_SHA:imageSha};
 delete childEnv.SUPABASE_SERVICE_ROLE_KEY;
 delete childEnv.GH_TOKEN;
 const proof=JSON.parse(execute(process.execPath,[runtimeVerifier],
  {env:childEnv,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:420000,maxBuffer:1_000_000}));
 if(proof?.verified!==true||proof.commit!==imageSha||!Array.isArray(proof.workers)||proof.workers.length!==names.length||
  names.some((name,index)=>proof.workers.filter(row=>row.name===name&&row.region===(index===0?'us-central1':'us-east1')&&
   row.imageDigest===CAPSTONE_RUNTIME.imageDigest&&row.identityVerified===true).length!==1))
  throw Error('ICBP_CAPSTONE_RUNTIME_READBACK_MISMATCH');
 return {...CAPSTONE_RUNTIME};
}
export async function resumeCapstonePair({scope,env=process.env,request=fetch,verify=verifyCapstoneRuntime,
 verifyRelease=verifyCapstoneRelease}={}){
 if(!scope||!Object.keys(CAPSTONE_SCOPE).every(key=>scope[key]===CAPSTONE_SCOPE[key]))
  throw Error('INVALID_CAPSTONE_PAIR_SCOPE');
 const token=env.SUPABASE_SERVICE_ROLE_KEY;
 if(!token)throw Error('DATABASE_AUTH_REQUIRED');
 await verifyRelease({imageSha:env.IMAGE_SHA,env,request});
 const {imageSha,imageDigest}=await verify({imageSha:env.IMAGE_SHA,env});
 if(imageSha!==CAPSTONE_RUNTIME.imageSha||imageDigest!==CAPSTONE_RUNTIME.imageDigest)
  throw Error('ICBP_CAPSTONE_RUNTIME_READBACK_MISMATCH');
 // One non-replayed transaction. The database rechecks the locked runtime
 // ledger, receipts, lesson evidence, identities, counters and predecessor.
 const response=await request('https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/rpc/resume_icbp_capstone_pair_v1',{
  method:'POST',redirect:'error',headers:{apikey:token,Authorization:'Bearer '+token,'Content-Type':'application/json'},
  signal:AbortSignal.timeout(15000),body:JSON.stringify({p_course:scope.courseId,p_build:scope.buildId,
   p_media:scope.jobId,p_quality:scope.successorJobId,p_image_sha:imageSha,p_image_digest:imageDigest})});
 if(!response.ok)throw Error('CAPSTONE_PAIR_ADMISSION_HTTP_'+response.status);
 const receipt=await response.json();
 if(!['admitted','already_admitted'].includes(receipt?.status)||receipt.media!==scope.jobId||
  receipt.quality!==scope.successorJobId||receipt.imageSha!==imageSha||receipt.imageDigest!==imageDigest||
  receipt.mediaGeneration!==127||receipt.qualityGeneration!==30)throw Error('INVALID_CAPSTONE_PAIR_RECEIPT');
 return {status:'repair_resume_checked',jobIds:receipt.status==='admitted'?[scope.jobId]:[],
  waitingJobIds:receipt.status==='admitted'?[scope.successorJobId]:[],
  receipt:{status:receipt.status,media:scope.jobId,quality:scope.successorJobId,
    imageSha,imageDigest,mediaGeneration:127,qualityGeneration:30}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  console.info(JSON.stringify(await resumeCapstonePair({scope:capstoneScopeFromEnv(process.env)})));
 }catch(error){
  // Provider exceptions can include command output, response content or
  // credentials. Emit only known fixed diagnostics or a generic error.
  const safe=/^(?:ICBP_CAPSTONE_[A-Z_]{1,48}|INVALID_CAPSTONE_PAIR_SCOPE|INVALID_CAPSTONE_PAIR_RECEIPT|DATABASE_AUTH_REQUIRED|CAPSTONE_PAIR_ADMISSION_HTTP_[1-5][0-9]{2})$/;
  console.error(safe.test(error?.message??'')?error.message:'ICBP_CAPSTONE_RECOVERY_UNVERIFIED');
  process.exitCode=1;
 }
}

import {pathToFileURL} from 'node:url';
const COURSES=new Set(['a6b0b712-1cf0-475a-ba79-ee2023dea8ec',
 '580f7eeb-aa36-4b2a-8526-bbfa6899bb14','d48c61c4-8880-4d9d-9ab5-fab4dd51b201',
 'e9a2547c-ae03-418e-97fc-51377d438f8c']);
const ROOT='https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/ultimate_build_jobs';
export async function resumeRepairedCourseJobs({imageSha,imageDigest,env=process.env,request=fetch,now=new Date(),scope=null}={}) {
 // An explicit owner-scoped repair must never fall back to global writes.
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(scope!==null&&(!scope||!['courseId','buildId','jobId'].every(k=>typeof scope[k]==='string'&&uuid.test(scope[k]))))throw Error('INVALID_REPAIR_RESUME_SCOPE');
 if(!/^[a-f0-9]{40}$/.test(imageSha??'')||!/^sha256:[a-f0-9]{64}$/.test(imageDigest??''))throw Error('VERIFIED_REPAIR_IMAGE_REQUIRED');
 const token=env.SUPABASE_SERVICE_ROLE_KEY;if(!token)throw Error('DATABASE_AUTH_REQUIRED');
 const headers={apikey:token,Authorization:'Bearer '+token};
 // A job can be left status='queued' after its retry budget is exhausted:
 // queue.fail() only sets 'failed' when attempts>=max_attempts, but a later
 // bounded repair requeue (requeueForRepair) or lease expiry can return it to
 // 'queued' without restoring the budget. Such a row is NOT claimable — the
 // claim predicate requires attempts<max_attempts — and it is NOT 'failed', so
 // the recovery scan below never sees it. The whole course then stalls with
 // zero runnable stages. Normalize these stranded rows to 'failed' so the
 // existing recovery scan can resume them from their saved cursor. This is a
 // truthful correction: an exhausted row is failed, not runnable.
 if(scope===null){
 const zombieUrl=new URL(ROOT);
 zombieUrl.searchParams.set('select','id,status,attempts,max_attempts,execution_generation,lease_owner,lease_expires_at,last_error,external_execution_id,updated_at');
 zombieUrl.searchParams.set('status','eq.queued');
 const zombieResponse=await request(zombieUrl,{headers,signal:AbortSignal.timeout(15000)});
 if(!zombieResponse.ok)throw Error('REPAIR_ZOMBIE_READ_HTTP_'+zombieResponse.status);
 const queuedRows=await zombieResponse.json();
 if(!Array.isArray(queuedRows))throw Error('REPAIR_ZOMBIE_INVENTORY_INVALID');
 const zombies=queuedRows.filter(j=>Number.isSafeInteger(j.attempts)&&Number.isSafeInteger(j.max_attempts)&&
  j.max_attempts>=1&&j.attempts>=j.max_attempts&&!j.lease_owner&&!j.lease_expires_at&&!j.external_execution_id);
 for(const zombie of zombies){
  const target=new URL(ROOT);
  target.searchParams.set('id','eq.'+zombie.id);
  target.searchParams.set('status','eq.queued');
  target.searchParams.set('attempts','eq.'+zombie.attempts);
  target.searchParams.set('max_attempts','eq.'+zombie.max_attempts);
  target.searchParams.set('updated_at',zombie.updated_at?'eq.'+zombie.updated_at:'is.null');
  target.searchParams.set('lease_owner','is.null');
  target.searchParams.set('lease_expires_at','is.null');
  target.searchParams.set('external_execution_id','is.null');
  target.searchParams.set('execution_generation','eq.'+zombie.execution_generation);
  const changed=await request(target,{method:'PATCH',headers:{...headers,'Content-Type':'application/json',Prefer:'return=representation'},
   // Never manufacture an empty-error failure: preserve the recorded error,
   // or name the exhaustion, so the monitor can route the remedy.
   body:JSON.stringify({status:'failed',updated_at:now.toISOString(),
    last_error:zombie.last_error||'ULTIMATE_QUEUED_BUDGET_EXHAUSTED: queued row exhausted its retry budget without a recorded failure; normalized to failed so recovery can resume from the saved cursor'}),
   signal:AbortSignal.timeout(15000)});
  // A concurrent claim/repair may have changed the row first; never fail the
  // whole scan for a lost compare-and-swap.
  if(!changed.ok&&changed.status!==409)throw Error('REPAIR_ZOMBIE_WRITE_HTTP_'+changed.status);
 }
 }
 const url=new URL(ROOT);
 url.searchParams.set('select','id,build_id,payload,status,attempts,max_attempts,execution_generation,lease_owner,lease_expires_at,last_error,monitor,build:ultimate_course_builds!inner(course_id,status,profile)');
 url.searchParams.set('status','eq.failed');
 if(scope){url.searchParams.set('id','eq.'+scope.jobId);url.searchParams.set('build_id','eq.'+scope.buildId);url.searchParams.set('build.course_id','eq.'+scope.courseId);}
 const response=await request(url,{headers,signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('REPAIR_RESUME_READ_HTTP_'+response.status);
 const jobs=await response.json();if(!Array.isArray(jobs))throw Error('REPAIR_RESUME_INVENTORY_INVALID');
 if(scope&&(jobs.length>1||jobs.some(j=>j.id!==scope.jobId||j.build_id!==scope.buildId||j.build?.course_id!==scope.courseId)))throw Error('REPAIR_RESUME_SCOPE_MISMATCH');
 const activeUrl=new URL(ROOT);activeUrl.searchParams.set('select','id,build_id,payload,status,available_at,lease_owner,lease_expires_at');
 activeUrl.searchParams.set('status','in.(queued,running)');
 if(scope)activeUrl.searchParams.set('build_id','eq.'+scope.buildId);
 const activeResponse=await request(activeUrl,{headers:scope?{...headers,Prefer:'count=exact'}:headers,signal:AbortSignal.timeout(15000)});
 if(!activeResponse.ok)throw Error('REPAIR_ACTIVE_READ_HTTP_'+activeResponse.status);
 const active=await activeResponse.json();if(!Array.isArray(active))throw Error('REPAIR_ACTIVE_INVENTORY_INVALID');
 if(scope){const total=/\/(\d+)$/.exec(activeResponse.headers?.get('content-range')??'');
  if(!total||Number(total[1])!==active.length||active.some(j=>j.build_id!==scope.buildId))throw Error('REPAIR_ACTIVE_SCOPE_MISMATCH');
 }
 // A repaired image does not create missing licensed course media. Fail closed
 // when a scene-license failure has no course-scoped, ready entitled source.
 const availableMedia = new Map();
 async function hasReadyEntitledSource(courseId,lessonId) {
  // A licensed asset for another lesson is not evidence that the failed
  // lesson has any approved, relevant source media. Require the exact saved
  // canonical lesson association before allowing an expensive retry.
  if(!courseId || !lessonId)return false;
  const key=courseId+':'+lessonId;
  if(availableMedia.has(key))return availableMedia.get(key);
  const matchesUrl=new URL('https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/course_lesson_media_matches');
  matchesUrl.searchParams.set('select','entitlement_id,match_score,status');
  matchesUrl.searchParams.set('course_id','eq.'+courseId);
  matchesUrl.searchParams.set('lesson_id','eq.'+lessonId);
  matchesUrl.searchParams.set('status','in.(approved,attached)');
  matchesUrl.searchParams.set('match_score','gt.0');
  matchesUrl.searchParams.set('limit','100');
  const matchesResponse=await request(matchesUrl,{headers,signal:AbortSignal.timeout(15000)});
  if(!matchesResponse.ok)throw Error('REPAIR_MEDIA_MATCH_READ_HTTP_'+matchesResponse.status);
  const matches=await matchesResponse.json();
  if(!Array.isArray(matches))throw Error('REPAIR_MEDIA_MATCH_INVALID');
  const ids=[...new Set(matches.map(m=>m.entitlement_id).filter(x=>typeof x==='string' && /^[0-9a-f-]{36}$/i.test(x)))];
  if(!ids.length){availableMedia.set(key,false);return false;}
  const mediaUrl=new URL('https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/course_videos');
  mediaUrl.searchParams.set('select','id');
  mediaUrl.searchParams.set('course_id','eq.'+courseId);
  mediaUrl.searchParams.set('status','eq.ready');
  mediaUrl.searchParams.set('asset_role','eq.source_broll');
  mediaUrl.searchParams.set('entitlement_id','in.('+ids.join(',')+')');
  mediaUrl.searchParams.set('limit','1');
  const mediaResponse=await request(mediaUrl,{headers,signal:AbortSignal.timeout(15000)});
  if(!mediaResponse.ok)throw Error('REPAIR_MEDIA_EVIDENCE_READ_HTTP_'+mediaResponse.status);
  const mediaRows=await mediaResponse.json();
  if(!Array.isArray(mediaRows))throw Error('REPAIR_MEDIA_EVIDENCE_INVALID');
  const available=mediaRows.length>0;
  availableMedia.set(key,available);
  return available;
 }
 async function canResumeCaptionInspection(job) {
  const competency = job.payload.autopilot.competencyId;
  if(typeof competency !== 'string' || !competency)return false;
  const checkpointUrl=new URL('https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/ultimate_lesson_builds');
  checkpointUrl.searchParams.set('select','repair:artifacts->__repairState');
  checkpointUrl.searchParams.set('build_id','eq.'+job.build_id);
  checkpointUrl.searchParams.set('competency_id','eq.'+competency);
  checkpointUrl.searchParams.set('limit','2');
  const checkpoint=await request(checkpointUrl,{headers,signal:AbortSignal.timeout(15000)});
  if(!checkpoint.ok)throw Error('REPAIR_CAPTION_CHECKPOINT_HTTP_'+checkpoint.status);
  const rows=await checkpoint.json();
  if(!Array.isArray(rows)||rows.length!==1)return false;
  const repair=rows[0].repair, directive=repair?.directive;
  if(repair?.status!=='diagnosed'||directive?.version!=='verified-repair-v1'||
    directive.target!=='finished_media_qa'||directive.failedStep!=='finished_media_qa'||
    directive.previousTarget!=='synchronization')return false;
  const readiness=await request(
   'https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/rpc/ultimate_autopilot_ready_jobs',
   {method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({p_jobs:[job.id]}),signal:AbortSignal.timeout(15000)});
  if(!readiness.ok)throw Error('REPAIR_CAPTION_READINESS_HTTP_'+readiness.status);
  const ready=await readiness.json();
  return Array.isArray(ready)&&ready.length===1&&ready[0]===job.id;
 }
 const repairOwnerCache=new Map();
 async function hasUnfinishedCodeRepair(job) {
  const id=job.monitor?.repairId;
  if(!id)return false;
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))return true;
  const key=id+':'+job.id;
  if(repairOwnerCache.has(key))return repairOwnerCache.get(key);
  const ownerUrl=new URL('https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/paris_code_repairs');
  ownerUrl.searchParams.set('select','id,status,source_job_id');ownerUrl.searchParams.set('id','eq.'+id);
  const ownerResponse=await request(ownerUrl,{headers,signal:AbortSignal.timeout(15000)});
  if(!ownerResponse.ok)throw Error('REPAIR_OWNER_READ_HTTP_'+ownerResponse.status);
  const rows=await ownerResponse.json();
  if(!Array.isArray(rows))throw Error('REPAIR_OWNER_INVENTORY_INVALID');
  const unfinished=rows.length!==1||rows[0].id!==id||rows[0].source_job_id!==job.id||
    !['blocked','verified'].includes(rows[0].status);
  repairOwnerCache.set(key,unfinished);return unfinished;
 }
 const seenBuilds=new Set(active.map(row=>row.build_id));
 const seenLessons=new Set(active.filter(row=>row.payload?.autopilot)
  .map(row=>row.build_id+':'+row.payload.autopilot.competencyId));
 const admittedLessons=new Set();
 const activeById=new Map(active.filter(row=>typeof row.id==='string').map(row=>[row.id,row]));
 function hasBlockingLessonWork(job) {
  const competency=job.payload?.autopilot?.competencyId;
  return active.filter(row=>row.build_id===job.build_id && row.payload?.autopilot?.competencyId===competency)
   .some(row=>{
    const visited=new Set();
    while(row) {
     // Ignore only exact, unleased queued descendants of this failed job.
     // A newer producer, a live worker, or an unproved dependency still fences it.
     if(typeof row.id!=='string'||visited.has(row.id)||row.status!=='queued'||
       row.lease_owner||row.lease_expires_at||row.build_id!==job.build_id||
       row.payload?.autopilot?.version!=='three-role-v1'||
       typeof competency!=='string'||row.payload.autopilot.competencyId!==competency)return true;
     visited.add(row.id);
     const prerequisite=row.payload.autopilot.prerequisiteJobId;
     if(prerequisite===job.id)return false;
     row=activeById.get(prerequisite);
    }
    return true;
   });
 }

 // Historical attempts remain evidence. Recover the furthest saved cursor
 // once per build, never an older attempt alongside an active continuation.
 jobs.sort((a,b)=>Number(b.payload?.nextCompetencyIndex??0)-Number(a.payload?.nextCompetencyIndex??0));
 const resumed=[];
 for(const job of jobs){
  const pool=job.payload?.autopilot?.version==='three-role-v1';
  const key=job.build_id+':'+job.payload?.autopilot?.competencyId;
  if(!job.build_id||(pool?(admittedLessons.has(key)||(seenLessons.has(key)&&hasBlockingLessonWork(job))):seenBuilds.has(job.build_id)))continue;
  if(job.status!=='failed'||(!pool&&!COURSES.has(job.build?.course_id))||job.build?.profile?.ownerPaused===true||
   ['published','archived','cancelled'].includes(job.build?.status)||job.monitor?.enabled!==true||
   job.monitor?.lastRepairDeployment?.imageSha===imageSha||
   (scope&&(job.lease_owner!==null||job.lease_expires_at!==null))||
   (job.lease_expires_at && !(Date.parse(job.lease_expires_at)<=now.getTime()))||
   !Number.isSafeInteger(job.execution_generation)||
   !Number.isSafeInteger(job.attempts)||job.attempts<0||
   !Number.isSafeInteger(job.max_attempts)||job.max_attempts<1||
   job.attempts>job.max_attempts||job.max_attempts>10)continue;
  const error=String(job.last_error??'');
  // New tested code can recover internal defects. Missing evidence, permissions,
  // storage quota and intentional pauses still need their real remedy.
  // A finished-media MP4 401 from a private configured object is an expired
  // checkpoint signature. The deployed worker renews that exact object before
  // QA, so it is safe to resume. Other authorization failures remain external.
  const renewableStoredMediaRead =
   /FINDINGS=.*finished_media_qa.*(?:MP4|captions|transcript) returned HTTP 401/i.test(error) &&
   (!pool || job.payload.autopilot.role === 'quality');
  // Retry an isolated transient B2 PUT incident only after this exact
  // deployment has independently proved private PUT/HEAD/GET/delete. Do not
  // retry a provider outage using a new paid renderer, and never compete with
  // a PARIS-owned code repair or retry an approval/license failure.
  const verifiedTransientB2Incident = pool &&
   job.payload?.autopilot?.role==='media' &&
   env.COURSE_B2_VERIFIED_FOR_THIS_RELEASE==='true' &&
   !job.monitor?.repairId &&
   /^ULTIMATE_INTERNAL_REPAIR_REQUIRED:[^:]+:FINDINGS=\[\{"step":"lesson_film_render","severity":"error","code":"ULTIMATE_VIDEO_RENDER_FAILED","message":"ULTIMATE_VIDEO_RENDER_FAILED:COURSE_OBJECT_STORAGE_UPLOAD_FAILED:internal incident"\}\]$/.test(error);
  const durableExternalBlocker =
   (/OWNER_|AUTHORIZ|ULTIMATE_AUTHORED_BLUEPRINT_OR_INSTRUCTIONAL_SOURCES_REQUIRED|SOURCE_GAP|DEPENDENCIES|storage cap exceeded|COURSE_OBJECT_STORAGE|HTTP (401|403)/i.test(error) &&
    !renewableStoredMediaRead && !verifiedTransientB2Incident) ||
   /\b(?:LICENSE_APPROVAL_REQUIRED|MEDIA_LICENSE_REQUIRED|MEDIA_SOURCE_APPROVAL_REQUIRED)\b/i.test(error);
  // Per-scene license metadata and saved-assignment findings are internal
  // contract defects after an approved-source deployment, so the verified new
  // image must be allowed to resume those saved checkpoints.
  let repairedPlaybackTimeout=false;
  if(pool&&job.payload.autopilot.role==='quality'&&error.startsWith('ULTIMATE_PROGRESS_STALLED:')){
   try { repairedPlaybackTimeout=JSON.parse(error.slice('ULTIMATE_PROGRESS_STALLED:'.length)).phase==='autopilot:quality:learner_runthrough'; } catch {}
  }
  const captionInspection=pool&&job.payload.autopilot.role==='media'&&
   error==='ULTIMATE_AUTOPILOT_STAGE_NOT_COMPLETE:synchronization'&&
   await canResumeCaptionInspection(job);
  if((!error.startsWith('ULTIMATE_INTERNAL_REPAIR_REQUIRED:')&&!repairedPlaybackTimeout&&!captionInspection)||durableExternalBlocker)continue;
  // Do not spend another execution generation on scenes with no licensed source.
  // An eligible image still requires normal scene-specific relevance validation.
  if(/ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED|licensed third-party scenes are missing entitlement\/license evidence/i.test(error) &&
     !(await hasReadyEntitledSource(job.build?.course_id, job.build?.profile?.canonicalLessonIds?.[job.payload?.autopilot?.competencyId]))) continue;
  if(await hasUnfinishedCodeRepair(job))continue;
  const target=new URL(ROOT);target.searchParams.set('id','eq.'+job.id);
  target.searchParams.set('status','eq.failed');
  if(scope){target.searchParams.set('build_id','eq.'+scope.buildId);target.searchParams.set('lease_owner','is.null');target.searchParams.set('lease_expires_at','is.null');}
  target.searchParams.set('execution_generation','eq.'+job.execution_generation);
  target.searchParams.set('attempts','eq.'+job.attempts);
  target.searchParams.set('max_attempts','eq.'+job.max_attempts);
  target.searchParams.set('or','(lease_expires_at.is.null,lease_expires_at.lte.'+now.toISOString()+')');
  target.searchParams.set('monitor',job.monitor==null?'is.null':'eq.'+JSON.stringify(job.monitor));
  // Recovery grants only one additional claim if the current retry budget was
  // exhausted. Never erase cumulative attempts or historical claim evidence.
  const nextMaxAttempts=Math.max(job.max_attempts,job.attempts+1);
  if(nextMaxAttempts>10)continue;
  const body={status:'queued',max_attempts:nextMaxAttempts,execution_generation:job.execution_generation+1,
   lease_owner:null,lease_expires_at:null,last_error:null,available_at:now.toISOString(),updated_at:now.toISOString(),
   monitor:{...job.monitor,lastRepairDeployment:{imageSha,imageDigest,at:now.toISOString(),previousError:error}}};
  // Once an eligible cursor is selected, a lost admission race must not
  // reopen an older historical attempt from the same build or lesson.
  if(pool){seenLessons.add(key);admittedLessons.add(key);}else seenBuilds.add(job.build_id);
  const changed=await request(target,{method:'PATCH',headers:{...headers,'Content-Type':'application/json',Prefer:'return=representation'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(!changed.ok){
   // Another coordinator may have queued work after our active scan. The
   // unique active-build index prevents duplication; do not fail deployment.
   if(changed.status===409){
    // The active-build uniqueness constraint already admitted a continuation.
    // Fence every older saved cursor in this scan as well; never race it next.
    continue;
   }
   throw Error('REPAIR_RESUME_WRITE_HTTP_'+changed.status);
  }
  const saved=await changed.json();if(!Array.isArray(saved))throw Error('REPAIR_RESUME_READBACK_INVALID');
  if(saved.length===1&&saved[0].id===job.id&&saved[0].status==='queued'&&saved[0].execution_generation===job.execution_generation+1){
   resumed.push(job.id);
  }
  else if(saved.length)throw Error('REPAIR_RESUME_READBACK_INVALID');
 }
 return {status:'repair_resume_checked',jobIds:resumed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {google,PROJECT}=await import('./runtime-config.mjs');
 const sha=process.env.IMAGE_SHA;
 if(!/^[a-f0-9]{40}$/.test(sha??''))throw Error('VERIFIED_REPAIR_IMAGE_REQUIRED');
 const image='us-central1-docker.pkg.dev/'+PROJECT+'/elevate/ultimate-worker';
 const digest=google(['artifacts','docker','images','describe',image+':'+sha,'--project='+PROJECT,'--format=value(image_summary.digest)']).trim();
 for(const [name,region]of [['elevate-course-builder','us-central1'],['elevate-course-builder-parallel','us-east1'],
  ['elevate-course-instruction','us-east1'],['elevate-course-media','us-east1'],['elevate-course-quality','us-east1']]){
  const job=JSON.parse(google(['run','jobs','describe',name,'--project='+PROJECT,'--region='+region,'--format=json']));
  if(job.spec?.template?.spec?.template?.spec?.containers?.[0]?.image!==image+'@'+digest)throw Error('REPAIR_IMAGE_READBACK_MISMATCH');
 }
 const keys=['REPAIR_RESUME_COURSE_ID','REPAIR_RESUME_BUILD_ID','REPAIR_RESUME_JOB_ID'];
 const scope=keys.some(key=>Object.hasOwn(process.env,key))?{courseId:process.env[keys[0]],buildId:process.env[keys[1]],jobId:process.env[keys[2]]}:null;
 console.log(JSON.stringify(await resumeRepairedCourseJobs({imageSha:sha,imageDigest:digest,scope})));
}


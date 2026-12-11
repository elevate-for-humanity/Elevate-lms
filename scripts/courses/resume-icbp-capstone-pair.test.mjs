import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {CAPSTONE_SCOPE as pair,CAPSTONE_RUNTIME as worker,capstoneScopeFromEnv,verifyCapstoneRuntime,verifyCapstoneSource,verifyCapstoneRelease,resumeCapstonePair} from './resume-icbp-capstone-pair.mjs';
import {resumeRepairedCourseJobs} from '../gcp/resume-repaired-course-jobs.mjs';
import {classifyCourseSourcePaths} from '../gcp/course-release-scope.mjs';
import {capstoneRecoveryMigration,capstoneRecoverySchemaQuery} from '../supabase/icbp-capstone-recovery-schema.mjs';
const imageSha='a'.repeat(40),imageDigest='sha256:'+'b'.repeat(64);
const env={SUPABASE_SERVICE_ROLE_KEY:'test',IMAGE_SHA:worker.imageSha};
const registry='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/ultimate-worker@';
const verifyRelease=async()=>({head:worker.imageSha,runId:1});
const invoke=(scope,request)=>resumeCapstonePair({env,scope,request,verifyRelease,verify:()=>worker});

test('explicit capstone scope is mandatory and ambiguous requests are never replayed',async()=>{
 const vars={REPAIR_RESUME_COURSE_ID:pair.courseId,REPAIR_RESUME_BUILD_ID:pair.buildId,REPAIR_RESUME_JOB_ID:pair.jobId,
  REPAIR_RESUME_SUCCESSOR_JOB_ID:pair.successorJobId};
 assert.deepEqual(capstoneScopeFromEnv(vars),pair);
 let calls=0;
 const unavailable=async()=>{calls++;throw Error('ambiguous timeout');};
 for(const scope of [capstoneScopeFromEnv({}),capstoneScopeFromEnv({REPAIR_RESUME_SUCCESSOR_JOB_ID:''}),
   {...pair,jobId:pair.courseId},{...pair,courseId:pair.jobId},{...pair,successorJobId:''},{...pair,buildId:pair.courseId}]){
  await assert.rejects(invoke(scope,unavailable),/INVALID_CAPSTONE_PAIR_SCOPE/);
 }
 assert.equal(calls,0);
 await assert.rejects(invoke(pair,unavailable),/ambiguous timeout/);
 assert.equal(calls,1);
 await assert.rejects(invoke(pair,async()=>({ok:false,status:403})),/CAPSTONE_PAIR_ADMISSION_HTTP_403/);
 await assert.rejects(invoke(pair,async()=>({ok:true,json:async()=>({status:'admitted'})})),/INVALID_CAPSTONE_PAIR_RECEIPT/);
 await assert.rejects(resumeCapstonePair({scope:pair,env,request:unavailable,verifyRelease,verify:()=>({imageSha,imageDigest})}),/RUNTIME_READBACK_MISMATCH/);
 assert.equal(calls,1);
});
test('the existing runtime verifier must prove all five deployed images and worker identities',()=>{
 const names=['elevate-course-builder','elevate-course-builder-parallel','elevate-course-instruction','elevate-course-media','elevate-course-quality'];
 const proof={verified:true,commit:worker.imageSha,workers:names.map((name,index)=>({name,
  region:index===0?'us-central1':'us-east1',imageDigest:worker.imageDigest,identityVerified:true}))};
 let calls=0;
 const execute=(node,args,options)=>{
  calls++;assert.equal(node,process.execPath);
  assert.ok(args[0].endsWith('/scripts/gcp/verify-course-runtime-contract.mjs'));
  assert.deepEqual(args.length,1);
  assert.equal(options.env.SUPABASE_SERVICE_ROLE_KEY,undefined);assert.equal(options.env.IMAGE_SHA,worker.imageSha);return JSON.stringify(proof);
 };
 assert.deepEqual(verifyCapstoneRuntime({imageSha:worker.imageSha,env,execute}),worker);
 for(const name of names){
  const row=proof.workers.find(r=>r.name===name);
  row.imageDigest=imageDigest;
  assert.throws(()=>verifyCapstoneRuntime({imageSha:worker.imageSha,env,execute}),/RUNTIME_READBACK_MISMATCH/);
  row.imageDigest=worker.imageDigest;row.identityVerified=false;
  assert.throws(()=>verifyCapstoneRuntime({imageSha:worker.imageSha,env,execute}),/RUNTIME_READBACK_MISMATCH/);
  row.identityVerified=true;
 }
 const before=calls;
 assert.throws(()=>verifyCapstoneRuntime({imageSha,env,execute}),/RUNTIME_SHA_REQUIRED/);
 assert.equal(calls,before);
});

test('the whole recovery release is outside the unchanged canonical worker build scope',()=>{
 const paths=['scripts/courses/resume-icbp-capstone-pair.mjs','scripts/courses/resume-icbp-capstone-pair.test.mjs',
  'supabase/migrations/20261210182500_guard_icbp_capstone_recovery.sql','scripts/supabase/icbp-capstone-recovery-schema.mjs',
  'scripts/supabase/reviewed-stabilization-migrations.mjs','scripts/supabase/reviewed-stabilization-migrations.test.mjs',
  'supabase/migrations/20261210184933_guard_icbp_empty_media_release.sql','scripts/supabase/icbp-empty-media-schema.mjs',
  'scripts/courses/icbp-empty-media-release.test.mjs',
  'docs/ultimate-course-builder/icbp-capstone-recovery.md','scripts/gcp/plan-approved-course-release.test.mjs'];
 assert.deepEqual(classifyCourseSourcePaths(paths),{required:false});
 // Real worker changes remain covered by the same canonical classifier.
 assert.deepEqual(classifyCourseSourcePaths([...paths,'lib/ultimate-course-builder/core/full-course-runner.ts']),{required:true});
});

test('PostgreSQL capstone pair admission, real queue gates, bounded handoff and rollback',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const migration=name=>readFile(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
 const [core,jobs,roles,completion,exhausted,recovery]=await Promise.all([
  '20260926090000_ultimate_course_builder_core','20260926124500_ultimate_durable_worker',
  '20261027182305_parallel_lesson_autopilots','20261028074705_refresh_autopilot_successor_retry_budget',
  '20261115120000_normalize_ultimate_exhausted_job_budget','20261210182500_guard_icbp_capstone_recovery'].map(migration));
 const course=pair.courseId,build=pair.buildId,media=pair.jobId,quality=pair.successorJobId;
 const canonical='4ab180c3-12d4-4357-af0e-9d21c9912259',lesson='035899ef-098d-468a-8b7b-fb8c3c5f1cf5';
 const pool='f8760de0-03bc-49d0-a12b-301398c0e2ff';
 const coord='00000000-0000-4000-8000-000000000001',instruction='00000000-0000-4000-8000-000000000002';
 const evidence={contractEvidence:{passed:true,version:'ultimate-lesson-2026-10-29.1',checkedAt:'2026-11-09T10:20:20.897Z'}};
 const profile={canonicalLessonIds:{'icbp-capstone':canonical}};
 const directive={status:'diagnosed',directive:{version:'verified-repair-v1',target:'finished_media_qa',
   failedStep:'finished_media_qa',previousTarget:'synchronization'}};
 const steps=['standards_lock','learning_objectives','prerequisites','teaching_sequence','instructor_script',
   'storyboard','visual_assignment','scene_construction','natural_narration','active_teaching',
   'mistakes_and_corrections','assessment_alignment','lesson_film_render'];
 const sql=async(q,params=[])=>(await db.query(q,params)).rows;
 await db.exec(`
  create role anon;create role authenticated;create role service_role bypassrls;
  create schema auth;
  create function auth.role() returns text language sql as $$ select current_setting('request.jwt.claim.role',true) $$;
  set request.jwt.claim.role='service_role';
  create type course_status as enum ('published','archived');
  create table courses(id uuid primary key,status course_status);
  create table course_lessons(id uuid primary key,course_id uuid,status text,is_published boolean,video_url text,video_status text);
  create table ultimate_job_attempt_history(job_id uuid,execution_generation bigint,worker_id text,event_type text);
  create table paris_code_repairs(id uuid primary key,status text,source_job_id uuid);
  create table ultimate_autopilot_runtime(singleton boolean primary key,image_sha text,image_digest text,roles jsonb);
  ${core.split('CREATE TABLE IF NOT EXISTS public.ultimate_requirement_traceability')[0]}
  ${jobs.split('CREATE OR REPLACE FUNCTION public.claim_ultimate_build_job')[0]}
  alter table ultimate_build_jobs add column execution_generation bigint not null default 0,add column monitor jsonb not null default '{}',
    add column external_execution_id uuid,add column pending_dependency_resume jsonb;
  ${roles.slice(roles.indexOf('CREATE TABLE public.ultimate_autopilot_pools'),roles.indexOf('CREATE OR REPLACE FUNCTION public.seed_ultimate'))}
  ${roles.slice(roles.indexOf('CREATE OR REPLACE FUNCTION public.ultimate_autopilot_job_ready'),roles.indexOf('CREATE OR REPLACE FUNCTION public.ultimate_assert_autopilot_scope'))}
  ${completion.replace('2026-10-05.1','2026-10-29.1')}
  ${exhausted}
  create function ultimate_autopilot_ready() returns boolean language sql as $$ select true $$;
  insert into courses values('${course}','published');
  insert into course_lessons values('${canonical}','${course}','published',true,null,null);
  insert into ultimate_course_builds(id,course_id,status,profile) values('${build}','${course}','blocked','${JSON.stringify({...profile,ownerPaused:false})}');
  insert into ultimate_build_jobs(id,build_id) values('${coord}','${build}');
  insert into ultimate_autopilot_pools(id,build_id,coordinator_job_id,profile,profile_hash)
    values('${pool}','${build}','${coord}','${JSON.stringify(profile)}',repeat('0',64));
  insert into ultimate_lesson_builds(id,build_id,lesson_key,competency_id,artifacts)
    values('${lesson}','${build}','icbp-capstone','icbp-capstone','${JSON.stringify({__repairState:directive,synchronization:evidence})}');
  insert into ultimate_lesson_steps(lesson_build_id,step,state,artifacts,completed_at)
    select '${lesson}',step,'passed','${JSON.stringify({...evidence,render:{layoutVersion:4}})}','2026-11-09T10:24:47Z'
     from unnest(array['${steps.join("','")}']) step;
  insert into ultimate_lesson_steps(lesson_build_id,step,state,findings,completed_at) values
    ('${lesson}','synchronization','failed','[{"step":"synchronization","severity":"error","code":"REPAIR_PRODUCER_UNCHANGED","message":"REPAIR_PRODUCER_UNCHANGED:synchronization"}]','2026-11-09T10:42:57Z'),
    ('${lesson}','finished_media_qa','failed','[{"step":"finished_media_qa","severity":"error","code":"Media quality gate failed","message":"Media quality gate failed: captions do not cover rendered narration"}]','2026-11-09T10:37:47Z');
  grant usage on schema auth to service_role;
  grant select on all tables in schema public to service_role;
  grant update on ultimate_build_jobs,ultimate_course_builds,ultimate_lesson_builds,ultimate_autopilot_pools,
    ultimate_lesson_steps,paris_code_repairs,ultimate_autopilot_runtime,courses,course_lessons to service_role;
 `);
 await sql('insert into ultimate_autopilot_runtime values(true,$1,$2,$3)',[worker.imageSha,worker.imageDigest,
  JSON.stringify(['instruction','media','quality'].map(role=>({role,name:'elevate-course-'+role,image:registry+worker.imageDigest})))]);
 for(const [id,role,previous,generation,attempts,repairId,oldSha] of [
  [instruction,'instruction',null,5,1],
  [media,'media',instruction,126,6,'97846a95-9c16-471b-9665-4190229d03e3','2178cccdb0935d459888ab5a8e2b410dab9e7586'],
  [quality,'quality',media,29,5,'0cde0d50-66f2-4287-87f4-3767d1e5eefe','83ab4e87df0d9cb5217031fbab445a5b0ddc57ad']]){
  const payload={autopilot:{version:'three-role-v1',poolId:pool,role,competencyId:'icbp-capstone',prerequisiteJobId:previous}};
  const monitor={enabled:true,repairId,lastRepairDeployment:{imageSha:oldSha,imageDigest},preserved:true};
  await sql(`insert into ultimate_build_jobs(id,build_id,job_type,status,attempts,max_attempts,execution_generation,payload,monitor,last_error)
    values($1,$2,$3,$4,$5,$5,$6,$7,$8,$9)`,[id,build,'lesson_autopilot:icbp-capstone:'+role,
    role==='instruction'?'completed':'failed',attempts,generation,JSON.stringify(payload),JSON.stringify(monitor),
    id===media?'ULTIMATE_AUTOPILOT_STAGE_NOT_COMPLETE:synchronization':null]);
  if(repairId)await sql("insert into paris_code_repairs values($1,'blocked',$2)",[repairId,id]);
 }
 const call=async(...args)=>(await sql('select resume_icbp_capstone_pair_v1($1,$2,$3,$4,$5,$6) r',
   args.length?args:[course,build,media,quality,worker.imageSha,worker.imageDigest]))[0].r;
 const snapshot=()=>sql('select * from ultimate_build_jobs order by id');
 const before=await snapshot();
 assert.equal(createHash('sha256').update(recovery).digest('hex'),capstoneRecoveryMigration.sha256);
 await db.exec(recovery);
 assert.deepEqual(await sql(capstoneRecoverySchemaQuery),[{icbp_capstone_recovery_ready:true}]);
 await db.exec(recovery);
 assert.deepEqual(await snapshot(),before);
 await assert.rejects(call(),/CHECKPOINT_CHANGED|BUILD_CHANGED/);
 // The reviewed production checkpoint is never copied. Bind the same guards
 // to three synthetic digests, keeping the real completion ABI untouched.
 let fixture=recovery;
 for(const [pin,value] of [['492248e5e2b3e8b766b30295aef7618a',profile],
   ['ebb076d141909ee7c495afb9e7c0a7af',directive],['d327f61e4e201d3cac6f4871a7d1aa9e',evidence]]){
  assert.ok(fixture.includes(pin));
  fixture=fixture.replace(pin,(await sql('select md5($1::jsonb::text) hash',[JSON.stringify(value)]))[0].hash);
 }
 await db.exec(fixture);
 const rejectChange=async(statement,pattern)=>{
  await db.exec('begin;'+statement);
  try {await assert.rejects(call(),pattern);} finally {await db.exec('rollback');}
  assert.deepEqual(await snapshot(),before);
 };
 await t.test('permissions, ABI and runtime drift reject before any admission',async()=>{
  for(const role of ['anon','authenticated'])await rejectChange('set local role '+role,/permission denied/);
  await rejectChange("set local request.jwt.claim.role='authenticated'",/SERVICE_ROLE_REQUIRED/);
  await rejectChange('alter table ultimate_build_jobs disable trigger guard_icbp_capstone_handoff_v1',/ABI_MISMATCH/);
  await rejectChange('alter table ultimate_build_jobs disable trigger guard_icbp_capstone_admission_v1',/ABI_MISMATCH/);
  await rejectChange(`create or replace function public.guard_icbp_capstone_handoff_v1()
   returns trigger language plpgsql security invoker set search_path='' as $$begin return new;end;$$`,/ABI_MISMATCH/);
  await rejectChange(`drop trigger guard_icbp_capstone_handoff_v1 on ultimate_build_jobs;
   create trigger guard_icbp_capstone_handoff_v1 before update of attempts on ultimate_build_jobs
   for each row execute function public.guard_icbp_capstone_handoff_v1()`,/ABI_MISMATCH/);
  await rejectChange(`create or replace function public.guard_icbp_capstone_admission_v1()
   returns trigger language plpgsql security invoker set search_path='' as $$begin return new;end;$$`,/ABI_MISMATCH/);
  await rejectChange(completion,/ABI_MISMATCH/);
  await rejectChange("update ultimate_autopilot_runtime set roles=roles-0",/RUNTIME_MISMATCH/);
  await rejectChange("update ultimate_autopilot_runtime set image_digest='unverified'",/RUNTIME_MISMATCH/);
  await assert.rejects(call(course,build,quality,media,worker.imageSha,worker.imageDigest),/SCOPE_MISMATCH/);
  await assert.rejects(call(course,build,media,quality,imageSha,imageDigest),/RUNTIME_MISMATCH/);
 });
 await t.test('pause, changed source, superseding work, lease, receipt and wrong generation cannot open either job',async()=>{
  for(const statement of [
   "update ultimate_course_builds set profile=profile-'ownerPaused'",
   "update ultimate_course_builds set profile=profile||'{\"ownerPaused\":true}'",
   "update ultimate_autopilot_pools set state='completed'",
   "update ultimate_autopilot_pools set profile=profile||'{\"changed\":true}'",
   "update course_lessons set video_url='published.mp4'",
   `update ultimate_build_jobs set status='running' where id='${coord}'`,
   `update ultimate_build_jobs set status='failed' where id='${instruction}'`,
   `update ultimate_build_jobs set lease_owner='busy' where id='${media}'`,
   `update ultimate_build_jobs set lease_expires_at=now() where id='${quality}'`,
   `update ultimate_build_jobs set execution_generation=30 where id='${quality}'`,
   `update ultimate_build_jobs set external_execution_id=id where id='${media}'`,
   `update ultimate_build_jobs set attempts=10,max_attempts=10 where id='${media}'`,
   `update ultimate_build_jobs set last_error='OWNER_PAUSED' where id='${quality}'`,
   `update ultimate_build_jobs set payload=payload #- '{autopilot,prerequisiteJobId}' where id='${quality}'`,
   `update ultimate_build_jobs set monitor=monitor-'enabled' where id='${media}'`,
   "update paris_code_repairs set status='verifying'",
   "update paris_code_repairs set source_job_id=null"
  ])await rejectChange(statement,/BUILD_CHANGED|PAIR_CHANGED|PUBLICATION_CHANGED|REPAIR_OWNERSHIP_CHANGED/);
 });
 await t.test('stale directives, mismatched timing, missing contract and a half-write all roll back',async()=>{
  for(const statement of [
   "update ultimate_lesson_builds set artifacts=artifacts #- '{__repairState,directive,target}'",
   "update ultimate_lesson_builds set artifacts=artifacts #- '{synchronization,contractEvidence,checkedAt}'",
   "update ultimate_lesson_steps set completed_at=now() where step='lesson_film_render'",
   "update ultimate_lesson_steps set findings='[]' where step='finished_media_qa'",
   "update ultimate_lesson_steps set artifacts='{}' where step='storyboard'"
  ])await rejectChange(statement,/CHECKPOINT_CHANGED/);
  await rejectChange(`create function skip_quality() returns trigger language plpgsql as $$begin return null;end$$;
   create trigger skip_quality before update on ultimate_build_jobs for each row when (old.id='${quality}') execute function skip_quality()`,
   /ATOMIC_ADMISSION_FAILED/);
 });
 await t.test('untouched legacy single-job and global CLI retain the failed pair while continuing an unrelated eligible job',async()=>{
  const otherBuild='00000000-0000-4000-8000-000000000003',otherJob='00000000-0000-4000-8000-000000000004';
  await db.exec('begin');
  try{
   await sql("insert into ultimate_course_builds(id,course_id,status,profile) values($1,$2,'blocked',$3)",
    [otherBuild,course,JSON.stringify({ownerPaused:false})]);
   await sql(`insert into ultimate_build_jobs(id,build_id,job_type,status,attempts,max_attempts,execution_generation,payload,monitor,last_error)
    values($1,$2,'lesson_autopilot:unrelated:media','failed',1,5,8,$3,'{"enabled":true}',
     'ULTIMATE_INTERNAL_REPAIR_REQUIRED:unrelated:SELECTED_COURSE_SOURCE_DURATION_REQUIRED')`,
    [otherJob,otherBuild,JSON.stringify({autopilot:{version:'three-role-v1',competencyId:'unrelated',role:'media'}})]);
   const writes=[];
   const request=async(url,options)=>{
    const u=new URL(url),p=u.searchParams;
    const response=rows=>({ok:true,headers:{get:()=> '*/'+rows.length},json:async()=>rows});
    if(u.pathname.endsWith('/rpc/ultimate_autopilot_ready_jobs')){
     const ready=[];
     for(const id of JSON.parse(options.body).p_jobs)
      ready.push(...await sql('select id from ultimate_build_jobs where id=$1 and ultimate_autopilot_job_ready(id)',[id]));
     return response(ready.map(row=>row.id));
    }
    if(u.pathname.endsWith('/ultimate_lesson_builds'))return response(await sql(
     "select artifacts->'__repairState' repair from ultimate_lesson_builds where build_id=$1 and competency_id=$2",
     [p.get('build_id').slice(3),p.get('competency_id').slice(3)]));
    if(u.pathname.endsWith('/paris_code_repairs'))return response(await sql(
     'select id,status,source_job_id from paris_code_repairs where id=$1',[p.get('id').slice(3)]));
    assert.ok(u.pathname.endsWith('/ultimate_build_jobs'));
    if(options.method==='PATCH'){
     const id=p.get('id').slice(3),body=JSON.parse(options.body);writes.push(id);
     const changed=await sql(`update ultimate_build_jobs set status=$1,max_attempts=$2,execution_generation=$3,
      lease_owner=$4,lease_expires_at=$5,last_error=$6,available_at=$7,updated_at=$8,monitor=$9
      where id=$10 and status='failed' and execution_generation=$11 and attempts=$12 and max_attempts=$13 and monitor=$14
      returning *`,[body.status,body.max_attempts,body.execution_generation,body.lease_owner,body.lease_expires_at,
       body.last_error,body.available_at,body.updated_at,JSON.stringify(body.monitor),id,
       p.get('execution_generation').slice(3),p.get('attempts').slice(3),p.get('max_attempts').slice(3),p.get('monitor').slice(3)]);
     return response(changed);
    }
    const statuses=p.get('status')==='in.(queued,running)'?['queued','running']:[p.get('status').slice(3)];
    let rows=await sql(`select j.*,jsonb_build_object('course_id',b.course_id,'status',b.status,'profile',b.profile) build
      from ultimate_build_jobs j join ultimate_course_builds b on b.id=j.build_id order by j.id`);
    rows=rows.filter(j=>statuses.includes(j.status)&&(!p.has('id')||j.id===p.get('id').slice(3))&&
      (!p.has('build_id')||j.build_id===p.get('build_id').slice(3)));
    return response(rows);
   };
   const single=await resumeRepairedCourseJobs({...worker,env,request,
    scope:{courseId:course,buildId:build,jobId:media}});
   assert.deepEqual(single.jobIds,[]);
   assert.deepEqual(writes,[media]);
   const global=await resumeRepairedCourseJobs({...worker,env,request});
   assert.deepEqual(global.jobIds,[otherJob]);
   assert.ok(writes.includes(otherJob));
   const retained=(await snapshot()).filter(row=>row.build_id===build);
   assert.deepEqual(retained,before);
  }finally{await db.exec('rollback');}
  assert.deepEqual(await snapshot(),before);
 });
 await t.test('two requests admit exactly one pair, preserve attempts, and cannot falsely pass QA',async()=>{
  await db.exec('set role service_role');
  const request=async(url,options)=>{
   assert.equal(new URL(url).pathname,'/rest/v1/rpc/resume_icbp_capstone_pair_v1');
   assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.equal(options.headers.apikey,'test');
   const p=JSON.parse(options.body);
   const receipt=await call(p.p_course,p.p_build,p.p_media,p.p_quality,p.p_image_sha,p.p_image_digest);
   return {ok:true,json:async()=>({...receipt,unexpectedField:'sensitive provider diagnostics'})};
  };
  const results=await Promise.all([invoke(pair,request),invoke(pair,request)]);
  assert.ok(!JSON.stringify(results).includes('sensitive provider diagnostics'));
  assert.deepEqual(results.flatMap(r=>r.jobIds),[media]);
  assert.deepEqual(results.flatMap(r=>r.waitingJobIds),[quality]);
  assert.deepEqual(results.map(r=>r.receipt.status).sort(),['admitted','already_admitted']);
  await db.exec('reset role');
  const rows=await snapshot();
  for(const row of rows){
   const old=before.find(j=>j.id===row.id);
   if(![media,quality].includes(row.id)){assert.deepEqual(row,old);continue;}
   assert.equal(row.status,'queued');assert.equal(row.attempts,old.attempts);assert.equal(row.max_attempts,old.max_attempts+1);
   assert.equal(row.execution_generation,old.execution_generation+1);assert.equal(row.monitor.preserved,true);
   assert.deepEqual(row.payload,old.payload);assert.equal(row.monitor.icbpCapstoneResumeV1.previousError,old.last_error);
   assert.deepEqual(row.monitor.icbpCapstoneResumeV1.previousDeployment,old.monitor.lastRepairDeployment);
  }
  assert.deepEqual(await sql('select * from ultimate_job_attempt_history'),[]);
  const claim=role=>sql("select * from claim_ultimate_lesson_autopilot('worker',300,$1)",[role]);
  assert.deepEqual(await claim('quality'),[]);
  const [producer]=await claim('media'); assert.equal(producer.attempts,7);assert.equal(producer.execution_generation,128);
  await assert.rejects(sql('update ultimate_build_jobs set attempts=0 where id=$1',[media]),/ATTEMPT_RESET_FORBIDDEN/);
  const complete=()=>sql("select complete_ultimate_lesson_autopilot($1,'worker',128)",[media]);
  await assert.rejects(complete(),/STAGE_NOT_COMPLETE:synchronization/);
  await assert.rejects(sql("update ultimate_build_jobs set attempts=0 where id=$1",[quality]),/PRODUCER_RECEIPT_REQUIRED/);
  assert.deepEqual(await claim('quality'),[]);
  // A test double for the worker's independently validated synchronization
  // receipt. Recovery itself never writes a lesson step.
  await sql("update ultimate_lesson_steps set state='passed',artifacts=$1 where step='synchronization'",[JSON.stringify(evidence)]);
  await complete();
  await assert.rejects(sql('update ultimate_build_jobs set attempts=0,execution_generation=31 where id=$1',[quality]),/HANDOFF_MISMATCH/);
  const [reviewer]=await claim('quality');
  assert.equal(reviewer.attempts,6);assert.equal(reviewer.max_attempts,6);assert.equal(reviewer.execution_generation,31);
  assert.equal(reviewer.monitor.lastUpstreamCompletion.previousAttempts,5);
  assert.equal(reviewer.monitor.lastUpstreamCompletion.producerGeneration,128);
  await assert.rejects(sql('update ultimate_build_jobs set attempts=0 where id=$1',[quality]),/ATTEMPT_RESET_FORBIDDEN/);
  await assert.rejects(sql("select complete_ultimate_lesson_autopilot($1,'worker',31)",[quality]),/STAGE_NOT_COMPLETE:finished_media_qa/);
  assert.equal((await call()).status,'already_admitted');
  assert.equal((await sql('select * from ultimate_job_attempt_history')).length,2);
  assert.deepEqual(await sql('select video_url from course_lessons'),[{video_url:null}]);
 });
});

test('release proof rejects missing fixes, malformed source trees, unreviewed worker blobs and unverified deployment',async()=>{
 const observed=[];
 let delta='',unshipped='';
 const read=args=>{
  if(args[0]==='rev-parse')return worker.imageSha;
  if(args[0]==='merge-base'){observed.push(args[2]);return '';}
  if(args[0]==='diff')return args.includes('--name-only')?unshipped:delta;
  throw Error('unrecognized git command');
 };
 assert.equal(verifyCapstoneSource({imageSha:worker.imageSha,read}),worker.imageSha);
 assert.ok(observed.includes('add2cfad1e476b16386486569dee676e8595b756'));
 assert.ok(observed.includes('cdd6afbd8d18456771d5f71aa75920c90079a4eb'));
 unshipped='lib/ai/paris-identity.ts\0';
 assert.throws(()=>verifyCapstoneSource({imageSha:worker.imageSha,read}),/WORKER_DEPLOYMENT_PENDING/);
 unshipped='scripts/courses/resume-icbp-capstone-pair.mjs\0';
 assert.equal(verifyCapstoneSource({imageSha:worker.imageSha,read}),worker.imageSha);
 unshipped='';
 assert.throws(()=>verifyCapstoneSource({imageSha:worker.imageSha,read:args=>{
  if(args.includes('add2cfad1e476b16386486569dee676e8595b756'))throw Error('missing handoff');
  return read(args);
 }}),/missing handoff/);
 const blob='17ee5e9cbcc134af0122e4196664de051b34c202';
 const changed=path=>':100644 100644 '+imageSha+' '+blob+' M\0'+path+'\0';
 delta=changed('lib/ai/paris-identity.ts');
 assert.equal(verifyCapstoneSource({imageSha:worker.imageSha,read}),worker.imageSha);
 delta=changed('lib/ai/paris-identity.ts').replace(blob,imageSha);
 assert.throws(()=>verifyCapstoneSource({imageSha:worker.imageSha,read}),/SOURCE_DRIFT/);
 delta=changed('lib/video/media-quality-gate.ts');
 assert.throws(()=>verifyCapstoneSource({imageSha:worker.imageSha,read}),/SOURCE_DRIFT/);
 delta='incomplete';assert.throws(()=>verifyCapstoneSource({imageSha:worker.imageSha,read}),/SOURCE_INVENTORY_INVALID/);
 delta='';
 const jobs=['schema / supabase-migrations','course / admission','course / build','course / deploy'].map((name,index)=>({
  name,id:index+1,run_id:1,head_sha:worker.imageSha,status:'completed',conclusion:'success',
  steps:['Recheck exact approved SHA before deployment writes','Verify all five deployed worker image digests and runtime identities']
   .map(name=>({name,status:'completed',conclusion:'success'})),
 }));
 const check=overrides=>verifyCapstoneRelease({imageSha:worker.imageSha,env:{GH_TOKEN:'test'},read,
  inspect:async()=>({status:'verified',sha:worker.imageSha}),
  schema:async()=>({verified:true,commit:worker.imageSha,schemaJobId:20,controllerRunId:10}),
  claim:async()=>({sha:worker.imageSha,runId:1,provenance:{artifactId:1}}),
  inventory:async()=>({jobs,total_count:jobs.length}),...overrides});
 assert.equal((await check()).runId,1);
 await assert.rejects(check({claim:async()=>null}),/RELEASE_MARKER_REQUIRED/);
 await assert.rejects(check({inspect:async()=>({status:'pending'})}),/MAIN_GATE_REQUIRED/);
 await assert.rejects(check({schema:async()=>({verified:true,commit:imageSha})}),/SCHEMA_RELEASE_REQUIRED/);
 jobs[2].head_sha=imageSha;
 await assert.rejects(check(),/PROTECTED_DEPLOYMENT_REQUIRED/);
 jobs[2].head_sha=worker.imageSha;
 jobs[3].steps[1].conclusion='skipped';
 await assert.rejects(check(),/DEPLOYMENT_EVIDENCE_REQUIRED/);
 let writes=0;
 await assert.rejects(resumeCapstonePair({scope:pair,env,request:async()=>{writes++;},
   verifyRelease:async()=>{throw Error('marker invalid');}}),/marker invalid/);
 assert.equal(writes,0);
});

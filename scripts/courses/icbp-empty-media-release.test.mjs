import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { icbpEmptyMediaMigration, icbpEmptyMediaSchemaQuery } from '../supabase/icbp-empty-media-schema.mjs';
import { attachCompletedLessonMedia } from '../../lib/ultimate-course-builder/worker/attach-lesson-media.mjs';

const migration = name => readFile(new URL('../../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const targets = [
  ['icbp-3-4','86f427af-3cb1-4668-b0c1-07b077a03201','67c569e2-8018-476f-9799-449149d17e78','66ef0de2-64b3-4f1d-8784-0956b7ef521b'],
  ['icbp-capstone','477a6207-8833-4c72-8bc0-d8a45caf3701','035899ef-098d-468a-8b7b-fb8c3c5f1cf5','4ab180c3-12d4-4357-af0e-9d21c9912259'],
];
const courseId = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';
const buildId = '88b2275e-ab36-4aad-b696-c5ebe491fd4e';
const owner = randomUUID(), moduleId = randomUUID(), worker = 'synthetic-worker', generation = 7;
const contractVersion = 'ultimate-lesson-2026-10-29.1';
const profile = {
  competencies: targets.map(([id]) => ({id})),
  canonicalLessonIds: Object.fromEntries(targets.map(([slug,,,id]) => [slug,id])),
  ownerPaused: false, publishCompletedLessons: true, mediaAcquisitionOwnerId: owner,
  lessonPresentation: 'approved-premium-v1', publicationPolicy: 'automatic-quality-verified',
};

async function initialize(db) {
  // Reuse the canonical publication fixture's table definitions and its isolated
  // auth/scope stubs. Install the real attachment and historical release bodies.
  const fixture = await readFile(new URL('../../tests/database/ultimate-authored-experience-preservation.node.test.mjs', import.meta.url), 'utf8');
  await db.exec(fixture.split('await db.exec(`')[1].split('`);')[0]);
  await db.exec(`
    alter table courses add created_by uuid;
    create table profiles(id uuid primary key,role text,is_active boolean,suspended boolean);
    alter table ultimate_build_jobs add monitor jsonb default '{}',add job_type text;
    alter table course_lessons add media_asset_id uuid,add media_verified_at timestamptz;
    create table ultimate_lesson_steps(lesson_build_id uuid,step text,state text,artifacts jsonb,primary key(lesson_build_id,step));
  `);
  const prior = await migration('20261027031413_atomic_ultimate_publication');
  await db.exec(prior.slice(0, prior.indexOf('CREATE OR REPLACE FUNCTION public.commit_ultimate_release')));
  for (const name of ['20261124165505_protect_manufacturing_simulation_keys',
    '20261124171036_version_manufacturing_simulation_progress',
    '20261124174506_preserve_authored_ultimate_experience',
    '20261124183158_restore_authored_ultimate_release_history']) await db.exec(await migration(name));
  await db.query("insert into profiles values ($1,'admin',true,false)",[owner]);
  await db.query("insert into courses(id,created_by,status,is_active,review_status) values($1,$2,'published',true,'draft')",[courseId,owner]);
  await db.query('insert into course_modules(id,course_id) values ($1,$2)',[moduleId,courseId]);
  await db.query('insert into ultimate_course_builds(id,course_id,profile) values ($1,$2,$3)',[buildId,courseId,profile]);
}

async function seed(db,[competencyId,jobId,sourceLessonBuildId,canonicalLessonId]) {
  const mediaSha256 = 'a'.repeat(64);
  const inspection = {mediaSha256,gateVersion:'media-quality-v9',approvedPresentationInspection:{pass:true}};
  const videoUrl = 'https://synthetic.invalid/'+competencyId+'.mp4';
  const render = {videoUrl,provider:'remotion',success:true,duration:240,sceneData:{scenes:[{}]},
    transcriptUrl:videoUrl+'.txt',captionsUrl:videoUrl+'.vtt'};
  const steps = {
    standards_lock:{},learning_objectives:{},prerequisites:{},teaching_sequence:{},
    instructor_script:{script:{script:'Synthetic '+competencyId}},storyboard:{},visual_assignment:{},
    scene_construction:{},natural_narration:{narration:{segments:[{text:competencyId}]}},synchronization:{},
    active_teaching:{},mistakes_and_corrections:{},assessment_alignment:{},lesson_film_render:{render},
    finished_media_qa:{mediaQA:{pass:true,inspection}},instructional_qa:{instructionalQA:{pass:true}},
    narration_qa:{narrationQA:{source:'delivered-mp4',pass:true,mediaSha256}},
    learner_runthrough:{learnerQA:{pass:true},learnerRuntimeEvidence:{evidence:{testRunId:randomUUID()}}},
    selective_repair:{repair:{unresolved:0}},
    credential_release:{release:{blocked:false,traceability:{pass:true},accessibility:{pass:true}}},
  };
  for (const s of Object.values(steps)) s.contractEvidence={version:contractVersion,passed:true};
  const payload = {autopilot:{role:'quality',version:'three-role-v1',poolId:'f8760de0-03bc-49d0-a12b-301398c0e2ff',competencyId}};
  const original = {competencyId,workbook:{chapter:13},experience:{simulation:{label:'Preserve me'}}};
  await db.query(`insert into course_lessons(id,course_id,module_id,slug,title,status,is_published,approved,video_status,
    media_origin,media_quality_status,media_quality_evidence,content_json,quiz_questions,passing_score)
    values($1,$2,$3,$4,'Original','published',true,true,'pending','none','unverified','{}',$5,'[{"id":"original"}]',85)`,
    [canonicalLessonId,courseId,moduleId,competencyId,original]);
  await db.query(`insert into ultimate_build_jobs(id,build_id,status,lease_owner,execution_generation,lease_expires_at,payload,job_type)
    values($1,$2,'running',$3,$4,now()+interval '30 minutes',$5,$6)`,[jobId,buildId,worker,generation,payload,'lesson_autopilot:'+competencyId+':quality']);
  await db.query("insert into ultimate_lesson_builds values($1,$2,$3,'built',$4)",[sourceLessonBuildId,buildId,competencyId,steps]);
  await db.query("insert into ultimate_lesson_steps select $1,key,'passed',value from jsonb_each($2::jsonb)",[sourceLessonBuildId,steps]);
  const identity = {competencyId,sourceLessonBuildId,canonicalLessonId};
  const pkg = {courseId,buildId,contractVersion,profile,releaseScope:'lesson',lessons:[{...identity,videoUrl,contractArtifacts:steps}]};
  const rows = [{...identity,row:{video_url:videoUrl,title:'Never replace original',quiz_questions:[]},
    media:{video_url:videoUrl,review_status:'approved',reviewed_by:owner,quality_evidence:{...inspection,ultimateBuildId:buildId,sourceLessonBuildId,contractVersion}}}];
  const fence = {jobId,workerId:worker,generation};
  const attach = (source=sourceLessonBuildId,artifacts=steps,job=jobId) => db.query(
    'select public.ultimate_attach_lesson_media($1,$2,$3,$4,$5) as receipt',[source,artifacts,job,worker,generation]);
  const publish = (actor=owner,prepared=rows,lease=fence) => db.query(
    'select public.commit_ultimate_publication_core($1,$2,$3,null,$4) as result',[pkg,prepared,actor,lease]);
  const lesson = async () => (await db.query('select * from course_lessons where id=$1',[canonicalLessonId])).rows[0];
  return {...identity,jobId,videoUrl,original,steps,rows,fence,attach,publish,lesson};
}

async function fixtureBridge(db,sql) {
  // The release SQL is immutable and tied to the existing reviewed content.
  // After verifying that exact installation, substitute only the eight content
  // hashes inside the in-memory helper. No source data, network or providers.
  const hashes = [];
  for (const [,,source,id] of targets) {
    const {rows:[row]} = await db.query(`
      select array[
       encode(sha256(convert_to((to_jsonb(c)-array['created_at','updated_at','version','published_at','last_generated_at','video_generated_at','media_verified_at'])::text,'UTF8')),'hex'),
       encode(sha256(convert_to((l.artifacts#>'{lesson_film_render,render}')::text,'UTF8')),'hex'),
       encode(sha256(convert_to((l.artifacts#>'{instructor_script,script}')::text,'UTF8')),'hex'),
       encode(sha256(convert_to((l.artifacts#>'{natural_narration,narration}')::text,'UTF8')),'hex')
      ] as hashes from course_lessons c, ultimate_lesson_builds l where c.id=$1 and l.id=$2`, [id,source]);
    hashes.push(...row.hashes);
  }
  const helper = sql.split('DO $migration$')[0].replace(/'[0-9a-f]{64}'/g, () => "'"+hashes.shift()+"'");
  assert.equal(hashes.length,0);
  await db.exec(helper);
}

test('fenced media-only publication for the two reviewed empty Intuit lessons',async t=>{
  const db = new PGlite();
  try {
    await initialize(db);
    const a = await seed(db,targets[0]), b = await seed(db,targets[1]);
    const sql = await migration(icbpEmptyMediaMigration.version+'_'+icbpEmptyMediaMigration.name);
    const ready = async () => (await db.query(icbpEmptyMediaSchemaQuery)).rows[0].icbp_empty_media_ready;
    await t.test('reproduces both original failures under the previously installed SQL',async()=>{
      await assert.rejects(a.attach(),/ULTIMATE_ATTACHMENT_PUBLISHED_MEDIA_MISSING/);
      await assert.rejects(b.publish(),/ULTIMATE_PRESERVED_PUBLICATION_CHANGED/);
      assert.equal(await ready(),false);
    });
    await t.test('exact migration reinstalls idempotently and fails closed on caller or grant drift',async()=>{
      assert.equal(createHash('sha256').update(sql).digest('hex'),icbpEmptyMediaMigration.sha256);
      await db.exec(sql);
      await db.exec(sql);
      assert.equal(await ready(),true);
      await db.exec('begin;grant execute on function rpc_private.icbp_empty_media_bridge(uuid,text,bigint,uuid,uuid,jsonb,uuid,jsonb) to authenticated');
      assert.equal(await ready(),false);
      await db.exec('rollback');
      await db.exec(`begin;create or replace function public.ultimate_attach_lesson_media(p_lesson uuid,p_artifacts jsonb,p_job uuid default null,p_worker text default null,p_generation bigint default null)
        returns jsonb language plpgsql security definer set search_path='' as $$ begin return null; end $$`);
      await assert.rejects(db.exec(sql),/ICBP_MEDIA_INSTALLED_FUNCTION_CHANGED/);
      await db.exec('rollback');
      assert.equal(await ready(),true);
    });
    await t.test('real source pins reject synthetic film even with every synthetic QA field populated',async()=>{
      await assert.rejects(a.attach(),/ICBP_MEDIA_SOURCE_CHANGED/);
    });
    await fixtureBridge(db,sql);
    await t.test('an inactive or suspended owner cannot attach a film',async()=>{
      await db.query('update profiles set is_active=false where id=$1',[owner]);
      await assert.rejects(a.attach(),/ICBP_MEDIA_OWNER_REQUIRED/);
      await db.query('update profiles set is_active=true,suspended=true where id=$1',[owner]);
      await assert.rejects(a.attach(),/ICBP_MEDIA_OWNER_REQUIRED/);
      await db.query('update profiles set suspended=false where id=$1',[owner]);
    });
    await t.test('rejects missing receipt, cross-lesson, stale lease and failures in a saved step', async()=>{
      await assert.rejects(a.publish(),/ICBP_MEDIA_APPROVED_RECEIPT_REQUIRED/);
      await assert.rejects(a.attach(a.sourceLessonBuildId,a.steps,b.jobId),/ICBP_MEDIA_IDENTITY_CHANGED/);
      await assert.rejects(a.publish(owner,a.rows,{...a.fence,generation:6}),/ULTIMATE_JOB_LEASE_LOST/);
      await db.query("update ultimate_lesson_steps set state='failed' where lesson_build_id=$1 and step='learner_runthrough'",[a.sourceLessonBuildId]);
      await assert.rejects(a.attach(),/ICBP_MEDIA_ACCEPTED_CHECKPOINTS_REQUIRED/);
      await db.query("update ultimate_lesson_steps set state='passed' where lesson_build_id=$1 and step='learner_runthrough'",[a.sourceLessonBuildId]);
    });
    for (const target of [a,b]) {
      const {competencyId,sourceLessonBuildId,canonicalLessonId,original,steps,jobId,attach,lesson,publish,rows,videoUrl} = target;
      await t.test(competencyId+': actual worker handoff stages without changing the learner experience',async()=>{
        const before = await lesson();
        const [receipt] = await attachCompletedLessonMedia({
          db:{rpc:async(name,p)=>{
            assert.equal(name,'ultimate_attach_lesson_media');
            return {data:(await attach(p.p_lesson,p.p_artifacts,p.p_job)).rows[0].receipt};
          }},job:{id:jobId},workerId:worker,generation,profile,
          result:{completed:true,lessons:[{competencyId,lessonBuildId:sourceLessonBuildId,result:{artifacts:steps}}]},
          validate(){},assertActive(){},
        });
        assert.equal(receipt.publicationPending,true);
        assert.equal(receipt.videoUrl,'/api/courses/'+courseId+'/lessons/'+canonicalLessonId+'/playback');
        assert.deepEqual(await lesson(),before);
        await assert.rejects(publish(randomUUID()),/ICBP_MEDIA_OWNER_REQUIRED/);
        const forged = structuredClone(rows);
        forged[0].media.quality_evidence.mediaSha256 = 'b'.repeat(64);
        await assert.rejects(publish(owner,forged),/ICBP_MEDIA_APPROVED_RECEIPT_REQUIRED/);
        await db.query("update course_lessons set passing_score=90 where id=$1",[canonicalLessonId]);
        await assert.rejects(publish(),/ICBP_EMPTY_MEDIA_TARGET_CHANGED/);
        await db.query("update course_lessons set passing_score=85 where id=$1",[canonicalLessonId]);
      });
      await t.test(competencyId+': projection drift rolls back all writes; valid publication preserves instruction and is idempotent',async()=>{
        await db.exec(`create or replace function corrupt_projection() returns trigger language plpgsql as $$ begin new.passing_score:=10; return new;end $$;
          create trigger corrupt_projection before update on course_lessons for each row execute function corrupt_projection()`);
        await assert.rejects(publish(),/ICBP_MEDIA_READBACK_FAILED/);
        await db.exec('drop trigger corrupt_projection on course_lessons');
        assert.equal((await lesson()).video_url,null);
        assert.equal((await db.query('select id from video_jobs where lesson_id=$1',[canonicalLessonId])).rows.length,0);
        assert.deepEqual((await publish()).rows[0].result.lessonIds,[canonicalLessonId]);
        const c = await lesson();
        assert.equal(c.video_url,videoUrl);
        assert.equal(c.content_json.film.videoUrl,videoUrl);
        assert.equal(c.content_json.film.captionsUrl,videoUrl+'.vtt');
        assert.deepEqual(c.content_json.experience,original.experience);
        assert.deepEqual(c.content_json.workbook,original.workbook);
        assert.equal(c.passing_score,85);
        assert.deepEqual(c.quiz_questions,[{id:'original'}]);
        assert.equal(c.title,'Original');
        assert.equal((await attach()).rows[0].receipt.preservedPublished,true);
        assert.equal((await publish()).rows[0].result.preservedExisting,true);
        assert.equal((await db.query('select id from video_jobs where lesson_id=$1',[canonicalLessonId])).rows.length,1);
      });
    }
    assert.equal((await db.query('select * from ultimate_release_versions')).rows.length,0);
  } finally {await db.close();}
});

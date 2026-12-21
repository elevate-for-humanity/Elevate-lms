import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const migration = new URL('../../supabase/migrations/20261214122000_workbook_editor_release.sql', import.meta.url);

test('editor reservations and workbook links can only release the reviewed lesson', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema private;
      create role anon;
      create role authenticated;
      create table course_lessons (
        id text primary key, course_id text default 'course', status text default 'draft'
          constraint course_lessons_status_check check(status in ('draft','published','archived')),
        content_json jsonb, is_published boolean default false, approved boolean default false,
        media_quality_status text, video_status text, video_url text, video_job_id text,
        media_quality_evidence jsonb
      );
      create table digital_workbooks(id text primary key, is_active boolean);
      create table digital_workbook_sections(workbook_id text, lesson_id text);
      create table ultimate_course_builds(id text, course_id text, profile jsonb, status text);
      create table ultimate_lesson_builds(id text, build_id text, competency_id text, artifacts jsonb, status text);
      create table ultimate_learner_test_evidence(lesson_build_id text, media_sha256 text, evidence jsonb, signature text);
      create table video_jobs(id text, course_id text, lesson_id text, status text,
        review_status text, video_url text, quality_evidence jsonb);
      create function public.attach_credential_lesson_primary_media_job() returns trigger language plpgsql as $$
      begin
        if new.content_json->>'ultimateDraft'='true' then
          if new.status <> 'draft' or new.is_published or new.approved
            or new.content_json->>'checked' is distinct from 'yes' then
            raise exception 'source required';
          end if;
        end if;
        return new;
      end $$;
      create trigger validate_source after insert on course_lessons for each row
        execute function public.attach_credential_lesson_primary_media_job();
      insert into digital_workbooks values ('active',true),('other',false);
      insert into course_lessons(id) values ('one'),('two'),('three');
      insert into course_lessons(id,status,is_published) values ('live','published',true);
      insert into digital_workbook_sections values ('active','one'),('active','one'),('active','live'),('other','two');
    `);
    const sql = await readFile(migration, 'utf8');
    await db.transaction(tx => tx.exec(sql));
    await db.transaction(tx => tx.exec(sql));
    const status = async () => (await db.query('select id, status from course_lessons order by id')).rows
      .map(row => [row.id,row.status]);
    assert.deepEqual(await status(), [['live','published'],['one','in_production'],['three','draft'],['two','draft']]);
    await db.exec(`
      update digital_workbooks set is_active=true where id='other';
      insert into digital_workbook_sections values ('active','three');
      insert into course_lessons(id,content_json) values ('reserved','{"ultimateDraft":true,"checked":"yes"}');
      update course_lessons set status='draft' where id='one';
    `);
    assert.deepEqual(await status(), [['live','published'],['one','in_production'],['reserved','in_production'],
      ['three','in_production'],['two','in_production']]);
    await assert.rejects(db.exec(`insert into course_lessons(id,content_json) values ('bad','{"ultimateDraft":true}')`), /source required/);
    await assert.rejects(db.exec("update course_lessons set is_published=true where id='one'"), /EVIDENCE_REQUIRED/);
    const publish = `update course_lessons set status='published', is_published=true, approved=true,
      content_json='{"buildId":"b","sourceLessonBuildId":"l"}', media_quality_status='approved',
      video_status='complete',video_url='film',video_job_id='job',media_quality_evidence='{"mediaSha256":"current"}'
      where id='one'`;
    await db.exec(`
      insert into ultimate_course_builds values ('b','course','{"ownerPaused":false,"canonicalLessonIds":{"a":"one"}}','running');
      insert into ultimate_lesson_builds values ('l','b','a','{
        "finished_media_qa":{"mediaQA":{"pass":true,"inspection":{"mediaSha256":"current"}}},
        "instructional_qa":{"instructionalQA":{"pass":true}},
        "narration_qa":{"narrationQA":{"pass":true}},
        "selective_repair":{"repair":{"unresolved":0}},
        "learner_runthrough":{"learnerQA":{"pass":true},"learnerRuntimeEvidence":{"evidence":{"testRunId":"t"}}}
      }','built');
      insert into video_jobs values ('job','course','one','complete','approved','film',
        '{"sourceLessonBuildId":"l","mediaSha256":"current"}');
      insert into ultimate_learner_test_evidence values ('l','old','{"testRunId":"t"}','signed');
    `);
    await assert.rejects(db.exec(publish), /EVIDENCE_REQUIRED/);
    await db.exec("update ultimate_learner_test_evidence set media_sha256='current'");
    await db.exec("update ultimate_course_builds set profile=profile || '{\"ownerPaused\":true}'");
    await assert.rejects(db.exec(publish), /EVIDENCE_REQUIRED/);
    await db.exec("update ultimate_course_builds set profile=profile || '{\"ownerPaused\":false}'");
    await db.exec(publish);
    assert.deepEqual((await status()).filter(([,state])=>state==='published'), [['live','published'],['one','published']]);
  } finally {
    await db.close();
  }
});

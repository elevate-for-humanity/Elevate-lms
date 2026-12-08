import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261208121534_video_watch_evidence_rollup_safe.sql', import.meta.url), 'utf8');
const user = '00000000-0000-4000-8000-000000000001';
const tenant = '00000000-0000-4000-8000-000000000002';
const course = '00000000-0000-4000-8000-000000000003';
const lesson = '00000000-0000-4000-8000-000000000004';
const enrollment = '00000000-0000-4000-8000-000000000005';
const program = '00000000-0000-4000-8000-000000000006';
const other = '00000000-0000-4000-8000-000000000007';

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA rpc_private;
    CREATE TABLE profiles(id uuid PRIMARY KEY, tenant_id uuid);
    CREATE TABLE courses(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE course_lessons(id uuid PRIMARY KEY, course_id uuid);
    CREATE TABLE program_courses(program_id uuid, course_id uuid);
    CREATE TABLE program_enrollments(id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      program_id uuid, tenant_id uuid, course_id uuid, status text);
    CREATE TABLE lesson_progress(user_id uuid, lesson_id uuid, course_id uuid, enrollment_id uuid,
      tenant_id uuid, program_id uuid, completed boolean, completed_at timestamptz,
      progress_percent int, progress_seconds numeric, last_watched timestamptz,
      UNIQUE(user_id,lesson_id));
    CREATE TABLE learner_video_progress(user_id uuid, lesson_id uuid, course_id uuid,
      progress_percent int, last_position_seconds numeric, completed boolean,
      completed_at timestamptz, updated_at timestamptz);
    INSERT INTO profiles VALUES ('${user}','${tenant}');
    INSERT INTO courses VALUES ('${course}','${program}');
    INSERT INTO course_lessons VALUES ('${lesson}','${course}');
    INSERT INTO program_enrollments VALUES ('${enrollment}','${user}','${user}',
      '${program}','${tenant}','${course}','active');
  `);
  return db;
}
async function watch(db, percent=100) {
  await db.query(`INSERT INTO learner_video_progress VALUES($1,$2,$3,$4,600,true,now(),now())`, [user,lesson,course,percent]);
}
const rows = async db => (await db.query('SELECT * FROM lesson_progress')).rows;

for (const backfill of [false,true]) {
  test(`${backfill ? 'historical backfill' : 'live save'} records watch evidence without bypassing completion`, async () => {
    const db=await fixture();
    try {
      if(backfill) await watch(db);
      await db.exec(migration);
      if(!backfill) await watch(db);
      const [row]=await rows(db);
      assert.equal(row.enrollment_id,enrollment); assert.equal(row.tenant_id,tenant);
      assert.equal(row.program_id,program); assert.equal(row.progress_percent,99);
      assert.equal(row.completed,false); assert.equal(row.completed_at,null);
      assert.equal(Number(row.progress_seconds),600);
      await db.exec(migration);
      assert.equal((await rows(db)).length,1);
      await db.exec('UPDATE learner_video_progress SET progress_percent=20,last_position_seconds=10');
      assert.equal((await rows(db))[0].progress_percent,99);
    } finally { await db.close(); }
  });
}
for (const [name,change] of [
  ['wrong lesson course',`UPDATE course_lessons SET course_id='${other}'`],
  ['wrong tenant',`UPDATE profiles SET tenant_id='${other}'`],
  ['conflicting student identity',`UPDATE program_enrollments SET student_id='${other}'`],
  ['inactive enrollment',`UPDATE program_enrollments SET status='cancelled'`],
  ['ambiguous enrollment',`INSERT INTO program_enrollments SELECT '${other}',user_id,student_id,program_id,tenant_id,course_id,status FROM program_enrollments`],
]) {
  test(`${name} cannot create canonical progress`,async()=>{
    const db=await fixture();
    try { await db.exec(migration); await db.exec(change); await watch(db); assert.deepEqual(await rows(db),[]); }
    finally { await db.close(); }
  });
}
for (const completed of [false,true]) {
  test(`existing ${completed ? 'completed' : 'conflicting enrollment'} evidence is untouched`,async()=>{
    const db=await fixture();
    try {
      await db.exec(migration);
      await db.query(`INSERT INTO lesson_progress VALUES($1,$2,$3,$4,$5,$6,$7,$8,100,700,now())`,
        [user,lesson,course,completed?enrollment:other,tenant,program,completed,completed?'2026-12-01T12:00:00Z':null]);
      const before=await rows(db); await watch(db); assert.deepEqual(await rows(db),before);
    } finally { await db.close(); }
  });
}
test('trigger function is private and cannot be called by clients',async()=>{
  const db=await fixture();
  try {
    await db.exec(migration);
    const result=await db.query(`SELECT has_function_privilege('anon','rpc_private.rollup_video_watch_evidence()','execute') a,
      has_function_privilege('authenticated','rpc_private.rollup_video_watch_evidence()','execute') b`);
    assert.deepEqual(result.rows,[{a:false,b:false}]);
  } finally { await db.close(); }
});

test('retired source marker cannot replay the defective completion migration', async () => {
  const marker = await readFile(new URL('../../supabase/migrations/20261207170000_video_progress_rollup.sql', import.meta.url), 'utf8');
  assert.equal(marker.split('\n').filter(line => line.trim() && !line.trim().startsWith('--')).length, 0);
  assert.match(marker, /20261208121534_video_watch_evidence_rollup_safe.sql/);
});

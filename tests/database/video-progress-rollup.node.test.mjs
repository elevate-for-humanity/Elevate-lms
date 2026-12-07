import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const GATE_MIGRATION = '20260501000002_fix_lesson_progress_trigger.sql';
const ENROLLMENT_PROGRESS_MIGRATION = '20260822141500_fix_program_progress_aggregation.sql';
const ROLLUP_MIGRATION = '20261207170000_video_progress_rollup.sql';

const migrationUrl = (name) => new URL(`../../supabase/migrations/${name}`, import.meta.url);

// Crystal Simms' verified production identifiers (2026-12-07).
const CRYSTAL = '76ef59f0-41be-4cdb-ad38-4985e1cf75f9';
const ENROLLMENT = 'f882a443-ef47-4a7f-97dd-6ca56521cf65';
const COURSE = '5a72b6d1-6a05-4294-832b-0a836ac4a74d'; // ICBP exam prep, 18 lessons
const LESSON_1 = '596f61b6-7170-45f9-9ba0-26f30bf8de2d';
const LESSON_2 = 'daa6ed74-9d4a-40d7-bfec-e8ebd48b3f0c';
const PROGRAM = 'bd503ebf-d8e1-4c79-9efe-a72c001589b4';
const MODULE_1 = '10000000-0000-4000-8000-000000000101';

const SCHEMA = `
  create table public.courses (id uuid primary key, program_id uuid);
  create table public.course_modules (id uuid primary key, course_id uuid, order_index integer);
  create table public.course_lessons (
    id uuid primary key, course_id uuid, module_id uuid,
    lesson_type text, is_required boolean default true, is_published boolean default true
  );
  create table public.curriculum_lessons (id uuid primary key, program_id uuid, module_id uuid, step_type text);
  create table public.modules (id uuid primary key, order_index integer);
  create table public.checkpoint_scores (user_id uuid, lesson_id uuid, passed boolean);
  create table public.program_courses (program_id uuid, course_id uuid, is_required boolean);
  create table public.program_enrollments (
    id uuid primary key, user_id uuid, student_id uuid, program_id uuid, course_id uuid,
    progress_percent numeric(5,2), created_at timestamptz default now(), updated_at timestamptz default now()
  );
  create table public.course_enrollments (
    id uuid primary key default gen_random_uuid(), student_id uuid, course_id uuid,
    created_at timestamptz default now()
  );
  create table public.lesson_progress (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null, lesson_id uuid not null, course_id uuid, enrollment_id uuid,
    completed boolean default false, completed_at timestamptz,
    progress_percent integer default 0, progress_seconds numeric,
    time_spent_seconds numeric, last_watched timestamptz,
    created_at timestamptz default now(), updated_at timestamptz default now(),
    unique (user_id, lesson_id)
  );
  create table public.learner_video_progress (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null, course_id uuid not null, lesson_id uuid not null,
    progress_percent integer not null default 0,
    last_position_seconds numeric(12,3) not null default 0,
    completed boolean not null default false, completed_at timestamptz,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
    unique (user_id, lesson_id)
  );
`;

async function seedCrystalCourse(db) {
  await db.query('insert into public.courses values ($1, $2)', [COURSE, PROGRAM]);
  await db.query('insert into public.course_modules values ($1, $2, 1)', [MODULE_1, COURSE]);
  await db.query('insert into public.program_courses values ($1, $2, true)', [PROGRAM, COURSE]);
  await db.query(
    'insert into public.program_enrollments (id, user_id, program_id, course_id) values ($1, $2, $3, $4)',
    [ENROLLMENT, CRYSTAL, PROGRAM, COURSE],
  );
  // 18 published, required lessons in module 1 (checkpoint-gate exempt).
  const lessonIds = [LESSON_1, LESSON_2];
  for (let i = 3; i <= 18; i += 1) {
    lessonIds.push(`50000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  }
  for (const id of lessonIds) {
    await db.query('insert into public.course_lessons values ($1, $2, $3, $4, true, true)', [
      id, COURSE, MODULE_1, 'video',
    ]);
  }
  return lessonIds;
}

async function insertCrystalVideoRows(db) {
  // Exactly what the player wrote for Crystal on 2026-11-23.
  await db.query(
    `insert into public.learner_video_progress
       (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, created_at, updated_at)
     values ($1, $2, $3, 100, 340.715, true, '2026-11-23T23:08:44.936Z', '2026-11-23T23:02:35.155Z', '2026-11-23T23:08:44.936Z')`,
    [CRYSTAL, COURSE, LESSON_1],
  );
  await db.query(
    `insert into public.learner_video_progress
       (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, created_at, updated_at)
     values ($1, $2, $3, 100, 377.631, true, '2026-11-23T23:18:39.597Z', '2026-11-23T23:11:07.699Z', '2026-11-23T23:18:39.597Z')`,
    [CRYSTAL, COURSE, LESSON_2],
  );
}

test('video completions roll up to lesson_progress and enrollment progress (Crystal scenario)', async () => {
  const db = new PGlite();
  try {
    await db.exec(SCHEMA);
    // Production triggers that interact with lesson_progress writes.
    await db.exec(await readFile(migrationUrl(GATE_MIGRATION), 'utf8'));
    await db.exec(await readFile(migrationUrl(ENROLLMENT_PROGRESS_MIGRATION), 'utf8'));
    const lessonIds = await seedCrystalCourse(db);
    await insertCrystalVideoRows(db);

    // ── BEFORE the fix: the defect, reproduced. ──────────────────────────
    let result = await db.query(
      'select count(*)::int as n from public.lesson_progress where user_id = $1',
      [CRYSTAL],
    );
    assert.equal(result.rows[0].n, 0, 'defect: video completions leave lesson_progress empty');
    result = await db.query(
      'select progress_percent from public.program_enrollments where id = $1',
      [ENROLLMENT],
    );
    assert.equal(result.rows[0].progress_percent, null, 'defect: enrollment progress stays NULL');

    // ── Apply the fix (trigger + backfill in one migration). ─────────────
    const rollup = await readFile(migrationUrl(ROLLUP_MIGRATION), 'utf8');
    await db.exec(rollup);

    result = await db.query(
      `select lesson_id, completed, completed_at, progress_percent, enrollment_id
         from public.lesson_progress where user_id = $1 order by lesson_id`,
      [CRYSTAL],
    );
    assert.equal(result.rows.length, 2, 'backfill folds both video completions into lesson_progress');
    const byLesson = new Map(result.rows.map((row) => [row.lesson_id, row]));
    for (const [lessonId, completedAt] of [
      [LESSON_1, '2026-11-23T23:08:44.936Z'],
      [LESSON_2, '2026-11-23T23:18:39.597Z'],
    ]) {
      const row = byLesson.get(lessonId);
      assert.ok(row, `lesson_progress row exists for ${lessonId}`);
      assert.equal(row.completed, true);
      assert.equal(new Date(row.completed_at).toISOString(), completedAt, 'video completed_at is preserved');
      assert.equal(row.progress_percent, 100);
      assert.equal(row.enrollment_id, ENROLLMENT, 'enrollment identity resolved like the completion engine');
    }
    result = await db.query(
      'select progress_percent from public.program_enrollments where id = $1',
      [ENROLLMENT],
    );
    assert.equal(Number(result.rows[0].progress_percent), 11.11, 'enrollment progress recomputes to 2 / 18');

    // ── Live write-through: a new video completion lands immediately. ────
    const lesson3 = lessonIds[2];
    await db.query(
      `insert into public.learner_video_progress
         (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
       values ($1, $2, $3, 100, 512.5, true, '2026-12-07T18:00:00Z', '2026-12-07T18:00:00Z')`,
      [CRYSTAL, COURSE, lesson3],
    );
    result = await db.query(
      'select completed from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [CRYSTAL, lesson3],
    );
    assert.equal(result.rows[0].completed, true, 'trigger rolls new video completions through');
    result = await db.query(
      'select progress_percent from public.program_enrollments where id = $1',
      [ENROLLMENT],
    );
    assert.equal(Number(result.rows[0].progress_percent), 16.67, 'enrollment progress recomputes to 3 / 18');

    // ── Partial watch rolls up as in-progress, never as completion. ─────
    const lesson4 = lessonIds[3];
    await db.query(
      `insert into public.learner_video_progress
         (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
       values ($1, $2, $3, 40, 145.25, false, null, '2026-12-07T18:05:00Z')`,
      [CRYSTAL, COURSE, lesson4],
    );
    result = await db.query(
      'select completed, completed_at, progress_percent from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [CRYSTAL, lesson4],
    );
    assert.deepEqual(
      [result.rows[0].completed, result.rows[0].completed_at, result.rows[0].progress_percent],
      [false, null, 40],
    );

    // ── Idempotency: re-running the whole migration changes nothing. ────
    await db.exec(rollup);
    result = await db.query(
      'select count(*)::int as n from public.lesson_progress where user_id = $1',
      [CRYSTAL],
    );
    assert.equal(result.rows[0].n, 4, 're-running the backfill creates no duplicates');
    result = await db.query(
      'select completed_at from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [CRYSTAL, LESSON_1],
    );
    assert.equal(
      new Date(result.rows[0].completed_at).toISOString(),
      '2026-11-23T23:08:44.936Z',
      'original completion timestamps survive re-runs',
    );

    // ── Never downgrade: a manual completion beats a later partial video row.
    const lesson5 = lessonIds[4];
    await db.query(
      `insert into public.lesson_progress (user_id, lesson_id, course_id, enrollment_id, completed, completed_at, updated_at)
       values ($1, $2, $3, $4, true, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z')`,
      [CRYSTAL, lesson5, COURSE, ENROLLMENT],
    );
    await db.query(
      `insert into public.learner_video_progress
         (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
       values ($1, $2, $3, 30, 60, false, null, '2026-12-07T18:10:00Z')`,
      [CRYSTAL, COURSE, lesson5],
    );
    result = await db.query(
      'select completed, completed_at from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [CRYSTAL, lesson5],
    );
    assert.equal(result.rows[0].completed, true, 'existing completion is never downgraded');
    assert.equal(new Date(result.rows[0].completed_at).toISOString(), '2026-12-01T10:00:00.000Z');
  } finally {
    await db.close();
  }
});

test('checkpoint gate still governs: gated video completion records evidence, completes after the gate passes', async () => {
  const db = new PGlite();
  try {
    await db.exec(SCHEMA);
    await db.exec(await readFile(migrationUrl(GATE_MIGRATION), 'utf8'));
    await db.exec(await readFile(migrationUrl(ENROLLMENT_PROGRESS_MIGRATION), 'utf8'));
    await db.exec(await readFile(migrationUrl(ROLLUP_MIGRATION), 'utf8'));

    const user = '20000000-0000-4000-8000-000000000001';
    const course = '20000000-0000-4000-8000-000000000002';
    const module1 = '20000000-0000-4000-8000-000000000003';
    const module2 = '20000000-0000-4000-8000-000000000004';
    const checkpointLesson = '20000000-0000-4000-8000-000000000005';
    const videoLesson = '20000000-0000-4000-8000-000000000006';
    await db.query('insert into public.courses values ($1, null)', [course]);
    await db.query('insert into public.course_modules values ($1, $2, 1)', [module1, course]);
    await db.query('insert into public.course_modules values ($1, $2, 2)', [module2, course]);
    await db.query('insert into public.course_lessons values ($1, $2, $3, $4, true, true)', [
      checkpointLesson, course, module1, 'checkpoint',
    ]);
    await db.query('insert into public.course_lessons values ($1, $2, $3, $4, true, true)', [
      videoLesson, course, module2, 'video',
    ]);

    // The video save itself must succeed even though the completion is gated.
    await db.query(
      `insert into public.learner_video_progress
         (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
       values ($1, $2, $3, 100, 600, true, '2026-12-07T18:00:00Z', '2026-12-07T18:00:00Z')`,
      [user, course, videoLesson],
    );
    let result = await db.query(
      'select completed, progress_percent from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [user, videoLesson],
    );
    assert.equal(result.rows.length, 1, 'watch evidence is recorded even when gated');
    assert.equal(result.rows[0].completed, false, 'gate is respected: not complete without the prior checkpoint');
    assert.equal(result.rows[0].progress_percent, 100);

    // Pass the prior module checkpoint, then any later video save completes it.
    await db.query('insert into public.checkpoint_scores values ($1, $2, true)', [user, checkpointLesson]);
    await db.query(
      `update public.learner_video_progress
          set progress_percent = 100, updated_at = '2026-12-07T18:20:00Z'
        where user_id = $1 and lesson_id = $2`,
      [user, videoLesson],
    );
    result = await db.query(
      'select completed, completed_at from public.lesson_progress where user_id = $1 and lesson_id = $2',
      [user, videoLesson],
    );
    assert.equal(result.rows[0].completed, true, 'rollup completes once the gate is satisfied');
    assert.equal(new Date(result.rows[0].completed_at).toISOString(), '2026-12-07T18:00:00.000Z');
  } finally {
    await db.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Regression coverage for repair 77bf21b0-d3d4-4b00-90df-4befb1940e7a.
// private.can_access_course_lesson gates every learner_video_progress
// policy, but the production body consulted only the legacy tables
// (course_access / course_enrollments) and never program_enrollments —
// so a learner whose only enrollment is canonical was denied her FIRST
// progress save on a new lesson (RLS WITH CHECK -> PostgREST 42501 ->
// "Playback progress could not be saved."). The fixture below installs
// the pre-fix production function and the production policies, proves
// the denial, then applies migration 20261229170000 and proves the
// additive program_enrollments branch admits exactly the learners the
// canonical resolver (lib/enrollment/resolve-course-enrollment.ts)
// admits — and nobody else.
const migration = await readFile(
  new URL(
    '../../supabase/migrations/20261229170000_can_access_course_lesson_program_enrollments.sql',
    import.meta.url,
  ),
  'utf8',
);

const programOnly = '00000000-0000-4000-8000-000000000001';
const noEnrollment = '00000000-0000-4000-8000-000000000002';
const cancelled = '00000000-0000-4000-8000-000000000003';
const revoked = '00000000-0000-4000-8000-000000000004';
const programIndirect = '00000000-0000-4000-8000-000000000005';
const studentIdMatch = '00000000-0000-4000-8000-000000000006';
const legacyAccess = '00000000-0000-4000-8000-000000000007';
const legacyEnrollment = '00000000-0000-4000-8000-000000000008';
const wrongCourse = '00000000-0000-4000-8000-000000000009';
const stranger = '00000000-0000-4000-8000-000000000099';
const course = '00000000-0000-4000-8000-000000000010';
const program = '00000000-0000-4000-8000-000000000011';
const otherCourse = '00000000-0000-4000-8000-000000000012';
const otherProgram = '00000000-0000-4000-8000-000000000013';
const lesson = '00000000-0000-4000-8000-000000000020';
const otherLesson = '00000000-0000-4000-8000-000000000021';

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;

    CREATE TABLE public.courses(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE public.course_lessons(id uuid PRIMARY KEY, course_id uuid);
    CREATE TABLE public.program_courses(program_id uuid, course_id uuid);
    CREATE TABLE public.course_access(user_id uuid, course_id uuid, expires_at timestamptz);
    CREATE TABLE public.course_enrollments(student_id uuid, course_id uuid, status text);
    CREATE TABLE public.program_enrollments(
      id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      course_id uuid, program_id uuid, status text, revoked_at timestamptz
    );
    CREATE TABLE public.learner_video_progress(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL, course_id uuid NOT NULL, lesson_id uuid NOT NULL,
      progress_percent int NOT NULL DEFAULT 0,
      last_position_seconds numeric(12, 3) NOT NULL DEFAULT 0,
      completed boolean NOT NULL DEFAULT false,
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(user_id, lesson_id)
    );

    -- The production function body BEFORE this repair (read back verbatim
    -- from production on Dec 29, 2026; matches migration
    -- 20260827000001 modulo aliases): legacy branches only.
    CREATE OR REPLACE FUNCTION private.can_access_course_lesson(
      p_course_id uuid, p_lesson_id uuid
    ) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$
      SELECT auth.uid() IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.course_lessons cl
          WHERE cl.id = p_lesson_id AND cl.course_id = p_course_id
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.course_access ca
            WHERE ca.user_id = auth.uid() AND ca.course_id = p_course_id
              AND (ca.expires_at IS NULL OR ca.expires_at > now())
          )
          OR EXISTS (
            SELECT 1 FROM public.course_enrollments ce
            WHERE ce.student_id = auth.uid() AND ce.course_id = p_course_id
              AND lower(COALESCE(ce.status, 'active')) NOT IN ('cancelled', 'canceled', 'refunded', 'withdrawn')
          )
        );
    $$;
    REVOKE ALL ON FUNCTION private.can_access_course_lesson(uuid, uuid) FROM PUBLIC;
    GRANT USAGE ON SCHEMA private TO authenticated;
    GRANT EXECUTE ON FUNCTION private.can_access_course_lesson(uuid, uuid) TO authenticated;

    -- The production policies on learner_video_progress.
    ALTER TABLE public.learner_video_progress ENABLE ROW LEVEL SECURITY;
    CREATE POLICY learner_video_progress_select_own ON public.learner_video_progress
      FOR SELECT TO authenticated
      USING (user_id = auth.uid() AND private.can_access_course_lesson(course_id, lesson_id));
    CREATE POLICY learner_video_progress_insert_own ON public.learner_video_progress
      FOR INSERT TO authenticated
      WITH CHECK (user_id = auth.uid() AND private.can_access_course_lesson(course_id, lesson_id));
    CREATE POLICY learner_video_progress_update_own ON public.learner_video_progress
      FOR UPDATE TO authenticated
      USING (user_id = auth.uid() AND private.can_access_course_lesson(course_id, lesson_id))
      WITH CHECK (user_id = auth.uid() AND private.can_access_course_lesson(course_id, lesson_id));
    GRANT SELECT, INSERT, UPDATE ON public.learner_video_progress TO authenticated;

    INSERT INTO public.courses VALUES ('${course}', '${program}'), ('${otherCourse}', '${otherProgram}');
    INSERT INTO public.course_lessons VALUES ('${lesson}', '${course}'), ('${otherLesson}', '${otherCourse}');
    INSERT INTO public.program_enrollments VALUES
      (gen_random_uuid(), '${programOnly}', '${programOnly}', '${course}', '${program}', 'active', NULL),
      (gen_random_uuid(), '${cancelled}', '${cancelled}', '${course}', '${program}', 'cancelled', NULL),
      (gen_random_uuid(), '${revoked}', '${revoked}', '${course}', '${program}', 'active', now()),
      (gen_random_uuid(), '${programIndirect}', '${programIndirect}', NULL, '${program}', 'active', NULL),
      (gen_random_uuid(), '${stranger}', '${studentIdMatch}', '${course}', '${program}', 'active', NULL),
      (gen_random_uuid(), '${wrongCourse}', '${wrongCourse}', '${otherCourse}', '${otherProgram}', 'active', NULL);
    INSERT INTO public.course_access VALUES ('${legacyAccess}', '${course}', now() + interval '1 day');
    INSERT INTO public.course_enrollments VALUES ('${legacyEnrollment}', '${course}', 'active');
  `);
  return db;
}

async function asUser(db, user, run) {
  await db.exec('BEGIN');
  try {
    await db.exec('SET LOCAL ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return await run();
  } finally {
    await db.exec('ROLLBACK');
  }
}

async function gate(db, user, courseId = course, lessonId = lesson) {
  return asUser(db, user, async () => {
    const { rows } = await db.query(
      'SELECT private.can_access_course_lesson($1::uuid, $2::uuid) AS allowed',
      [courseId, lessonId],
    );
    return rows[0].allowed;
  });
}

async function firstSave(db, user) {
  return asUser(db, user, async () => {
    await db.query(
      `INSERT INTO public.learner_video_progress
         (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
       VALUES ($1, $2, $3, 10, 60, false, NULL, now())`,
      [user, course, lesson],
    );
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM public.learner_video_progress WHERE user_id = $1 AND lesson_id = $2',
      [user, lesson],
    );
    return rows[0].n;
  });
}

test('before the fix, a program_enrollments-only learner is denied the first save (the reported defect)', async () => {
  const db = await fixture();
  try {
    assert.equal(await gate(db, programOnly), false);
    await assert.rejects(firstSave(db, programOnly), (error) => error.code === '42501');
  } finally {
    await db.close();
  }
});

test('(a) after the fix, a learner whose only enrollment is a program_enrollments row passes the gate and the first insert lands', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, programOnly), true);
    assert.equal(await firstSave(db, programOnly), 1);
  } finally {
    await db.close();
  }
});

test('(a) a program-level enrollment passes through courses.program_id', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, programIndirect), true);
    assert.equal(await firstSave(db, programIndirect), 1);
  } finally {
    await db.close();
  }
});

test('(a) a program-level enrollment passes through a program_courses link when the course carries no program', async () => {
  const db = await fixture();
  try {
    await db.exec(`UPDATE public.courses SET program_id = NULL WHERE id = '${course}'`);
    await db.exec(`INSERT INTO public.program_courses VALUES ('${program}', '${course}')`);
    await db.exec(migration);
    assert.equal(await gate(db, programIndirect), true);
  } finally {
    await db.close();
  }
});

test('(a) an enrollment matched by student_id alone passes', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, studentIdMatch), true);
  } finally {
    await db.close();
  }
});

test('(b) a learner with no enrollment anywhere still fails the gate and the insert', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, noEnrollment), false);
    await assert.rejects(firstSave(db, noEnrollment), (error) => error.code === '42501');
  } finally {
    await db.close();
  }
});

test('(c) a cancelled program enrollment still fails', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, cancelled), false);
    await assert.rejects(firstSave(db, cancelled), (error) => error.code === '42501');
  } finally {
    await db.close();
  }
});

test('(c) a revoked program enrollment still fails', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, revoked), false);
    await assert.rejects(firstSave(db, revoked), (error) => error.code === '42501');
  } finally {
    await db.close();
  }
});

test('an enrollment for a different course does not open this lesson, and the lesson-pair check still binds', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, wrongCourse), false);
    assert.equal(await gate(db, programOnly, course, otherLesson), false);
  } finally {
    await db.close();
  }
});

test('the legacy branches are preserved: unexpired course_access and active course_enrollments still pass', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, legacyAccess), true);
    assert.equal(await gate(db, legacyEnrollment), true);
  } finally {
    await db.close();
  }
});

test('an authenticated session with no subject has no access', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    assert.equal(await gate(db, ''), false);
  } finally {
    await db.close();
  }
});

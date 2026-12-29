import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Regression coverage for the correction to repair
// 77bf21b0-d3d4-4b00-90df-4befb1940e7a (migration 20261229193000).
//
// Migration 20261229170000 added the canonical program_enrollments
// branch to private.can_access_course_lesson, but its body was
// transcribed from the repo's founding definition
// (20260827000001 / 20260827182044) instead of the production body.
// Production had drifted from the repo text: the pre-fix production
// body — read back verbatim from pg_get_functiondef on Dec 29, 2026 —
// requires ce.revoked_at IS NULL in the course_enrollments branch and
// renders the caller as (select auth.uid()) throughout the legacy
// parts. The shipped migration dropped the revoked_at predicate, so
// under the live gate a REVOKED course_enrollments row with a
// non-cancelled status satisfies the gate — an unauthorized widening
// of the legacy branch. The first suite's fixture installed the same
// transcription (its course_enrollments table did not even carry a
// revoked_at column), so neither its character diff nor its tests
// could catch the drop. This suite's fixtures are built from the
// production readback text instead.
//
// Three directions are proven against the same seeded learners:
//   (a) the TRUE pre-fix production function DENIES the revoked legacy
//       enrollment;
//   (b) the CURRENT live function (migration 20261229170000, read from
//       the repo file) ADMITS it — the documented defect;
//   (c) the corrected function (migration 20261229193000) DENIES it
//       again, while the canonical-only learner the original fix was
//       for stays ADMITTED and a learner with no enrollment stays
//       DENIED.
const liveMigration = await readFile(
  new URL(
    '../../supabase/migrations/20261229170000_can_access_course_lesson_program_enrollments.sql',
    import.meta.url,
  ),
  'utf8',
);
const correctionMigration = await readFile(
  new URL(
    '../../supabase/migrations/20261229193000_restore_course_enrollments_revoked_gate.sql',
    import.meta.url,
  ),
  'utf8',
);

const revokedLegacy = '00000000-0000-4000-8000-000000000001';
const canonicalOnly = '00000000-0000-4000-8000-000000000002';
const activeLegacy = '00000000-0000-4000-8000-000000000003';
const cancelledLegacy = '00000000-0000-4000-8000-000000000004';
const noEnrollment = '00000000-0000-4000-8000-000000000005';
const course = '00000000-0000-4000-8000-000000000010';
const program = '00000000-0000-4000-8000-000000000011';
const lesson = '00000000-0000-4000-8000-000000000020';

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
    CREATE TABLE public.course_enrollments(
      student_id uuid, course_id uuid, status text, revoked_at timestamptz
    );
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

    -- (a) The TRUE pre-fix production function, reconstructed from the
    -- Dec 29, 2026 pg_get_functiondef readback: the live body MINUS the
    -- canonical branch, WITH ce.revoked_at IS NULL in the
    -- course_enrollments branch and (select auth.uid()) throughout.
    CREATE OR REPLACE FUNCTION private.can_access_course_lesson(
      p_course_id uuid, p_lesson_id uuid
    ) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$
      SELECT (select auth.uid()) IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.course_lessons cl
          WHERE cl.id = p_lesson_id AND cl.course_id = p_course_id
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.course_access ca
            WHERE ca.user_id = (select auth.uid()) AND ca.course_id = p_course_id
              AND (ca.expires_at IS NULL OR ca.expires_at > now())
          )
          OR EXISTS (
            SELECT 1 FROM public.course_enrollments ce
            WHERE ce.student_id = (select auth.uid()) AND ce.course_id = p_course_id
              AND ce.revoked_at IS NULL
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

    INSERT INTO public.courses VALUES ('${course}', '${program}');
    INSERT INTO public.course_lessons VALUES ('${lesson}', '${course}');
    INSERT INTO public.course_enrollments VALUES
      ('${revokedLegacy}', '${course}', 'active', now()),
      ('${activeLegacy}', '${course}', 'active', NULL),
      ('${cancelledLegacy}', '${course}', 'cancelled', NULL);
    INSERT INTO public.program_enrollments VALUES
      (gen_random_uuid(), '${canonicalOnly}', '${canonicalOnly}', '${course}', '${program}', 'active', NULL);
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

test('(a) the true pre-fix production gate denies a revoked legacy enrollment', async () => {
  const db = await fixture();
  try {
    assert.equal(await gate(db, revokedLegacy), false);
    // Context: the pre-fix gate also denied the canonical-only learner —
    // the original defect the 20261229170000 fix addressed.
    assert.equal(await gate(db, canonicalOnly), false);
    assert.equal(await gate(db, activeLegacy), true);
    assert.equal(await gate(db, cancelledLegacy), false);
    assert.equal(await gate(db, noEnrollment), false);
  } finally {
    await db.close();
  }
});

test('(b) the live gate under 20261229170000 admits the revoked legacy enrollment (the documented defect)', async () => {
  const db = await fixture();
  try {
    await db.exec(liveMigration);
    assert.equal(await gate(db, revokedLegacy), true);
    assert.equal(await gate(db, canonicalOnly), true);
    assert.equal(await gate(db, activeLegacy), true);
    assert.equal(await gate(db, noEnrollment), false);
  } finally {
    await db.close();
  }
});

test('(c) the corrected gate under 20261229193000 denies the revoked legacy enrollment again and keeps the canonical branch', async () => {
  const db = await fixture();
  try {
    await db.exec(liveMigration);
    await db.exec(correctionMigration);
    assert.equal(await gate(db, revokedLegacy), false);
    await assert.rejects(firstSave(db, revokedLegacy), (error) => error.code === '42501');
    assert.equal(await gate(db, canonicalOnly), true);
    assert.equal(await firstSave(db, canonicalOnly), 1);
    assert.equal(await gate(db, activeLegacy), true);
    assert.equal(await gate(db, cancelledLegacy), false);
    assert.equal(await gate(db, noEnrollment), false);
    await assert.rejects(firstSave(db, noEnrollment), (error) => error.code === '42501');
  } finally {
    await db.close();
  }
});

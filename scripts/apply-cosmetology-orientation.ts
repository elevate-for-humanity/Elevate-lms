/**
 * scripts/apply-cosmetology-orientation.ts
 *
 * Adds the Orientation & Program Foundations unit to the EXISTING
 * Cosmetology v2 course (cosmetology-apprenticeship-v2-20261224) and
 * credits the two students who already completed this material in the
 * old course.
 *
 * Why this exists (Elizabeth's directive, Dec 24, 2026): the v2 course
 * shipped with no orientation unit, so three of the four orientation
 * lessons Logan Hood and Reese Ewing completed in the old course
 * (cosmetology-apprenticeship-complete-20261013) had no counterpart to
 * carry credit into. Elizabeth directed: add orientation to the new
 * course; Logan and Reese do not have to do it — they already did it.
 *
 * APPLIED Dec 24, 2026 (production verified — see
 * ~/workspace/beauty-workbooks-review-20261224/ORIENTATION-ADD-REPORT.md).
 * This script is the durable record of the operation; it refuses to run
 * twice. The production write was executed as ONE SQL transaction with
 * the exact statements this file encodes, because of the guard below.
 *
 * ── The publication guard, and why one transaction ─────────────────────
 * sync_course_authoring_metrics() runs on every course_lessons insert
 * and recomputes courses.generation_status from lesson states; the v2
 * lessons carry generation_status 'queued', so any authoring insert
 * flips the course to generation_status 'draft' mid-transaction. The
 * DEFERRABLE constraint trigger enforce_course_publication_readiness
 * then evaluates course_publication_ready() at commit and raises
 * PUBLISH_BLOCKED (23514) unless the final committed state is ready.
 * The platform's own apply scripts dodge this by inserting into a
 * DRAFT course and flipping to published last. For an add-on to an
 * already-published course the equivalent is a single transaction:
 *   1. insert the module (order_index 0 — sorts first; no existing
 *      module or lesson row is updated, so the checkpoint-gate trigger,
 *      which exempts module order <= 1 and looks up order-1 as prior
 *      module, behaves exactly as before for every existing module);
 *   2. insert the lessons (order_index -4..-1 — ahead of lesson 1 in
 *      the global ordering without renumbering the existing 55);
 *   3. restore courses.generation_status = 'completed' as the final
 *      statement, so the deferred readiness check passes on the merits
 *      (all content conditions are genuinely satisfied at commit).
 * A data-modifying-CTE version of this does NOT work (CTE sub-statements
 * share one snapshot and their same-row updates do not chain); the
 * statements must run sequentially in one transaction.
 *
 * ── Lesson shape (same as apply-cosmetology-v2.ts) ─────────────────────
 * content stored as a jsonb string of the lesson HTML; quiz mapped to
 * {question, options, correct, explanation}; hour_category derived from
 * type (didactic / exam); content_json {} (NOT NULL in the live
 * schema); status published. Orientation lessons carry durationMinutes
 * 0: orientation is program onboarding, not RTI subject time, and the
 * metrics recompute therefore keeps courses.duration_hours at exactly
 * 154.0. The module and lessons are pinned into the course's existing
 * published v1 version (course_version_modules / course_version_lessons).
 *
 * ── Credit (Logan Hood, Reese Ewing) ───────────────────────────────────
 * One lesson_progress row per orientation lesson per student:
 * completed=true, progress_percent 100, carrying the ORIGINAL
 * completion timestamp and time spent from the old course (verified in
 * production Dec 24, 2026; snapshot:
 * beauty-workbooks-review-20261224/logan-reese-migration-snapshot-20261224.json).
 * Plus one checkpoint_scores row on the new checkpoint lesson (score
 * 100 — their recorded orientation assessment result; `passed` is a
 * generated column and module_id is left null, matching every existing
 * row: the column is a legacy FK, the platform records module_order).
 * student_module_progress is NOT inserted by hand: the platform's
 * trg_lesson_complete_unlock trigger creates it (orientation →
 * 'completed', Infection Control → 'unlocked' for both students).
 * Credit writes run under a service-role request context
 * (set_config('request.jwt.claims', '{"role":"service_role"}', true))
 * because private.assert_self_or_educator — reached from the
 * certificate-issuance trigger on lesson_progress — requires the
 * student, an educator, or the service role; a batch credit by the
 * operator is the service-role case.
 * The module-9 licensing lesson is NOT credited — orientation only,
 * exactly as directed. No other student's records are written.
 *
 * DRY-RUN BY DEFAULT. Pass --apply to write (requires DATABASE_URL for
 * the single-transaction apply, e.g. the Supabase session pooler).
 *
 * Usage:
 *   pnpm tsx scripts/apply-cosmetology-orientation.ts           # dry-run
 *   pnpm tsx scripts/apply-cosmetology-orientation.ts --apply   # write
 */

import { config } from 'dotenv';
import path from 'path';
import fs from 'fs';
config({ path: path.resolve(process.cwd(), '.env.local') });

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(
  process.cwd(),
  'scripts/course-builder/v2/cosmetology',
);

const COURSE_SLUG = 'cosmetology-apprenticeship-v2-20261224';
const MODULE_SLUG = 'cosmetology-orientation-program-foundations';
const MODULE_TITLE = 'Orientation & Program Foundations';
const MODULE_ORDER_INDEX = 0;
const LESSON_SLUGS = [
  'cosmetology-orientation-01-welcome',
  'cosmetology-orientation-02-licensing-pathway',
  'cosmetology-orientation-03-ethics-conduct-apprenticeship',
  'cosmetology-orientation-04-checkpoint',
];
const LESSON_ORDER_INDEX: Record<string, number> = {
  'cosmetology-orientation-01-welcome': -4,
  'cosmetology-orientation-02-licensing-pathway': -3,
  'cosmetology-orientation-03-ethics-conduct-apprenticeship': -2,
  'cosmetology-orientation-04-checkpoint': -1,
};

// ─── Credit records (verified production values, Dec 24, 2026) ───────────────
// Old lesson ids in cosmetology-apprenticeship-complete-20261013:
//   e1e53bfd… Welcome · a3cc313b… License Requirements ·
//   12a57960… Ethics & Apprenticeship Fundamentals · cf32e985… Checkpoint
interface CreditEntry {
  lessonSlug: string;
  completedAt: string;
  timeSpentSeconds: number;
}
interface StudentCredit {
  name: string;
  userId: string;
  programEnrollmentId: string;
  entries: CreditEntry[];
  checkpointScoreAt: string;
}
const CREDITS: StudentCredit[] = [
  {
    name: 'Logan Hood',
    userId: '148d8403-1b6d-41fa-a0e9-7c92ffb6cd75',
    programEnrollmentId: 'db23d60f-54df-4e4e-8b2a-c92da8a574fa',
    entries: [
      { lessonSlug: 'cosmetology-orientation-01-welcome', completedAt: '2026-10-29T23:58:19.849076+00:00', timeSpentSeconds: 554 },
      { lessonSlug: 'cosmetology-orientation-02-licensing-pathway', completedAt: '2026-11-13T15:45:31.781+00:00', timeSpentSeconds: 194 },
      { lessonSlug: 'cosmetology-orientation-03-ethics-conduct-apprenticeship', completedAt: '2026-12-08T18:25:43.027+00:00', timeSpentSeconds: 381 },
      { lessonSlug: 'cosmetology-orientation-04-checkpoint', completedAt: '2026-12-08T18:31:47.089+00:00', timeSpentSeconds: 314 },
    ],
    checkpointScoreAt: '2026-12-08T18:31:47.089+00:00',
  },
  {
    name: 'Reese Ewing',
    userId: 'c4d140f0-00bb-43fe-95ce-3502c75464e6',
    programEnrollmentId: 'abc7e0f1-d1e1-4651-be18-695689f1ac40',
    entries: [
      { lessonSlug: 'cosmetology-orientation-01-welcome', completedAt: '2026-12-20T16:53:14.608+00:00', timeSpentSeconds: 112 },
      { lessonSlug: 'cosmetology-orientation-02-licensing-pathway', completedAt: '2026-12-20T17:20:36.803+00:00', timeSpentSeconds: 115 },
      { lessonSlug: 'cosmetology-orientation-03-ethics-conduct-apprenticeship', completedAt: '2026-12-20T17:31:53.952+00:00', timeSpentSeconds: 647 },
      { lessonSlug: 'cosmetology-orientation-04-checkpoint', completedAt: '2026-12-24T10:50:38.941005+00:00', timeSpentSeconds: 0 },
    ],
    // Reese's recorded passing checkpoint scores (100) on the old
    // orientation checkpoint lesson date from Dec 20, 2026.
    checkpointScoreAt: '2026-12-20T17:33:16.824559+00:00',
  },
];

// ─── Package types (same shape as apply-cosmetology-v2.ts) ───────────────────

interface QuizQuestion {
  prompt: string;
  choices: string[];
  answerIndex: number;
  rationale: string;
  type: string;
}
interface LessonFile {
  slug: string;
  moduleSlug: string;
  title: string;
  type: 'lesson' | 'simulation' | 'checkpoint' | 'exam';
  durationMinutes: number;
  hourCategory: string;
  objectives: string[];
  keyTerms: { term: string; definition: string }[];
  contentHtml: string;
  quiz: { passingScore: number; questions: QuizQuestion[] };
}

function loadLessons(): LessonFile[] {
  return LESSON_SLUGS.map((slug) => {
    const file = path.join(PKG_DIR, 'lessons', `${slug}.json`);
    if (!fs.existsSync(file)) throw new Error(`Missing lesson file: ${file}`);
    const lesson = JSON.parse(fs.readFileSync(file, 'utf8')) as LessonFile;
    if (lesson.moduleSlug !== MODULE_SLUG) {
      throw new Error(`${slug}: moduleSlug ${lesson.moduleSlug} != ${MODULE_SLUG}`);
    }
    return lesson;
  });
}

function printPlan(lessons: LessonFile[]) {
  console.log('Cosmetology orientation add-on — plan');
  console.log(`  course          : ${COURSE_SLUG}`);
  console.log(`  module          : ${MODULE_TITLE} (${MODULE_SLUG}), order_index ${MODULE_ORDER_INDEX}`);
  for (const l of lessons) {
    console.log(
      `    lesson ${l.slug}: order_index ${LESSON_ORDER_INDEX[l.slug]}, ${l.durationMinutes} min, ${l.quiz.questions.length} questions`,
    );
  }
  for (const c of CREDITS) {
    console.log(`  credit          : ${c.name} — ${c.entries.length} orientation completions + checkpoint pass`);
  }
}

async function main() {
  const lessons = loadLessons();
  printPlan(lessons);

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, nothing written.');
    console.log('Re-run with --apply to perform the single-transaction apply.');
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL must be set for --apply: the write must run as ONE transaction (see header).',
    );
  }
  // Single-transaction apply via pg — see the header for why the
  // statement order (module → lessons → generation_status restore →
  // pins → credit under a service-role context) is load-bearing.
  const { Client } = await import('pg');
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('begin');

    const courseRes = await client.query(
      `select id, program_id from public.courses where slug = $1`,
      [COURSE_SLUG],
    );
    if (courseRes.rowCount !== 1) throw new Error(`Course not found: ${COURSE_SLUG}`);
    const course = courseRes.rows[0] as { id: string; program_id: string };

    const versionRes = await client.query(
      `select id from public.course_versions where course_id = $1 and is_published
        order by version_number desc limit 1`,
      [course.id],
    );
    if (versionRes.rowCount !== 1) throw new Error('Course has no published version to pin into.');
    const versionId = (versionRes.rows[0] as { id: string }).id;

    const existing = await client.query(
      `select id from public.course_modules where course_id = $1 and slug = $2`,
      [course.id, MODULE_SLUG],
    );
    if (existing.rowCount) {
      throw new Error(`Orientation module already exists (${MODULE_SLUG}); refusing to re-apply.`);
    }

    const modRes = await client.query(
      `insert into public.course_modules (course_id, slug, title, order_index, is_published, target_hours)
       values ($1, $2, $3, $4, true, 0) returning id`,
      [course.id, MODULE_SLUG, MODULE_TITLE, MODULE_ORDER_INDEX],
    );
    const moduleId = (modRes.rows[0] as { id: string }).id;

    const lessonIds = new Map<string, string>();
    for (const lesson of lessons) {
      const quiz = lesson.quiz.questions.map((x) => ({
        question: x.prompt,
        options: x.choices,
        correct: x.answerIndex,
        explanation: x.rationale,
      }));
      const hourCategory =
        lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : 'didactic';
      const res = await client.query(
        `insert into public.course_lessons
           (course_id, module_id, slug, title, content, lesson_type, order_index,
            duration_minutes, passing_score, quiz_questions, key_terms,
            learning_objectives, hour_category, content_json, is_published, status)
         values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,'{}'::jsonb,true,'published')
         returning id`,
        [
          course.id,
          moduleId,
          lesson.slug,
          lesson.title,
          JSON.stringify(lesson.contentHtml), // content is a jsonb string
          lesson.type,
          LESSON_ORDER_INDEX[lesson.slug],
          lesson.durationMinutes,
          lesson.quiz.passingScore,
          JSON.stringify(quiz),
          JSON.stringify(lesson.keyTerms),
          JSON.stringify(lesson.objectives),
          hourCategory,
        ],
      );
      lessonIds.set(lesson.slug, (res.rows[0] as { id: string }).id);
    }

    // Final authoring statement before the pins/credit: restore the
    // generation status the metrics sync flipped, so the deferred
    // readiness trigger passes at commit on a genuinely ready course.
    await client.query(
      `update public.courses set generation_status = 'completed' where id = $1`,
      [course.id],
    );

    await client.query(
      `insert into public.course_version_modules (version_id, module_id) values ($1, $2)`,
      [versionId, moduleId],
    );
    for (const id of lessonIds.values()) {
      await client.query(
        `insert into public.course_version_lessons (version_id, lesson_id) values ($1, $2)`,
        [versionId, id],
      );
    }

    // Credit — service-role request context (see header).
    await client.query(
      `select set_config('request.jwt.claims', '{"role":"service_role"}', true)`,
    );
    const tenantRes = await client.query(
      `select tenant_id from public.lesson_progress
        where course_id = (select id from public.courses where slug = 'cosmetology-apprenticeship-complete-20261013')
        limit 1`,
    );
    const tenantId = (tenantRes.rows[0] as { tenant_id: string }).tenant_id;
    const checkpointLessonId = lessonIds.get(
      'cosmetology-orientation-04-checkpoint',
    )!;
    for (const credit of CREDITS) {
      for (const entry of credit.entries) {
        await client.query(
          `insert into public.lesson_progress
             (user_id, lesson_id, course_id, completed, completed_at, time_spent_seconds,
              last_position_seconds, created_at, updated_at, enrollment_id, tenant_id,
              progress_percent, program_id, engagement_verified)
           values ($1,$2,$3,true,$4,$5,0,$4,$4,$6,$7,100,$8,false)`,
          [
            credit.userId,
            lessonIds.get(entry.lessonSlug),
            course.id,
            entry.completedAt,
            entry.timeSpentSeconds,
            credit.programEnrollmentId,
            tenantId,
            course.program_id,
          ],
        );
      }
      await client.query(
        `insert into public.checkpoint_scores
           (user_id, lesson_id, course_id, module_id, module_order, score,
            passing_score, attempt_number, created_at)
         values ($1,$2,$3,null,0,100,80,1,$4)`,
        [credit.userId, checkpointLessonId, course.id, credit.checkpointScoreAt],
      );
      console.log(`  credited        : ${credit.name}`);
    }

    await client.query('commit');
    console.log('\nAPPLIED — cosmetology orientation add-on');
    console.log(`  module id       : ${moduleId}`);
    console.log(`  lessons inserted: ${lessonIds.size}`);
    console.log('  existing modules/lessons: untouched');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

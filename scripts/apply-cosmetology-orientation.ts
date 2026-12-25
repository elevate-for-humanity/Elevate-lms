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
 * Mechanics (mirrors scripts/apply-cosmetology-v2.ts):
 * - The orientation module is inserted at order_index 0 so it sorts
 *   first; NO existing module or lesson row is updated. Existing
 *   modules keep order_index 1–10, so the checkpoint-gate trigger
 *   (which exempts module order <= 1 and looks up order-1 as the prior
 *   module) behaves exactly as before for every existing module.
 * - Orientation lessons take order_index -4..-1 so the global lesson
 *   ordering places them ahead of lesson 1 without renumbering the
 *   existing 55 lessons.
 * - Lesson rows use the same insert shape as the v2 apply: content
 *   HTML, quiz mapped to {question, options, correct, explanation},
 *   hour_category derived from type (didactic / exam), content_json {}
 *   (NOT NULL in the live schema), status published.
 * - The new module and lessons are pinned into the course's existing
 *   published v1 version (course_version_modules/lessons), the same
 *   link rows publishCourse writes.
 * - Orientation carries no RTI subject hours: courses.duration_hours
 *   stays 154.0 and the 55 subject lessons are untouched. Orientation
 *   duration_minutes are onboarding seat time only.
 *
 * Credit (Logan Hood, Reese Ewing): one lesson_progress row per
 * orientation lesson per student, completed=true, progress_percent
 * 100, carrying the ORIGINAL completion timestamp and time spent from
 * the old course (verified in production Dec 24, 2026; snapshot:
 * beauty-workbooks-review-20261224/logan-reese-migration-snapshot-20261224.json).
 * Plus one passing checkpoint_scores row (score 100, their recorded
 * orientation assessment result) on the new checkpoint lesson, and a
 * student_module_progress row marking the orientation module
 * completed. The module-9 licensing lesson is NOT credited — orientation
 * only, exactly as directed. No other student's records are written.
 *
 * DRY-RUN BY DEFAULT. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-cosmetology-orientation.ts           # dry-run
 *   pnpm tsx scripts/apply-cosmetology-orientation.ts --apply   # write
 */

import { config } from 'dotenv';
import path from 'path';
import fs from 'fs';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';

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
// Global lesson order_index for the orientation lessons: ahead of the
// existing lessons 1–55 without renumbering any of them.
const LESSON_ORDER_INDEX: Record<string, number> = {
  'cosmetology-orientation-01-welcome': -4,
  'cosmetology-orientation-02-licensing-pathway': -3,
  'cosmetology-orientation-03-ethics-conduct-apprenticeship': -2,
  'cosmetology-orientation-04-checkpoint': -1,
};

const TENANT_ID = '6ba71334-58f4-4104-9b2a-5114f2a7614c';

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

async function main() {
  const lessons = loadLessons();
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

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, nothing written.');
    console.log('Re-run with --apply to perform the inserts.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).',
    );
  }
  const supabase = createClient(url, serviceKey);

  // 1. Resolve the course and its published version. Never modify the
  //    course row itself.
  const { data: course, error: courseErr } = await supabase
    .from('courses')
    .select('id, program_id, status')
    .eq('slug', COURSE_SLUG)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) throw new Error(`Course not found: ${COURSE_SLUG}`);

  const { data: version, error: verErr } = await supabase
    .from('course_versions')
    .select('id')
    .eq('course_id', course.id)
    .eq('is_published', true)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (verErr) throw verErr;
  if (!version) throw new Error('Course has no published version to pin into.');

  // Refuse to run twice.
  const { data: existingModule } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', course.id)
    .eq('slug', MODULE_SLUG)
    .maybeSingle();
  if (existingModule) {
    throw new Error(`Orientation module already exists (${MODULE_SLUG}); refusing to re-apply.`);
  }

  // 2. Insert the module at the head of the course.
  const { data: modRow, error: modErr } = await supabase
    .from('course_modules')
    .insert({
      course_id: course.id,
      slug: MODULE_SLUG,
      title: MODULE_TITLE,
      order_index: MODULE_ORDER_INDEX,
      is_published: true,
      target_hours: 0,
    })
    .select('id')
    .single();
  if (modErr) throw modErr;

  // 3. Insert the lessons (same shape as apply-cosmetology-v2.ts).
  const lessonIds = new Map<string, string>();
  for (const lesson of lessons) {
    const { data: lessonRow, error: lessonErr } = await supabase
      .from('course_lessons')
      .insert({
        course_id: course.id,
        module_id: modRow.id,
        slug: lesson.slug,
        title: lesson.title,
        content: lesson.contentHtml,
        lesson_type: lesson.type,
        order_index: LESSON_ORDER_INDEX[lesson.slug],
        duration_minutes: lesson.durationMinutes,
        passing_score: lesson.quiz.passingScore,
        quiz_questions: lesson.quiz.questions.map((q) => ({
          question: q.prompt,
          options: q.choices,
          correct: q.answerIndex,
          explanation: q.rationale,
        })),
        key_terms: lesson.keyTerms,
        learning_objectives: lesson.objectives,
        hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : 'didactic',
        content_json: {},
        is_published: true,
        status: 'published',
      })
      .select('id')
      .single();
    if (lessonErr) throw lessonErr;
    lessonIds.set(lesson.slug, lessonRow.id);
  }

  // 4. Pin the module + lessons into the published version.
  const { error: cvmErr } = await supabase
    .from('course_version_modules')
    .insert({ version_id: version.id, module_id: modRow.id });
  if (cvmErr) throw cvmErr;
  const { error: cvlErr } = await supabase.from('course_version_lessons').insert(
    [...lessonIds.values()].map((id) => ({ version_id: version.id, lesson_id: id })),
  );
  if (cvlErr) throw cvlErr;

  // 5. Credit Logan Hood and Reese Ewing for the orientation work they
  //    completed in the old course (original timestamps preserved).
  const checkpointLessonId = lessonIds.get('cosmetology-orientation-04-checkpoint')!;
  for (const credit of CREDITS) {
    for (const entry of credit.entries) {
      const { error } = await supabase.from('lesson_progress').insert({
        user_id: credit.userId,
        lesson_id: lessonIds.get(entry.lessonSlug),
        course_id: course.id,
        completed: true,
        completed_at: entry.completedAt,
        time_spent_seconds: entry.timeSpentSeconds,
        last_position_seconds: 0,
        created_at: entry.completedAt,
        updated_at: entry.completedAt,
        enrollment_id: credit.programEnrollmentId,
        tenant_id: TENANT_ID,
        progress_percent: 100,
        program_id: course.program_id,
        engagement_verified: false,
      });
      if (error) throw error;
    }
    const { error: csErr } = await supabase.from('checkpoint_scores').insert({
      user_id: credit.userId,
      lesson_id: checkpointLessonId,
      course_id: course.id,
      module_id: modRow.id,
      module_order: MODULE_ORDER_INDEX,
      score: 100,
      passed: true,
      passing_score: 80,
      attempt_number: 1,
      created_at: credit.checkpointScoreAt,
    });
    if (csErr) throw csErr;

    const checkpointEntry = credit.entries.find(
      (e) => e.lessonSlug === 'cosmetology-orientation-04-checkpoint',
    )!;
    const firstEntry = credit.entries[0];
    const { error: smpErr } = await supabase.from('student_module_progress').insert({
      user_id: credit.userId,
      course_id: course.id,
      module_id: modRow.id,
      status: 'completed',
      unlocked_at: firstEntry.completedAt,
      completed_at: checkpointEntry.completedAt,
      created_at: checkpointEntry.completedAt,
      updated_at: checkpointEntry.completedAt,
    });
    if (smpErr) throw smpErr;
    console.log(`  credited        : ${credit.name}`);
  }

  console.log('\nAPPLIED — cosmetology orientation add-on');
  console.log(`  module id       : ${modRow.id}`);
  console.log(`  lessons inserted: ${lessonIds.size}`);
  console.log('  existing modules/lessons: untouched');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

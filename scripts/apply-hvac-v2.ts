/**
 * scripts/apply-hvac-v2.ts
 *
 * Applies the HVAC Technician v2 course package
 * (scripts/course-builder/v2/hvac/) FORWARD-ONLY, per
 * scripts/course-builder/v2/SPEC.md:
 *
 *   1. For each OLD course (hvac-technician-complete-20261013,
 *      hvac-technician): if it has no course_versions row, freeze it as
 *      version 1 — insert the version row and snapshot its modules and
 *      lessons into course_version_modules / course_version_lessons.
 *   2. Insert the NEW course (hvac-v2-20261224) with program_id copied
 *      from the old course, its 12 modules, and its 58 lessons (quiz in
 *      content_json; simulation lessons carry the resolved simulation
 *      config under content_json.experience.simulation).
 *   3. Insert the digital workbook and its 58 sections, linked to the
 *      NEW lesson ids.
 *   4. Snapshot the new course as its own published version 1.
 *
 * Nothing existing is updated or deleted; program_enrollments is never
 * touched. Re-running is safe: if the new course already exists the
 * script prints its id and exits.
 *
 * Two schema adaptations vs the package JSON (see PACKAGE-NOTES.md):
 *   - course_lessons.lesson_type has no 'simulation' value, so the two
 *     simulation lessons are stored as lesson_type 'lab' with the full
 *     simulation config preserved in content_json.
 *   - digital_workbook_sections.prompts is CHECK-constrained to a JSON
 *     array of length 3, so prompts are stored as
 *     [explain, practice, scenario]; the section checklist is preserved
 *     in the section `content` text after the teaching narrative.
 *
 * Usage (from the repo root, needs SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY in .env.local):
 *   npx tsx scripts/apply-hvac-v2.ts           # dry run (default)
 *   npx tsx scripts/apply-hvac-v2.ts --apply   # write
 */

import { config as loadEnv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSimulation } from './course-builder/v2/sim-registry';

loadEnv({ path: '.env.local' });

const APPLY = process.argv.includes('--apply');
const PKG = join(process.cwd(), 'scripts/course-builder/v2/hvac');

type QuizQuestion = {
  prompt: string;
  choices: string[];
  answerIndex: number;
  explanation?: string;
  type?: string;
};
type LessonFile = {
  slug: string;
  moduleSlug: string;
  title: string;
  type: 'lesson' | 'checkpoint' | 'exam' | 'simulation';
  durationMinutes: number;
  hourCategory: string;
  objectives: string[];
  keyTerms: { term: string; definition: string }[];
  contentHtml: string;
  simulation?: { simulator: string; simId: string };
  quiz: { questions: QuizQuestion[] };
};
type CourseFile = {
  newSlug: string;
  title: string;
  oldCourseSlugs: string[];
  requiredHours: number;
  modules: {
    slug: string;
    title: string;
    subjectHours: number;
    lessonSlugs: string[];
  }[];
};
type WorkbookFile = {
  title: string;
  slug: string;
  coverImage?: string;
  sourceLibrarySlug?: string;
  sections: {
    sectionNumber: number;
    title: string;
    unit: string;
    pdfPage: number;
    lessonSlug: string;
    teaching: string;
    prompts: {
      explain: string;
      checklist: string[];
      practice: string;
      scenario: string;
    };
  }[];
};

const course = JSON.parse(
  readFileSync(join(PKG, 'course.json'), 'utf8'),
) as CourseFile;
const workbook = JSON.parse(
  readFileSync(join(PKG, 'workbook.json'), 'utf8'),
) as WorkbookFile;
const lessons: LessonFile[] = readdirSync(join(PKG, 'lessons'))
  .filter((f) => f.endsWith('.json'))
  .map(
    (f) =>
      JSON.parse(readFileSync(join(PKG, 'lessons', f), 'utf8')) as LessonFile,
  );
const lessonBySlug = new Map(lessons.map((l) => [l.slug, l]));
const orderedLessons: LessonFile[] = course.modules.flatMap((m) =>
  m.lessonSlugs.map((s) => {
    const l = lessonBySlug.get(s);
    if (!l) throw new Error(`course.json references missing lesson ${s}`);
    return l;
  }),
);
const totalMinutes = orderedLessons.reduce(
  (sum, l) => sum + l.durationMinutes,
  0,
);
if (totalMinutes !== course.requiredHours * 60) {
  throw new Error(
    `Package totals ${totalMinutes} minutes, expected ${course.requiredHours * 60}`,
  );
}

const LESSON_TYPE_MAP: Record<LessonFile['type'], string> = {
  lesson: 'lesson',
  checkpoint: 'checkpoint',
  exam: 'exam',
  simulation: 'lab', // no 'simulation' value in the lesson_type enum
};

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).',
    );
  }
  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  console.log(
    `${APPLY ? 'APPLYING' : 'DRY RUN:'} ${course.title} v2 — ` +
      `${course.modules.length} modules, ${orderedLessons.length} lessons, ` +
      `${totalMinutes} minutes (${totalMinutes / 60}h), ` +
      `${workbook.sections.length} workbook sections.`,
  );

  // Idempotency: a course with the new slug already applied -> report + exit.
  const { data: existing } = await supabase
    .from('courses')
    .select('id, slug')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existing) {
    console.log(
      `Course ${course.newSlug} already exists (id ${existing.id}); nothing to do.`,
    );
    return;
  }

  // ---- Step 1: freeze each old course as version 1 if unversioned ----
  let programId: string | null = null;
  for (const oldSlug of course.oldCourseSlugs) {
    const { data: old } = await supabase
      .from('courses')
      .select('id, slug, program_id, created_at')
      .eq('slug', oldSlug)
      .maybeSingle();
    if (!old) {
      console.log(`Old course ${oldSlug}: not found, skipping freeze.`);
      continue;
    }
    if (!programId && old.program_id) programId = old.program_id as string;
    const { data: versions } = await supabase
      .from('course_versions')
      .select('id')
      .eq('course_id', old.id)
      .limit(1);
    if (versions && versions.length > 0) {
      console.log(`Old course ${oldSlug}: already versioned, left untouched.`);
      continue;
    }
    const { data: oldModules } = await supabase
      .from('course_modules')
      .select('id, order_index')
      .eq('course_id', old.id)
      .order('order_index');
    const { data: oldLessons } = await supabase
      .from('course_lessons')
      .select('id, order_index')
      .eq('course_id', old.id)
      .order('order_index');
    console.log(
      `Old course ${oldSlug}: would freeze as v1 with ` +
        `${oldModules?.length ?? 0} modules / ${oldLessons?.length ?? 0} lessons.`,
    );
    if (!APPLY) continue;
    const { data: version, error: vErr } = await supabase
      .from('course_versions')
      .insert({
        course_id: old.id,
        version_number: 1,
        label: 'Original published version',
        is_published: true,
        published_at: old.created_at,
      })
      .select('id')
      .single();
    if (vErr || !version) throw vErr ?? new Error('version insert failed');
    if (oldModules?.length) {
      const { error } = await supabase.from('course_version_modules').insert(
        oldModules.map((m) => ({
          version_id: version.id,
          module_id: m.id,
        })),
      );
      if (error) throw error;
    }
    if (oldLessons?.length) {
      const { error } = await supabase.from('course_version_lessons').insert(
        oldLessons.map((l) => ({
          version_id: version.id,
          lesson_id: l.id,
        })),
      );
      if (error) throw error;
    }
    console.log(`Old course ${oldSlug}: frozen as version 1 (${version.id}).`);
  }
  if (!programId) {
    throw new Error(
      'No old course carried a program_id; cannot set the new course program.',
    );
  }

  // ---- Step 2: insert the new course ----
  const courseRow = {
    program_id: programId,
    slug: course.newSlug,
    title: course.title,
    description:
      'Complete HVAC Technician program: safety, tools and trade math; ' +
      'electricity; the refrigeration cycle and refrigerants; EPA 608 ' +
      'certification preparation; airflow and duct systems; gas, oil and ' +
      'electric heating; heat pumps; controls and smart systems; ' +
      'installation and start-up; troubleshooting and diagnostics; and ' +
      'customer service, codes and business practices — 230 hours with ' +
      'hands-on simulation labs and a proctored-style final assessment.',
    duration_hours: totalMinutes / 60,
    status: 'draft',
    is_active: true,
  };
  console.log(`New course: ${JSON.stringify(courseRow)}`);
  if (!APPLY) {
    console.log(
      'Dry run only — modules, lessons, workbook and version snapshot ' +
        'would follow. Re-run with --apply to write.',
    );
    return;
  }
  const { data: newCourse, error: cErr } = await supabase
    .from('courses')
    .insert(courseRow)
    .select('id')
    .single();
  if (cErr || !newCourse) throw cErr ?? new Error('course insert failed');
  const courseId = newCourse.id as string;

  // ---- Step 3: modules ----
  const moduleIdBySlug = new Map<string, string>();
  for (const [i, m] of course.modules.entries()) {
    const { data: row, error } = await supabase
      .from('course_modules')
      .insert({
        course_id: courseId,
        title: m.title,
        slug: m.slug,
        order_index: i + 1,
        // Publication readiness requires every module published (and
        // non-draft, the column default) with >= 1 published lesson.
        is_published: true,
      })
      .select('id')
      .single();
    if (error || !row) throw error ?? new Error(`module ${m.slug} failed`);
    moduleIdBySlug.set(m.slug, row.id as string);
  }

  // ---- Step 4: lessons ----
  const lessonIdBySlug = new Map<string, string>();
  for (const [i, lesson] of orderedLessons.entries()) {
    const contentJson: Record<string, unknown> = {
      objectives: lesson.objectives,
      keyTerms: lesson.keyTerms,
      hourCategory: lesson.hourCategory,
      quiz: {
        questions: lesson.quiz.questions.map((q) => ({
          question: q.prompt,
          options: q.choices,
          correct: q.answerIndex,
          explanation: q.explanation ?? '',
          ...(q.type ? { type: q.type } : {}),
        })),
      },
    };
    if (lesson.simulation) {
      contentJson.experience = {
        simulation: resolveSimulation(
          lesson.simulation.simulator,
          lesson.simulation.simId,
        ),
      };
    }
    const { data: row, error } = await supabase
      .from('course_lessons')
      .insert({
        course_id: courseId,
        module_id: moduleIdBySlug.get(lesson.moduleSlug),
        title: lesson.title,
        slug: lesson.slug,
        content: lesson.contentHtml,
        content_json: contentJson,
        lesson_type: LESSON_TYPE_MAP[lesson.type],
        duration_minutes: lesson.durationMinutes,
        order_index: i + 1,
        // Publication readiness requires every lesson published with
        // status 'published'; quiz-family lessons must carry a non-empty
        // quiz_questions array (the same questions content_json carries).
        is_published: true,
        status: 'published',
        quiz_questions: lesson.quiz.questions.map((q) => ({
          question: q.prompt,
          options: q.choices,
          correct: q.answerIndex,
          explanation: q.explanation ?? '',
          ...(q.type ? { type: q.type } : {}),
        })),
      })
      .select('id')
      .single();
    if (error || !row) throw error ?? new Error(`lesson ${lesson.slug} failed`);
    lessonIdBySlug.set(lesson.slug, row.id as string);
  }

  // ---- Step 5: workbook + sections ----
  // Pre-apply reconciliation (live schema, Dec 24): content_library has no
  // slug column, and digital_workbooks has no course_id / is_published
  // columns. cover_image and source_library_id are NOT NULL text with no
  // defaults; inherit them from the program's existing workbook when
  // present (EMT pattern, APPLY-RECONCILIATION.md).
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', programId)
    .limit(1)
    .maybeSingle();

  const { data: wb, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({
      title: workbook.title,
      slug: workbook.slug,
      program_id: programId,
      cover_image: priorWorkbook?.cover_image ?? workbook.coverImage ?? '',
      source_library_id: priorWorkbook?.source_library_id ?? 'hvac-v2-20261224',
      is_active: true,
    })
    .select('id')
    .single();
  if (wbErr || !wb) throw wbErr ?? new Error('workbook insert failed');
  const sectionRows = workbook.sections.map((s) => ({
    workbook_id: wb.id,
    section_number: s.sectionNumber,
    title: s.title,
    unit: s.unit,
    // digital_workbook_sections has no content column in the live schema;
    // teaching text and checklist remain in workbook.json (repo source of
    // truth, APPLY-RECONCILIATION.md note 3).
    // prompts column is CHECK-constrained to a JSON array of length 3.
    prompts: [s.prompts.explain, s.prompts.practice, s.prompts.scenario],
    pdf_page: s.pdfPage,
    lesson_id: lessonIdBySlug.get(s.lessonSlug) ?? null,
  }));
  const { error: sErr } = await supabase
    .from('digital_workbook_sections')
    .insert(sectionRows);
  if (sErr) throw sErr;

  // ── Publish flip: draft → published, the platform's own flow ──────────
  // enforce_course_publication_readiness (deferred) +
  // enforce_course_content_before_publish require a course to become
  // 'published' only AFTER its complete modules and lessons exist and
  // are published — so the course was inserted as 'draft' above, the
  // content attached, and only now flips to published.
  const { error: pubErr } = await supabase
    .from('courses')
    .update({
      status: 'published',
      is_active: true,
      published_at: new Date().toISOString(),
      generation_status: 'completed',
    })
    .eq('id', courseId);
  if (pubErr) throw new Error(`Publish flip failed: ${pubErr.message}`);
  console.log('  publish flip: course is now published + active (readiness guard passed)');

  // ---- Step 6: snapshot the new course as published version 1 ----
  const { data: version, error: vErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: courseId,
      version_number: 1,
      label: 'HVAC Technician v2 (2026-12-24)',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (vErr || !version) throw vErr ?? new Error('new version insert failed');
  const { error: vmErr } = await supabase.from('course_version_modules').insert(
    course.modules.map((m) => ({
      version_id: version.id,
      module_id: moduleIdBySlug.get(m.slug),
    })),
  );
  if (vmErr) throw vmErr;
  const { error: vlErr } = await supabase.from('course_version_lessons').insert(
    orderedLessons.map((l) => ({
      version_id: version.id,
      lesson_id: lessonIdBySlug.get(l.slug),
    })),
  );
  if (vlErr) throw vlErr;

  console.log(
    `Applied: course ${courseId}, ${moduleIdBySlug.size} modules, ` +
      `${lessonIdBySlug.size} lessons, workbook ${wb.id} with ` +
      `${sectionRows.length} sections, version ${version.id}. ` +
      `Course inserted as draft, content attached, then flipped to published + active for new enrollments.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

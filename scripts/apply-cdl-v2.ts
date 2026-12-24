/**
 * scripts/apply-cdl-v2.ts
 *
 * Applies the CDL v2 course + workbook package
 * (scripts/course-builder/v2/cdl/) as a NEW course for students moving
 * forward only, per scripts/course-builder/v2/SPEC.md.
 *
 * Forward-only guarantees:
 *   - The OLD course (slug from course.json oldCourseSlugs[0]) is never
 *     updated or deleted. If it has no published row in course_versions,
 *     its current modules/lessons are first frozen as a published v1
 *     snapshot (course_versions + course_version_modules +
 *     course_version_lessons) so current students keep exactly what
 *     they see. Existing enrollments are never touched.
 *   - The NEW course is inserted under course.json newSlug, snapshotted
 *     as its own published v1, and given a new digital workbook whose
 *     sections link to the NEW lessons.
 *   - If the new course slug already exists, the script aborts.
 *
 * Lesson-type mapping: the course_lessons.lesson_type enum has no
 * 'simulation' value, so simulation lessons are stored as 'lab' with the
 * resolved simulation configuration in
 * content_json.experience.simulation (resolved through
 * scripts/course-builder/v2/sim-registry.ts, never copied by hand).
 *
 * Hour category: course_lessons.hour_category is CHECK-constrained to a
 * delivery-category enum, so lessons store didactic/practical/exam there
 * and the ELDT subject name (the package's hourCategory) in domain_key as
 * the module slug. See PACKAGE-NOTES.md.
 *
 * Workbook prompts: digital_workbook_sections.prompts is a jsonb array
 * constrained to exactly 3 entries, so each section stores
 * [explain, practice, scenario]. The workbook's teaching text and
 * checklist live in the package (workbook.json) for the workbook
 * teaching surface.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package and
 * prints the full plan without opening a database connection.
 * Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-cdl-v2.ts
 *   pnpm tsx scripts/apply-cdl-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/cdl');
const WORKBOOK_COVER_IMAGE = '/images/pexels/cdl.webp';

interface PackageLesson {
  slug: string;
  moduleSlug: string;
  title: string;
  type: 'lesson' | 'simulation' | 'checkpoint' | 'exam';
  durationMinutes: number;
  hourCategory: string;
  objectives: string[];
  keyTerms: { term: string; definition: string }[];
  contentHtml: string;
  quiz: {
    passingScore: number;
    questions: {
      prompt: string;
      choices: string[];
      answerIndex: number;
      rationale: string;
      type: string;
    }[];
  };
  simulation?: { simulator: string; simId: string };
}

interface PackageCourse {
  key: string;
  newSlug: string;
  title: string;
  programSlug: string;
  oldCourseSlugs: string[];
  requiredHours: number;
  hoursBasis: string;
  modules: { slug: string; title: string; subjectHours: number; lessonSlugs: string[] }[];
}

interface PackageWorkbook {
  title: string;
  slug: string;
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
}

function loadPackage() {
  const course = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'course.json'), 'utf8'),
  ) as PackageCourse;
  const workbook = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'workbook.json'), 'utf8'),
  ) as PackageWorkbook;
  const lessons = new Map<string, PackageLesson>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      const lesson = JSON.parse(
        fs.readFileSync(path.join(PKG_DIR, 'lessons', `${slug}.json`), 'utf8'),
      ) as PackageLesson;
      lessons.set(slug, lesson);
    }
  }
  return { course, workbook, lessons };
}

function validate(course: PackageCourse, lessons: Map<string, PackageLesson>) {
  const moduleHours = course.modules.reduce((a, m) => a + m.subjectHours, 0);
  if (moduleHours !== course.requiredHours) {
    throw new Error(`module subjectHours sum ${moduleHours} != requiredHours ${course.requiredHours}`);
  }
  let total = 0;
  for (const mod of course.modules) {
    let modMinutes = 0;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug);
      if (!lesson) throw new Error(`missing lesson file for ${slug}`);
      modMinutes += lesson.durationMinutes;
      total += lesson.durationMinutes;
    }
    if (modMinutes !== mod.subjectHours * 60) {
      throw new Error(`module ${mod.slug}: ${modMinutes} min != ${mod.subjectHours * 60}`);
    }
  }
  if (total !== course.requiredHours * 60) {
    throw new Error(`total minutes ${total} != ${course.requiredHours * 60}`);
  }
  return total;
}

function lessonTypeFor(lesson: PackageLesson): string {
  // course_lessons.lesson_type enum: lesson|quiz|checkpoint|lab|assignment|exam|certification
  return lesson.type === 'simulation' ? 'lab' : lesson.type;
}

function hourCategoryFor(lesson: PackageLesson): string {
  // course_lessons.hour_category carries a CHECK constraint limiting it to
  // didactic|practical|clinical|fieldwork|observation|supervision|self_study|exam,
  // so the package's hourCategory (the ELDT subject name) cannot be stored
  // there verbatim. The subject name is preserved in the package files and
  // in the workbook section units; the DB column gets the delivery category.
  if (lesson.type === 'exam') return 'exam';
  if (lesson.moduleSlug === 'cdl-behind-the-wheel') return 'practical';
  return 'didactic';
}

function printPlan(course: PackageCourse, workbook: PackageWorkbook, totalMinutes: number) {
  console.log('CDL v2 — apply plan (forward-only; old course is never modified)');
  console.log(`  old course slug : ${course.oldCourseSlugs[0]} (freeze as published v1 if unversioned)`);
  console.log(`  new course slug : ${course.newSlug}`);
  console.log(`  title           : ${course.title}`);
  console.log(`  hours basis     : ${course.hoursBasis}`);
  for (const mod of course.modules) {
    console.log(`    module ${mod.slug} — ${mod.subjectHours}h — ${mod.lessonSlugs.length} lessons`);
  }
  console.log(`  lessons total   : ${totalMinutes} minutes = ${totalMinutes / 60} hours`);
  console.log(`  workbook        : ${workbook.slug} — ${workbook.sections.length} sections`);
}

async function main() {
  const { course, workbook, lessons } = loadPackage();
  const totalMinutes = validate(course, lessons);
  printPlan(course, workbook, totalMinutes);

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, nothing written. Re-run with --apply to write.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  }
  const supabase = createClient(url, serviceKey);

  // ── Resolve the OLD course (read-only) ──────────────────────────────────
  const { data: oldCourse, error: oldError } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldError) throw oldError;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);
  if (!oldCourse.program_id) throw new Error('Old course has no program_id to copy.');

  // Refuse to run twice.
  const { data: existingNew, error: existingError } = await supabase
    .from('courses')
    .select('id')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existingNew) throw new Error(`New course slug ${course.newSlug} already exists — aborting (forward-only, no overwrite).`);

  // ── Step 1: freeze the OLD course as published v1 if unversioned ────────
  const { data: oldVersions, error: versionsError } = await supabase
    .from('course_versions')
    .select('id')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true)
    .limit(1);
  if (versionsError) throw versionsError;

  if (!oldVersions || oldVersions.length === 0) {
    const { data: oldModules, error: omError } = await supabase
      .from('course_modules')
      .select('id')
      .eq('course_id', oldCourse.id);
    if (omError) throw omError;
    const { data: oldLessons, error: olError } = await supabase
      .from('course_lessons')
      .select('id')
      .eq('course_id', oldCourse.id);
    if (olError) throw olError;

    const { data: version, error: vError } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        version_number: 1,
        label: 'v1 — frozen by apply-cdl-v2 (pre-v2 snapshot)',
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (vError) throw vError;

    if (oldModules?.length) {
      const { error } = await supabase.from('course_version_modules').insert(
        oldModules.map((m) => ({ version_id: version.id, module_id: m.id })),
      );
      if (error) throw error;
    }
    if (oldLessons?.length) {
      const { error } = await supabase.from('course_version_lessons').insert(
        oldLessons.map((l) => ({ version_id: version.id, lesson_id: l.id })),
      );
      if (error) throw error;
    }
    console.log(`  froze old course as published v1 (${oldModules?.length ?? 0} modules, ${oldLessons?.length ?? 0} lessons)`);
  } else {
    console.log('  old course already has a published version — freeze skipped');
  }

  // ── Step 2: insert the NEW course ───────────────────────────────────────
  const { data: newCourse, error: ncError } = await supabase
    .from('courses')
    .insert({
      slug: course.newSlug,
      title: course.title,
      program_id: oldCourse.program_id,
      status: 'draft',
      is_active: true,
    })
    .select('id')
    .single();
  if (ncError) throw ncError;

  // ── Step 3: modules + lessons ───────────────────────────────────────────
  const newLessonIds = new Map<string, string>();
  let orderIndex = 0;
  let insertedLessons = 0;

  for (const [moduleIdx, mod] of course.modules.entries()) {
    const { data: moduleRow, error: mError } = await supabase
      .from('course_modules')
      .insert({
        course_id: newCourse.id,
        slug: mod.slug,
        title: mod.title,
        order_index: moduleIdx,
      })
      .select('id')
      .single();
    if (mError) throw mError;

    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const contentJson = lesson.simulation
        ? {
            experience: {
              simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId),
            },
          }
        : {}; // course_lessons.content_json is NOT NULL in the live schema

      const { data: lessonRow, error: lError } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: moduleRow.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lessonTypeFor(lesson),
          order_index: orderIndex++,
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
          hour_category: hourCategoryFor(lesson),
          domain_key: lesson.moduleSlug,
          content_json: contentJson,
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lError) throw lError;
      newLessonIds.set(slug, lessonRow.id);
      insertedLessons += 1;
    }
  }

  // ── Step 4: workbook + sections ─────────────────────────────────────────
  const { data: workbookRow, error: wError } = await supabase
    .from('digital_workbooks')
    .insert({
      slug: workbook.slug,
      title: workbook.title,
      program_id: oldCourse.program_id,
      cover_image: WORKBOOK_COVER_IMAGE,
      source_library_id: workbook.slug,
      is_active: true,
    })
    .select('id')
    .single();
  if (wError) throw wError;

  for (const section of workbook.sections) {
    const { error: sError } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: workbookRow.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      // DB constraint: prompts is a jsonb array of exactly 3 entries.
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario],
      lesson_id: newLessonIds.get(section.lessonSlug) ?? null,
    });
    if (sError) throw sError;
  }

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
    .eq('id', newCourse.id);
  if (pubErr) throw new Error(`Publish flip failed: ${pubErr.message}`);
  console.log('  publish flip: course is now published + active (readiness guard passed)');

  // ── Step 5: snapshot the NEW course as its published v1 ─────────────────
  const { data: newVersion, error: nvError } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      version_number: 1,
      label: 'v1 — CDL v2 (ELDT) initial publication',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (nvError) throw nvError;

  const { data: newModules, error: nmError } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', newCourse.id);
  if (nmError) throw nmError;
  if (newModules?.length) {
    const { error } = await supabase.from('course_version_modules').insert(
      newModules.map((m) => ({ version_id: newVersion.id, module_id: m.id })),
    );
    if (error) throw error;
  }
  const newLessonIdList = [...newLessonIds.values()];
  if (newLessonIdList.length) {
    const { error } = await supabase.from('course_version_lessons').insert(
      newLessonIdList.map((id) => ({ version_id: newVersion.id, lesson_id: id })),
    );
    if (error) throw error;
  }

  console.log('\nAPPLIED — CDL v2 published for new students going forward.');
  console.log(`  lessons inserted : ${insertedLessons}`);
  console.log(`  total minutes    : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
  console.log('  old course       : untouched (frozen snapshot only, if it was unversioned)');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

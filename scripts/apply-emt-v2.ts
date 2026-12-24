/**
 * scripts/apply-emt-v2.ts
 *
 * Applies the EMT v2 course package (scripts/course-builder/v2/emt/) as a
 * NEW course alongside the existing one. Forward-only: the old course
 * (emt-apprenticeship) is never updated or deleted. If the old course has
 * no published row in course_versions, its current modules/lessons are
 * frozen as a published v1 first, so current students keep exactly what
 * they see. The new course is then inserted and snapshotted as its own
 * published v1, together with its digital workbook.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package locally
 * and prints the full plan without opening a database connection. Pass
 * --apply to perform the writes with the service-role client.
 *
 * Usage:
 *   pnpm tsx scripts/apply-emt-v2.ts
 *   pnpm tsx scripts/apply-emt-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/emt');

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
  simulation?: { simulator: string; simId: string };
}
interface CourseFile {
  key: string;
  newSlug: string;
  title: string;
  programSlug: string;
  oldCourseSlugs: string[];
  requiredHours: number;
  hoursBasis: string;
  modules: { slug: string; title: string; subjectHours: number; lessonSlugs: string[] }[];
}
interface WorkbookFile {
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

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function loadPackage() {
  const course = readJson<CourseFile>(path.join(PKG_DIR, 'course.json'));
  const workbook = readJson<WorkbookFile>(path.join(PKG_DIR, 'workbook.json'));
  const lessons = new Map<string, LessonFile>();
  let totalMinutes = 0;
  for (const mod of course.modules) {
    let moduleMinutes = 0;
    for (const slug of mod.lessonSlugs) {
      const lesson = readJson<LessonFile>(path.join(PKG_DIR, 'lessons', `${slug}.json`));
      lessons.set(slug, lesson);
      moduleMinutes += lesson.durationMinutes;
      totalMinutes += lesson.durationMinutes;
    }
    if (moduleMinutes !== mod.subjectHours * 60) {
      throw new Error(
        `Module ${mod.slug}: lesson minutes ${moduleMinutes} != subjectHours ${mod.subjectHours} * 60`,
      );
    }
  }
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Total minutes ${totalMinutes} != requiredHours ${course.requiredHours} * 60`);
  }
  if (workbook.sections.length !== lessons.size) {
    throw new Error(`Workbook sections ${workbook.sections.length} != lessons ${lessons.size}`);
  }
  return { course, workbook, lessons, totalMinutes };
}

function printPlan(course: CourseFile, workbook: WorkbookFile, totalMinutes: number) {
  console.log('EMT v2 package — apply plan');
  console.log(`  old course (untouched): ${course.oldCourseSlugs.join(', ')}`);
  console.log(`  new course            : ${course.newSlug} — ${course.title}`);
  console.log(`  required hours        : ${course.requiredHours} (${course.hoursBasis})`);
  for (const mod of course.modules) {
    console.log(`    module ${mod.slug}: ${mod.subjectHours}h, ${mod.lessonSlugs.length} lessons`);
  }
  console.log(`  total lesson minutes  : ${totalMinutes} (= ${totalMinutes / 60}h)`);
  console.log(`  workbook              : ${workbook.slug} — ${workbook.sections.length} sections`);
  console.log('  steps on --apply:');
  console.log('    1. freeze old course as published v1 in course_versions if none exists');
  console.log('    2. insert new course (program_id copied from old course), status published');
  console.log('    3. insert modules + lessons (simulation resolved via sim-registry)');
  console.log('    4. insert digital workbook + sections (prompts -> [explain, practice, scenario])');
  console.log('    5. snapshot new course as published v1');
}

async function main() {
  const { course, workbook, lessons, totalMinutes } = loadPackage();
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

  // ── Resolve the OLD course (read-only; never written to) ──────────────────
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);
  if (!oldCourse.program_id) throw new Error('Old course has no program_id to copy.');

  // ── Step 1: freeze the old course as published v1 if it has none ─────────
  const { data: publishedVersions, error: verErr } = await supabase
    .from('course_versions')
    .select('id, version_number')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true);
  if (verErr) throw verErr;
  if (!publishedVersions || publishedVersions.length === 0) {
    const { data: frozen, error: freezeErr } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        version_number: 1,
        label: 'v1 — frozen by apply-emt-v2 (pre-v2 snapshot)',
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (freezeErr) throw freezeErr;

    const { data: oldModules, error: omErr } = await supabase
      .from('course_modules')
      .select('id')
      .eq('course_id', oldCourse.id);
    if (omErr) throw omErr;
    if (oldModules?.length) {
      const { error } = await supabase
        .from('course_version_modules')
        .insert(oldModules.map((m) => ({ version_id: frozen.id, module_id: m.id })));
      if (error) throw error;
    }
    const { data: oldLessons, error: olErr } = await supabase
      .from('course_lessons')
      .select('id')
      .eq('course_id', oldCourse.id);
    if (olErr) throw olErr;
    if (oldLessons?.length) {
      const { error } = await supabase
        .from('course_version_lessons')
        .insert(oldLessons.map((l) => ({ version_id: frozen.id, lesson_id: l.id })));
      if (error) throw error;
    }
    console.log(`Froze old course ${oldCourse.slug} as published v1 (${frozen.id}).`);
  } else {
    console.log(`Old course already has a published version; freeze skipped.`);
  }

  // ── Step 2: insert the NEW course ─────────────────────────────────────────
  const { data: existing } = await supabase
    .from('courses')
    .select('id')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existing) throw new Error(`New course slug ${course.newSlug} already exists (${existing.id}); refusing to duplicate.`);

  const { data: newCourse, error: ncErr } = await supabase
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
  if (ncErr) throw ncErr;

  // ── Step 3: modules + lessons ─────────────────────────────────────────────
  const lessonIds = new Map<string, string>();
  let orderIndex = 0;
  let lessonsInserted = 0;
  for (const [modIdx, mod] of course.modules.entries()) {
    const { data: moduleRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: modIdx })
      .select('id')
      .single();
    if (modErr) throw modErr;

    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const contentJson = lesson.simulation
        ? {
            experience: {
              simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId),
            },
          }
        : {}; // course_lessons.content_json is NOT NULL in the live schema
      const { data: lessonRow, error: lesErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: moduleRow.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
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
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic',
          content_json: contentJson,
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lesErr) throw lesErr;
      lessonIds.set(slug, lessonRow.id);
      lessonsInserted++;
    }
  }

  // ── Step 4: workbook + sections ───────────────────────────────────────────
  // digital_workbooks.cover_image and source_library_id are NOT NULL in the
  // schema; inherit them from the program's existing workbook when present.
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', oldCourse.program_id)
    .limit(1)
    .maybeSingle();

  const { data: workbookRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({
      slug: workbook.slug,
      title: workbook.title,
      program_id: oldCourse.program_id,
      cover_image: priorWorkbook?.cover_image ?? '',
      source_library_id: priorWorkbook?.source_library_id ?? 'emt-v2-20261224',
      is_active: true,
    })
    .select('id')
    .single();
  if (wbErr) throw wbErr;

  // digital_workbook_sections.prompts is a jsonb array of exactly 3 strings
  // (the three response slots). Map: [explain, practice, scenario]. The full
  // prompt set, including the checklist, lives in workbook.json and in the
  // section teaching flow; see PACKAGE-NOTES.md.
  const sectionRows = workbook.sections.map((s) => ({
    workbook_id: workbookRow.id,
    section_number: s.sectionNumber,
    title: s.title,
    unit: s.unit,
    pdf_page: s.pdfPage,
    prompts: [s.prompts.explain, s.prompts.practice, s.prompts.scenario],
    lesson_id: lessonIds.get(s.lessonSlug) ?? null,
  }));
  const { error: secErr } = await supabase.from('digital_workbook_sections').insert(sectionRows);
  if (secErr) throw secErr;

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

  // ── Step 5: snapshot the NEW course as its published v1 ───────────────────
  const { data: newVersion, error: nvErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      version_number: 1,
      label: 'v1 — EMT v2 (2026-12-24)',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (nvErr) throw nvErr;

  const { data: newModules } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', newCourse.id);
  if (newModules?.length) {
    const { error } = await supabase
      .from('course_version_modules')
      .insert(newModules.map((m) => ({ version_id: newVersion.id, module_id: m.id })));
    if (error) throw error;
  }
  const { error: cvlErr } = await supabase
    .from('course_version_lessons')
    .insert([...lessonIds.values()].map((id) => ({ version_id: newVersion.id, lesson_id: id })));
  if (cvlErr) throw cvlErr;

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('\nAPPLIED — EMT v2 course is live as a new course (old course untouched).');
  console.log(`  new course id      : ${newCourse.id} (${course.newSlug})`);
  console.log(`  lessons inserted   : ${lessonsInserted}`);
  console.log(`  total minutes      : ${totalMinutes} (= ${totalMinutes / 60}h)`);
  console.log(`  workbook sections  : ${sectionRows.length} (${workbook.slug})`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

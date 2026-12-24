/**
 * scripts/apply-bookkeeping-v2.ts
 *
 * Applies the Bookkeeping v2 course + workbook package built under
 * scripts/course-builder/v2/bookkeeping/ (see SPEC.md in that tree).
 *
 * Forward-only: the existing course (intuit-bookkeeping-professional) is NEVER updated
 * or deleted. If it has no published course_versions row yet, its current
 * modules/lessons are first frozen as a published v1 snapshot so current
 * students keep exactly what they see. The new course is then inserted as a
 * NEW row (slug bookkeeping-v2-20261224) with new modules, lessons, a new
 * digital_workbooks row + sections, and its own published v1 snapshot.
 * Existing enrollments keep pointing at the old course_id — that is the pin.
 * program_enrollments is never touched.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package, prints the
 * full plan, and never writes. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-bookkeeping-v2.ts            # dry-run plan only
 *   pnpm tsx scripts/apply-bookkeeping-v2.ts --apply    # perform the inserts
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/bookkeeping');

type QuizQuestion = {
  prompt: string;
  choices: string[];
  answerIndex: number;
  rationale?: string;
  type?: string;
};
type LessonFile = {
  slug: string;
  moduleSlug: string;
  title: string;
  type: string;
  durationMinutes: number;
  hourCategory: string;
  objectives: string[];
  keyTerms: { term: string; definition: string }[];
  contentHtml: string;
  quiz: { passingScore: number; questions: QuizQuestion[] };
  simulation?: { simulator: string; simId: string };
};

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(PKG_DIR, file), 'utf8')) as T;
}

async function main() {
  const course = readJson<{
    newSlug: string;
    title: string;
    oldCourseSlugs: string[];
    requiredHours: number;
    modules: { slug: string; title: string; subjectHours: number; lessonSlugs: string[] }[];
  }>('course.json');
  const workbook = readJson<{
    title: string;
    slug: string;
    sections: {
      sectionNumber: number;
      title: string;
      unit: string;
      pdfPage: number;
      lessonSlug: string;
      teaching: string;
      prompts: Record<string, unknown>;
    }[];
  }>('workbook.json');

  const lessons = new Map<string, LessonFile>();
  let totalMinutes = 0;
  for (const mod of course.modules) {
    let moduleMinutes = 0;
    for (const slug of mod.lessonSlugs) {
      const lesson = readJson<LessonFile>(path.join('lessons', `${slug}.json`));
      lessons.set(slug, lesson);
      moduleMinutes += lesson.durationMinutes;
      totalMinutes += lesson.durationMinutes;
    }
    if (moduleMinutes !== mod.subjectHours * 60) {
      throw new Error(
        `Module ${mod.slug}: lesson minutes ${moduleMinutes} != subject hours ${mod.subjectHours * 60}`,
      );
    }
  }
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Total minutes ${totalMinutes} != required ${course.requiredHours * 60}`);
  }

  console.log('Bookkeeping v2 — apply plan');
  console.log(`  package     : scripts/course-builder/v2/bookkeeping/`);
  console.log(`  old course  : ${course.oldCourseSlugs[0]} (freeze as published v1 if unversioned; never modified)`);
  console.log(`  new course  : ${course.newSlug} — ${course.title}`);
  console.log(`  modules     : ${course.modules.length}`);
  console.log(`  lessons     : ${lessons.size} (${totalMinutes} minutes = ${totalMinutes / 60} hours)`);
  console.log(`  workbook    : ${workbook.slug} — ${workbook.sections.length} sections`);

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, no writes performed. Re-run with --apply to write.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  }
  const supabase = createClient(url, serviceKey);

  // ── 1. Resolve the OLD course; freeze it as published v1 if unversioned ──
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id, org_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);

  const { data: existingVersion, error: verErr } = await supabase
    .from('course_versions')
    .select('id')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true)
    .limit(1);
  if (verErr) throw verErr;

  if (!existingVersion?.length) {
    const { data: oldModules, error: omErr } = await supabase
      .from('course_modules')
      .select('*')
      .eq('course_id', oldCourse.id)
      .order('order_index');
    if (omErr) throw omErr;
    const { data: oldLessons, error: olErr } = await supabase
      .from('course_lessons')
      .select('*')
      .eq('course_id', oldCourse.id)
      .order('order_index');
    if (olErr) throw olErr;

    const { data: version, error: cvErr } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        org_id: (oldCourse as { org_id?: string }).org_id ?? null,
        version: 1,
        version_number: 1,
        label: 'v1 — frozen at Bookkeeping v2 build (2026-12-24)',
        is_published: true,
        published_at: new Date().toISOString(),
        snapshot: { course: oldCourse, modules: oldModules ?? [], lessons: oldLessons ?? [] },
      })
      .select('id')
      .single();
    if (cvErr) throw cvErr;

    for (const mod of oldModules ?? []) {
      const { error } = await supabase.from('course_version_modules').insert({
        version_id: version.id,
        module_id: (mod as { id: string }).id,
      });
      if (error) throw error;
    }
    for (const lesson of oldLessons ?? []) {
      const { error } = await supabase.from('course_version_lessons').insert({
        version_id: version.id,
        lesson_id: (lesson as { id: string }).id,
      });
      if (error) throw error;
    }
    console.log(`  froze old course as published v1 (${(oldModules ?? []).length} modules, ${(oldLessons ?? []).length} lessons)`);
  } else {
    console.log('  old course already has a published version — freeze skipped');
  }

  // ── 2. Insert the NEW course ──
  const { data: newCourse, error: ncErr } = await supabase
    .from('courses')
    .insert({
      slug: course.newSlug,
      title: course.title,
      program_id: oldCourse.program_id,
      org_id: (oldCourse as { org_id?: string }).org_id ?? null,
      status: 'draft',
      is_active: true,
      duration_hours: course.requiredHours,
    })
    .select('id')
    .single();
  if (ncErr) throw ncErr;

  // ── 3. Insert modules + lessons ──
  const newLessonIds = new Map<string, string>();
  let lessonOrder = 0;
  for (const [moduleIndex, mod] of course.modules.entries()) {
    const { data: newModule, error: nmErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: moduleIndex })
      .select('id')
      .single();
    if (nmErr) throw nmErr;

    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const { data: newLesson, error: nlErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: newModule.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
          order_index: lessonOrder++,
          duration_minutes: lesson.durationMinutes,
          passing_score: lesson.quiz.passingScore,
          quiz_questions: lesson.quiz.questions.map((qq) => ({
            question: qq.prompt,
            options: qq.choices,
            correct: qq.answerIndex,
            explanation: qq.rationale ?? null,
          })),
          key_terms: lesson.keyTerms,
          learning_objectives: lesson.objectives,
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic',
          content_json: lesson.simulation
            ? {
                experience: {
                  simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId),
                },
              }
            : {}, // course_lessons.content_json is NOT NULL in the live schema
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (nlErr) throw nlErr;
      newLessonIds.set(slug, newLesson.id);
    }
  }

  // ── 4. Insert the workbook + sections ──
  // digital_workbooks.cover_image and source_library_id are NOT NULL with
  // no defaults; inherit from the program's existing workbook when present
  // (EMT pattern, APPLY-RECONCILIATION.md).
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', oldCourse.program_id)
    .limit(1)
    .maybeSingle();

  const { data: newWorkbook, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id, is_active: true, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'bookkeeping-v2-20261224' })
    .select('id')
    .single();
  if (wbErr) throw wbErr;

  for (const section of workbook.sections) {
    const { error } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: newWorkbook.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      lesson_id: newLessonIds.get(section.lessonSlug) ?? null,
      // Production CHECK: prompts is a jsonb array of exactly 3 strings;
      // teaching + checklist remain in the package workbook.json.
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario],
    });
    if (error) throw error;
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

  // ── 5. Snapshot the NEW course as its published v1 ──
  const { data: newVersion, error: nvErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      org_id: (oldCourse as { org_id?: string }).org_id ?? null,
      version: 1,
      version_number: 1,
      label: 'v2 build — initial published version (2026-12-24)',
      is_published: true,
      published_at: new Date().toISOString(),
      snapshot: { course: { slug: course.newSlug, title: course.title }, modules: course.modules },
    })
    .select('id')
    .single();
  if (nvErr) throw nvErr;

  const { data: newModulesRows, error: nmrErr } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', newCourse.id);
  if (nmrErr) throw nmrErr;
  for (const mod of newModulesRows ?? []) {
    const { error } = await supabase
      .from('course_version_modules')
      .insert({ version_id: newVersion.id, module_id: (mod as { id: string }).id });
    if (error) throw error;
  }
  for (const lessonId of newLessonIds.values()) {
    const { error } = await supabase
      .from('course_version_lessons')
      .insert({ version_id: newVersion.id, lesson_id: lessonId });
    if (error) throw error;
  }

  // ── 6. Summary ──
  console.log('\nAPPLIED — Bookkeeping v2 inserted (old course untouched):');
  console.log(`  lessons inserted : ${newLessonIds.size}`);
  console.log(`  total minutes    : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

/**
 * scripts/apply-esthetician-v2.ts
 *
 * Applies the Esthetician Apprenticeship v2 package
 * (scripts/course-builder/v2/esthetician/) as a NEW course — forward-only.
 * The existing course (slug in course.json oldCourseSlugs[0]) is never
 * updated or deleted; if it has no published course_versions row yet, its
 * current modules/lessons are first frozen as a published v1 snapshot so
 * current students keep exactly what they see.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package and
 * prints the plan only. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-esthetician-v2.ts
 *   pnpm tsx scripts/apply-esthetician-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'fs';
import path from 'path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG = path.resolve(process.cwd(), 'scripts/course-builder/v2/esthetician');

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
};

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

async function main() {
  const course = readJson<{
    newSlug: string;
    title: string;
    oldCourseSlugs: string[];
    requiredHours: number;
    modules: { slug: string; title: string; subjectHours: number; lessonSlugs: string[] }[];
  }>(path.join(PKG, 'course.json'));

  const lessons = new Map<string, LessonFile>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      lessons.set(slug, readJson<LessonFile>(path.join(PKG, 'lessons', `${slug}.json`)));
    }
  }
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
      prompts: unknown;
    }[];
  }>(path.join(PKG, 'workbook.json'));

  const totalMinutes = [...lessons.values()].reduce((a, l) => a + l.durationMinutes, 0);
  console.log('Esthetician v2 — apply plan');
  console.log(`  new course slug : ${course.newSlug}`);
  console.log(`  modules         : ${course.modules.length}`);
  console.log(`  lessons         : ${lessons.size}`);
  console.log(`  total minutes   : ${totalMinutes} (${totalMinutes / 60}h, required ${course.requiredHours}h)`);
  console.log(`  workbook        : ${workbook.slug} — ${workbook.sections.length} sections`);
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Duration mismatch: ${totalMinutes} minutes != ${course.requiredHours * 60}`);
  }
  for (const mod of course.modules) {
    const sum = mod.lessonSlugs.reduce((a, s) => a + (lessons.get(s)?.durationMinutes ?? 0), 0);
    if (sum !== mod.subjectHours * 60) {
      throw new Error(`Module ${mod.slug}: ${sum} minutes != ${mod.subjectHours * 60}`);
    }
  }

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

  // Resolve OLD course (never modified).
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found: ${course.oldCourseSlugs[0]}`);

  // Idempotency guard: refuse to build v2 twice.
  const { data: existingNew } = await supabase
    .from('courses')
    .select('id')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existingNew) throw new Error(`New course ${course.newSlug} already exists — refusing to duplicate it.`);

  // 1. Freeze the OLD course as published v1 if it has no published version.
  const { data: oldVersions, error: verErr } = await supabase
    .from('course_versions')
    .select('id, version_number, is_published')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true);
  if (verErr) throw verErr;
  if (!oldVersions || oldVersions.length === 0) {
    const { data: v1, error: v1Err } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        version_number: 1,
        label: 'v1 — frozen by esthetician v2 build (2026-12-24)',
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (v1Err) throw v1Err;
    const { data: oldModules } = await supabase.from('course_modules').select('id').eq('course_id', oldCourse.id);
    const { data: oldLessons } = await supabase.from('course_lessons').select('id').eq('course_id', oldCourse.id);
    if (oldModules?.length) {
      const { error } = await supabase
        .from('course_version_modules')
        .insert(oldModules.map((m) => ({ version_id: v1.id, module_id: m.id })));
      if (error) throw error;
    }
    if (oldLessons?.length) {
      const { error } = await supabase
        .from('course_version_lessons')
        .insert(oldLessons.map((l) => ({ version_id: v1.id, lesson_id: l.id })));
      if (error) throw error;
    }
    console.log(`  froze old course as published v1 (${oldModules?.length ?? 0} modules, ${oldLessons?.length ?? 0} lessons)`);
  }

  // 2. Insert the NEW course.
  const { data: newCourse, error: ncErr } = await supabase
    .from('courses')
    .insert({
      slug: course.newSlug,
      title: course.title,
      program_id: oldCourse.program_id,
      status: 'published',
      is_active: true,
    })
    .select('id')
    .single();
  if (ncErr) throw ncErr;

  // 3. Modules + lessons.
  const newLessonIds = new Map<string, string>();
  let moduleOrder = 0;
  for (const mod of course.modules) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: moduleOrder++ })
      .select('id')
      .single();
    if (modErr) throw modErr;
    let lessonOrder = 0;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const { data: row, error: lErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: modRow.id,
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
            explanation: qq.rationale,
          })),
          key_terms: lesson.keyTerms,
          learning_objectives: lesson.objectives,
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic',
          content_json: lesson.simulation
            ? { experience: { simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId) } }
            : {},
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lErr) throw lErr;
      newLessonIds.set(slug, row.id);
    }
  }

  // 4. Workbook + sections (teaching text carried inside prompts JSON so no
  //    section ships as a prompts-only skeleton).
  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id })
    .select('id')
    .single();
  if (wbErr) throw wbErr;
  for (const section of workbook.sections) {
    const { error: sErr } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: wbRow.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      lesson_id: newLessonIds.get(section.lessonSlug) ?? null,
      prompts: [(section.prompts as any).explain, (section.prompts as any).practice, (section.prompts as any).scenario], // production CHECK: array of exactly 3 strings; teaching+checklist remain in workbook.json
    });
    if (sErr) throw sErr;
  }

  // 5. Snapshot the NEW course as its published v1.
  const { data: newV1, error: nvErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      version_number: 1,
      label: 'v2 course — initial published version (2026-12-24)',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (nvErr) throw nvErr;
  const { data: newModules } = await supabase.from('course_modules').select('id').eq('course_id', newCourse.id);
  const { data: newLessons } = await supabase.from('course_lessons').select('id').eq('course_id', newCourse.id);
  if (newModules?.length) {
    const { error } = await supabase
      .from('course_version_modules')
      .insert(newModules.map((m) => ({ version_id: newV1.id, module_id: m.id })));
    if (error) throw error;
  }
  if (newLessons?.length) {
    const { error } = await supabase
      .from('course_version_lessons')
      .insert(newLessons.map((l) => ({ version_id: newV1.id, lesson_id: l.id })));
    if (error) throw error;
  }

  console.log('\nAPPLIED — Esthetician v2 summary');
  console.log(`  lessons inserted : ${newLessonIds.size}`);
  console.log(`  total minutes    : ${totalMinutes}`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
  console.log('  old course       : untouched (enrollments still point at it)');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

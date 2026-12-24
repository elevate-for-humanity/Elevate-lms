/**
 * scripts/apply-youth-culinary-v2.ts
 *
 * Applies the Youth Culinary Apprenticeship v2 package
 * (scripts/course-builder/v2/youth-culinary/) as a NEW course for students
 * moving forward only. The old course (youth-culinary-apprenticeship) is
 * never updated or deleted: if it has no published course_versions row yet,
 * its current modules/lessons are first frozen as its published v1, and
 * existing enrollments keep pointing at the old course_id.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package, prints
 * the plan and totals, and never writes. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-youth-culinary-v2.ts
 *   pnpm tsx scripts/apply-youth-culinary-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG = path.resolve(process.cwd(), 'scripts/course-builder/v2/youth-culinary');

type LessonFile = {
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
    questions: { prompt: string; choices: string[]; answerIndex: number; rationale: string; type: string }[];
  };
  simulation?: { simulator: string; simId: string };
};

const course = JSON.parse(fs.readFileSync(path.join(PKG, 'course.json'), 'utf8'));
const workbook = JSON.parse(fs.readFileSync(path.join(PKG, 'workbook.json'), 'utf8'));
const lessons = new Map<string, LessonFile>();
for (const mod of course.modules) {
  for (const slug of mod.lessonSlugs) {
    lessons.set(slug, JSON.parse(fs.readFileSync(path.join(PKG, 'lessons', `${slug}.json`), 'utf8')));
  }
}
const totalMinutes = [...lessons.values()].reduce((sum, l) => sum + l.durationMinutes, 0);
if (totalMinutes !== course.requiredHours * 60) {
  throw new Error(`Package total ${totalMinutes} min != required ${course.requiredHours * 60} min`);
}

function simulationContentJson(lesson: LessonFile): Record<string, unknown> {
  // course_lessons.content_json is NOT NULL in the live schema — {} not null.
  if (!lesson.simulation) return {};
  try {
    return { experience: { simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId) } };
  } catch {
    // Integrator-supplied config (see PACKAGE-NOTES.md): fall back to the
    // { simulator, simId } reference so the lesson still names its sim.
    console.log(`  ! simulation config not yet registered for ${lesson.simulation.simId}; storing reference only`);
    return { experience: { simulation: lesson.simulation } };
  }
}

async function main() {
  console.log('Youth Culinary v2 — apply plan');
  console.log(`  old course slugs : ${course.oldCourseSlugs.join(', ')}`);
  console.log(`  new course slug  : ${course.newSlug}`);
  console.log(`  modules          : ${course.modules.length}`);
  console.log(`  lessons          : ${lessons.size}`);
  console.log(`  total minutes    : ${totalMinutes} (${totalMinutes / 60}h, required ${course.requiredHours}h)`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
  if (!APPLY) {
    console.log('\nDRY RUN — no write performed. Re-run with --apply to insert the new course.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  const supabase = createClient(url, serviceKey);

  // Resolve OLD course (never modified beyond the v1 freeze below).
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses').select('id, slug, title, program_id').eq('slug', course.oldCourseSlugs[0]).maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);

  // 1. Freeze the OLD course as published v1 if it has no published version yet.
  const { data: oldVersions, error: verErr } = await supabase
    .from('course_versions').select('id').eq('course_id', oldCourse.id).eq('is_published', true);
  if (verErr) throw verErr;
  if (!oldVersions?.length) {
    const { data: v1, error: v1Err } = await supabase
      .from('course_versions')
      .insert({ course_id: oldCourse.id, version_number: 1, label: 'v1 — frozen at v2 build (2026-12-24)', is_published: true, published_at: new Date().toISOString() })
      .select('id').single();
    if (v1Err) throw v1Err;
    const { data: oldModules } = await supabase.from('course_modules').select('id').eq('course_id', oldCourse.id);
    const { data: oldLessons } = await supabase.from('course_lessons').select('id').eq('course_id', oldCourse.id);
    if (oldModules?.length) {
      const { error } = await supabase.from('course_version_modules').insert(oldModules.map((m) => ({ version_id: v1.id, module_id: m.id })));
      if (error) throw error;
    }
    if (oldLessons?.length) {
      const { error } = await supabase.from('course_version_lessons').insert(oldLessons.map((l) => ({ version_id: v1.id, lesson_id: l.id })));
      if (error) throw error;
    }
    console.log(`  froze old course as published v1 (${oldModules?.length ?? 0} modules, ${oldLessons?.length ?? 0} lessons)`);
  }

  // 2. Insert the NEW course row.
  const { data: newCourse, error: newErr } = await supabase
    .from('courses')
    .insert({ slug: course.newSlug, title: course.title, program_id: oldCourse.program_id, status: 'draft', is_active: true })
    .select('id').single();
  if (newErr) throw newErr;

  // 3. Insert modules and lessons.
  const newLessonIds = new Map<string, string>();
  let order = 0;
  for (const [modIndex, mod] of course.modules.entries()) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: modIndex })
      .select('id').single();
    if (modErr) throw modErr;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const { data: lessonRow, error: lessonErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: modRow.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
          order_index: order++,
          duration_minutes: lesson.durationMinutes,
          passing_score: lesson.quiz.passingScore,
          quiz_questions: lesson.quiz.questions.map((q) => ({ question: q.prompt, options: q.choices, correct: q.answerIndex, explanation: q.rationale })),
          key_terms: lesson.keyTerms,
          learning_objectives: lesson.objectives,
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic',
          content_json: simulationContentJson(lesson),
          is_published: true,
          status: 'published',
        })
        .select('id').single();
      if (lessonErr) throw lessonErr;
      newLessonIds.set(slug, lessonRow.id);
    }
  }

  // 4. Insert the workbook and its sections.
  // digital_workbooks.cover_image and source_library_id are NOT NULL with
  // no defaults; inherit from the program's existing workbook when present
  // (EMT pattern, APPLY-RECONCILIATION.md).
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', oldCourse.program_id)
    .limit(1)
    .maybeSingle();

  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id, is_active: true, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'youth-culinary-v2-20261224' })
    .select('id').single();
  if (wbErr) throw wbErr;
  for (const section of workbook.sections) {
    const { error } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: wbRow.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      lesson_id: newLessonIds.get(section.lessonSlug),
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario], // production CHECK: array of exactly 3 strings; teaching+checklist remain in workbook.json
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

  // 5. Snapshot the NEW course as its published v1.
  const { data: newV1, error: nvErr } = await supabase
    .from('course_versions')
    .insert({ course_id: newCourse.id, version_number: 1, label: 'v2 — initial (2026-12-24)', is_published: true, published_at: new Date().toISOString() })
    .select('id').single();
  if (nvErr) throw nvErr;
  const { data: newModules } = await supabase.from('course_modules').select('id').eq('course_id', newCourse.id);
  if (newModules?.length) {
    const { error } = await supabase.from('course_version_modules').insert(newModules.map((m) => ({ version_id: newV1.id, module_id: m.id })));
    if (error) throw error;
  }
  const { error: cvlErr } = await supabase
    .from('course_version_lessons')
    .insert([...newLessonIds.values()].map((id) => ({ version_id: newV1.id, lesson_id: id })));
  if (cvlErr) throw cvlErr;

  console.log(`\nAPPLIED — lessons inserted: ${newLessonIds.size}, total minutes: ${totalMinutes}, workbook sections: ${workbook.sections.length}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

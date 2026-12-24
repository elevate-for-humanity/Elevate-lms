/**
 * scripts/apply-tax-preparation-v2.ts
 *
 * Applies the Tax Preparation v2 course + workbook package
 * (scripts/course-builder/v2/tax-preparation/) as a NEW course for students
 * moving forward only. The existing course (tax-preparation-curriculum-review)
 * is never updated or deleted: if it has no published course_versions row yet,
 * it is first snapshotted as a published v1 (freeze), existing enrollments keep
 * pointing at the old course_id, and program_enrollments is never touched.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package and prints
 * the full plan without opening a database connection. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-tax-preparation-v2.ts
 *   pnpm tsx scripts/apply-tax-preparation-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG = path.resolve(process.cwd(), 'scripts/course-builder/v2/tax-preparation');

type QuizQ = { prompt: string; choices: string[]; answerIndex: number; rationale: string; type: string };
type Lesson = {
  slug: string; moduleSlug: string; title: string; type: string; durationMinutes: number;
  hourCategory: string; objectives: string[]; keyTerms: { term: string; definition: string }[];
  contentHtml: string; quiz: { passingScore: number; questions: QuizQ[] };
  simulation?: { simulator: string; simId: string };
};

const course = JSON.parse(fs.readFileSync(path.join(PKG, 'course.json'), 'utf8'));
const workbook = JSON.parse(fs.readFileSync(path.join(PKG, 'workbook.json'), 'utf8'));
const lessons: Lesson[] = [];
for (const mod of course.modules) {
  for (const slug of mod.lessonSlugs) {
    lessons.push(JSON.parse(fs.readFileSync(path.join(PKG, 'lessons', `${slug}.json`), 'utf8')));
  }
}
const totalMinutes = lessons.reduce((sum, l) => sum + l.durationMinutes, 0);

function printPlan() {
  console.log('Tax Preparation v2 — apply plan');
  console.log(`  package        : ${PKG}`);
  console.log(`  old course     : ${course.oldCourseSlugs[0]} (freeze as published v1 if unversioned; never modified)`);
  console.log(`  new course     : ${course.newSlug} — ${course.title}`);
  console.log(`  modules        : ${course.modules.length}`);
  console.log(`  lessons        : ${lessons.length} (${totalMinutes} minutes = ${totalMinutes / 60} hours, required ${course.requiredHours})`);
  console.log(`  workbook       : ${workbook.slug} — ${workbook.sections.length} sections`);
  for (const l of lessons.filter((x) => x.simulation)) {
    console.log(`  simulation     : ${l.slug} → ${l.simulation!.simulator}/${l.simulation!.simId}`);
  }
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Package duration ${totalMinutes} != required ${course.requiredHours * 60} minutes`);
  }
}

async function main() {
  printPlan();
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

  // 1. Resolve the OLD course; freeze it as a published v1 if it has none.
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses').select('id, slug, title, program_id').eq('slug', course.oldCourseSlugs[0]).maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);

  const { data: oldVersions, error: verErr } = await supabase
    .from('course_versions').select('id').eq('course_id', oldCourse.id).eq('is_published', true);
  if (verErr) throw verErr;
  if (!oldVersions?.length) {
    const { data: v, error: vErr } = await supabase
      .from('course_versions').insert({ course_id: oldCourse.id, version_number: 1, is_published: true, published_at: new Date().toISOString() })
      .select('id').single();
    if (vErr) throw vErr;
    const { data: oldModules } = await supabase
      .from('course_modules').select('id').eq('course_id', oldCourse.id);
    for (const m of oldModules ?? []) {
      await supabase.from('course_version_modules').insert({ version_id: v.id, module_id: m.id });
      const { data: oldLessons } = await supabase
        .from('course_lessons').select('id').eq('module_id', m.id);
      for (const l of oldLessons ?? []) {
        await supabase.from('course_version_lessons').insert({ version_id: v.id, lesson_id: l.id });
      }
    }
    console.log(`  froze old course ${oldCourse.slug} as published v1 (${v.id})`);
  }

  // 2. Insert the NEW course row.
  const { data: newCourse, error: ncErr } = await supabase
    .from('courses')
    .insert({ slug: course.newSlug, title: course.title, program_id: oldCourse.program_id, status: 'draft', is_active: true })
    .select('id').single();
  if (ncErr) throw ncErr;

  // 3. Insert modules and lessons.
  const lessonIdBySlug = new Map<string, string>();
  let order = 0;
  for (const [mi, mod] of course.modules.entries()) {
    const { data: modRow, error: mErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: mi })
      .select('id').single();
    if (mErr) throw mErr;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.find((l) => l.slug === slug)!;
      const contentJson = lesson.simulation
        ? { experience: { simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId) } }
        : {}; // course_lessons.content_json is NOT NULL in the live schema
      const { data: row, error: lErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id, module_id: modRow.id, slug: lesson.slug, title: lesson.title,
          content: lesson.contentHtml, lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type, order_index: order++,
          duration_minutes: lesson.durationMinutes, passing_score: lesson.quiz.passingScore,
          quiz_questions: lesson.quiz.questions.map((q) => ({
            question: q.prompt, options: q.choices, correct: q.answerIndex, explanation: q.rationale,
          })),
          key_terms: lesson.keyTerms, learning_objectives: lesson.objectives,
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic', content_json: contentJson,
          is_published: true, status: 'published',
        })
        .select('id').single();
      if (lErr) throw lErr;
      lessonIdBySlug.set(lesson.slug, row.id);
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

  const { data: wb, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'tax-preparation-v2-20261224' })
    .select('id').single();
  if (wbErr) throw wbErr;
  for (const s of workbook.sections) {
    const { error: sErr } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: wb.id, section_number: s.sectionNumber, title: s.title, unit: s.unit,
      pdf_page: s.pdfPage, lesson_id: lessonIdBySlug.get(s.lessonSlug), prompts: [s.prompts.explain, s.prompts.practice, s.prompts.scenario], // production CHECK: array of exactly 3 strings; teaching+checklist remain in workbook.json
    });
    if (sErr) throw sErr;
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
  const { data: nv, error: nvErr } = await supabase
    .from('course_versions').insert({ course_id: newCourse.id, version_number: 1, is_published: true, published_at: new Date().toISOString() })
    .select('id').single();
  if (nvErr) throw nvErr;
  const { data: newModules } = await supabase.from('course_modules').select('id').eq('course_id', newCourse.id);
  for (const m of newModules ?? []) {
    await supabase.from('course_version_modules').insert({ version_id: nv.id, module_id: m.id });
    const { data: newLessons } = await supabase.from('course_lessons').select('id').eq('module_id', m.id);
    for (const l of newLessons ?? []) {
      await supabase.from('course_version_lessons').insert({ version_id: nv.id, lesson_id: l.id });
    }
  }

  console.log('\nAPPLIED — Tax Preparation v2 written.');
  console.log(`  lessons inserted : ${lessons.length}`);
  console.log(`  total minutes    : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
  console.log(`  new course id    : ${newCourse.id} (${course.newSlug})`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

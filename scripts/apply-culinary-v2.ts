/**
 * scripts/apply-culinary-v2.ts
 *
 * Applies the Culinary Arts v2 course + workbook package
 * (scripts/course-builder/v2/culinary/) as a NEW course for students moving
 * forward only. Current students keep the existing course.
 *
 * Forward-only guarantees (per scripts/course-builder/v2/SPEC.md):
 *   - The OLD course (oldCourseSlugs[0]) is never updated or deleted. If it
 *     has no published row in course_versions yet, it is first frozen as a
 *     published v1 (course_versions + course_version_modules +
 *     course_version_lessons) so current students keep exactly what they see.
 *   - The NEW course is inserted with slug culinary-v2-20261224, its own
 *     modules/lessons, a new digital workbook, and its own published v1
 *     snapshot. Existing enrollments are never touched.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package, prints the
 * full insertion plan and totals, and never opens a database connection.
 * Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-culinary-v2.ts
 *   pnpm tsx scripts/apply-culinary-v2.ts --apply
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/culinary');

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

function loadPackage() {
  const course = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'course.json'), 'utf8'));
  const workbook = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'workbook.json'), 'utf8'));
  const lessons = new Map<string, LessonFile>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      const file = path.join(PKG_DIR, 'lessons', `${slug}.json`);
      lessons.set(slug, JSON.parse(fs.readFileSync(file, 'utf8')) as LessonFile);
    }
  }
  return { course, workbook, lessons };
}

function validate(course: any, lessons: Map<string, LessonFile>) {
  let total = 0;
  for (const mod of course.modules) {
    let minutes = 0;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug);
      if (!lesson) throw new Error(`Missing lesson file for ${slug}`);
      minutes += lesson.durationMinutes;
    }
    if (minutes !== mod.subjectHours * 60)
      throw new Error(`Module ${mod.slug}: ${minutes} minutes != ${mod.subjectHours}h`);
    total += minutes;
  }
  if (total !== course.requiredHours * 60)
    throw new Error(`Total ${total} minutes != required ${course.requiredHours}h`);
  return total;
}

async function main() {
  const { course, workbook, lessons } = loadPackage();
  const totalMinutes = validate(course, lessons);
  const simLessons = [...lessons.values()].filter((l) => l.type === 'simulation');

  console.log('Culinary v2 — apply plan');
  console.log(`  package     : scripts/course-builder/v2/culinary/`);
  console.log(`  new course  : ${course.title} (${course.newSlug})`);
  console.log(`  old course  : ${course.oldCourseSlugs.join(', ')} (frozen as published v1 if unversioned; never modified)`);
  console.log(`  modules     : ${course.modules.length}`);
  console.log(`  lessons     : ${lessons.size} (${totalMinutes} minutes = ${totalMinutes / 60} hours)`);
  for (const l of simLessons)
    console.log(`  simulation  : ${l.slug} → ${l.simulation?.simulator}/${l.simulation?.simId} (resolved via sim-registry at apply time)`);
  console.log(`  workbook    : ${workbook.title} (${workbook.slug}) — ${workbook.sections.length} sections`);

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, nothing written. Re-run with --apply to insert.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey)
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  const supabase = createClient(url, serviceKey);

  // Refuse to overwrite an existing v2 course.
  const { data: existing } = await supabase.from('courses').select('id').eq('slug', course.newSlug).maybeSingle();
  if (existing) throw new Error(`Course ${course.newSlug} already exists (${existing.id}); refusing to re-apply.`);

  // 1. Resolve the OLD course.
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses').select('id, slug, title, program_id').eq('slug', course.oldCourseSlugs[0]).maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);

  // 2. Freeze the OLD course as published v1 if it has no published version.
  const { data: oldVersions, error: verErr } = await supabase
    .from('course_versions').select('id').eq('course_id', oldCourse.id).eq('is_published', true).limit(1);
  if (verErr) throw verErr;
  if (!oldVersions?.length) {
    const { data: oldModules } = await supabase
      .from('course_modules').select('id').eq('course_id', oldCourse.id).order('order_index');
    const { data: oldLessons } = await supabase
      .from('course_lessons').select('id').eq('course_id', oldCourse.id).order('order_index');
    const { data: version, error: insErr } = await supabase
      .from('course_versions')
      .insert({ course_id: oldCourse.id, version_number: 1, label: 'v1 (frozen at v2 build, 2026-12-24)', is_published: true, published_at: new Date().toISOString() })
      .select('id').single();
    if (insErr) throw insErr;
    if (oldModules?.length)
      await supabase.from('course_version_modules').insert(oldModules.map((m) => ({ version_id: version.id, module_id: m.id })));
    if (oldLessons?.length)
      await supabase.from('course_version_lessons').insert(oldLessons.map((l) => ({ version_id: version.id, lesson_id: l.id })));
    console.log(`  froze old course ${oldCourse.slug} as published v1 (${oldModules?.length ?? 0} modules, ${oldLessons?.length ?? 0} lessons)`);
  }

  // 3. Insert the NEW course (program copied from the old course).
  const { data: newCourse, error: courseErr } = await supabase
    .from('courses')
    .insert({ slug: course.newSlug, title: course.title, program_id: oldCourse.program_id, status: 'draft', is_active: true })
    .select('id').single();
  if (courseErr) throw courseErr;

  // 4. Insert modules and lessons.
  const newLessonIds = new Map<string, string>();
  let order = 0;
  for (const [mi, mod] of course.modules.entries()) {
    const { data: newModule, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: mi })
      .select('id').single();
    if (modErr) throw modErr;
    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      const simulation = lesson.simulation
        ? resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId)
        : undefined;
      const { data: newLesson, error: lesErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: newModule.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
          order_index: order++,
          duration_minutes: lesson.durationMinutes,
          passing_score: lesson.quiz.passingScore,
          quiz_questions: lesson.quiz.questions.map((q) => ({
            question: q.prompt, options: q.choices, correct: q.answerIndex, explanation: q.rationale,
          })),
          key_terms: lesson.keyTerms,
          learning_objectives: lesson.objectives,
          hour_category: lesson.type === 'exam' || lesson.type === 'checkpoint' ? 'exam' : lesson.type === 'simulation' ? 'practical' : 'didactic',
          content_json: simulation ? { experience: { simulation } } : {}, // course_lessons.content_json is NOT NULL in the live schema
          is_published: true,
          status: 'published',
        })
        .select('id').single();
      if (lesErr) throw lesErr;
      newLessonIds.set(slug, newLesson.id);
    }
  }

  // 5. Insert the workbook and its sections, linked to the NEW lessons.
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
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'culinary-v2-20261224' })
    .select('id').single();
  if (wbErr) throw wbErr;
  for (const section of workbook.sections) {
    const { error: secErr } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: newWorkbook.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      lesson_id: newLessonIds.get(section.lessonSlug),
      // Production CHECK: prompts is a jsonb array of exactly 3 strings;
      // teaching + checklist remain in the package workbook.json.
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario],
    });
    if (secErr) throw secErr;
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

  // 6. Snapshot the NEW course as its published v1.
  const { data: newVersion, error: nvErr } = await supabase
    .from('course_versions')
    .insert({ course_id: newCourse.id, version_number: 1, label: 'v2 initial published version (2026-12-24)', is_published: true, published_at: new Date().toISOString() })
    .select('id').single();
  if (nvErr) throw nvErr;
  const { data: newModules } = await supabase.from('course_modules').select('id').eq('course_id', newCourse.id);
  if (newModules?.length)
    await supabase.from('course_version_modules').insert(newModules.map((m) => ({ version_id: newVersion.id, module_id: m.id })));
  await supabase.from('course_version_lessons').insert(
    [...newLessonIds.values()].map((id) => ({ version_id: newVersion.id, lesson_id: id })),
  );

  // 7. Summary.
  console.log('\nAPPLIED — Culinary v2 inserted.');
  console.log(`  new course id : ${newCourse.id} (${course.newSlug})`);
  console.log(`  lessons       : ${newLessonIds.size} inserted, ${totalMinutes} minutes total`);
  console.log(`  workbook      : ${newWorkbook.id} — ${workbook.sections.length} sections`);
  console.log('  old course and existing enrollments were not modified.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

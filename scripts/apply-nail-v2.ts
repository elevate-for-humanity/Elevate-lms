/**
 * scripts/apply-nail-v2.ts
 *
 * Applies the Nail Technician (Manicurist, RAPIDS 2090CB) v2 course package
 * from scripts/course-builder/v2/nail/ as a NEW course for students moving
 * forward only. The existing course (nail-technician-apprenticeship) is never
 * updated or deleted; if it has no published course_versions row yet, its
 * current state is frozen as a published v1 first (snapshot + module/lesson
 * links) so current enrollments keep exactly what they see.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package and prints
 * the plan only — no database connection is opened. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-nail-v2.ts           # dry-run plan
 *   pnpm tsx scripts/apply-nail-v2.ts --apply   # write
 */

import { config } from 'dotenv';
import fs from 'fs';
import path from 'path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/nail');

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
    prompts: unknown;
  }[];
}

function loadJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function loadPackage() {
  const course = loadJson<CourseFile>(path.join(PKG_DIR, 'course.json'));
  const lessons = new Map<string, LessonFile>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      lessons.set(slug, loadJson<LessonFile>(path.join(PKG_DIR, 'lessons', `${slug}.json`)));
    }
  }
  const workbook = loadJson<WorkbookFile>(path.join(PKG_DIR, 'workbook.json'));

  // Validation: module minutes must equal subjectHours x 60; total = requiredHours.
  let totalMinutes = 0;
  for (const mod of course.modules) {
    const sum = mod.lessonSlugs.reduce((acc, s) => acc + (lessons.get(s)?.durationMinutes ?? 0), 0);
    if (sum !== mod.subjectHours * 60) {
      throw new Error(`Module ${mod.slug}: lesson minutes ${sum} != ${mod.subjectHours * 60}`);
    }
    totalMinutes += sum;
  }
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Total minutes ${totalMinutes} != ${course.requiredHours * 60}`);
  }
  if (workbook.sections.length !== lessons.size) {
    throw new Error(`Workbook sections ${workbook.sections.length} != lessons ${lessons.size}`);
  }
  return { course, lessons, workbook, totalMinutes };
}

async function snapshotCourse(
  supabase: SupabaseClient,
  courseId: string,
  label: string,
): Promise<string> {
  const { data: modules, error: modErr } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', courseId);
  if (modErr) throw modErr;
  const { data: lessons, error: lesErr } = await supabase
    .from('course_lessons')
    .select('id')
    .eq('course_id', courseId);
  if (lesErr) throw lesErr;

  const { data: version, error: verErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: courseId,
      version_number: 1,
      label,
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (verErr) throw verErr;

  if (modules?.length) {
    const { error } = await supabase
      .from('course_version_modules')
      .insert(modules.map((m) => ({ version_id: version.id, module_id: m.id })));
    if (error) throw error;
  }
  if (lessons?.length) {
    const { error } = await supabase
      .from('course_version_lessons')
      .insert(lessons.map((l) => ({ version_id: version.id, lesson_id: l.id })));
    if (error) throw error;
  }
  return version.id as string;
}

async function main() {
  const { course, lessons, workbook, totalMinutes } = loadPackage();

  console.log('Nail Technician v2 — apply plan');
  console.log(`  package     : ${PKG_DIR}`);
  console.log(`  new course  : ${course.newSlug} — ${course.title}`);
  console.log(`  old course  : ${course.oldCourseSlugs.join(', ')} (frozen, never modified)`);
  console.log(`  modules     : ${course.modules.length}`);
  console.log(`  lessons     : ${lessons.size}`);
  console.log(`  total       : ${totalMinutes} minutes = ${totalMinutes / 60} hours (required ${course.requiredHours})`);
  console.log(`  workbook    : ${workbook.slug} — ${workbook.sections.length} sections`);
  for (const mod of course.modules) {
    console.log(`    - ${mod.title}: ${mod.subjectHours}h, ${mod.lessonSlugs.length} lessons`);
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

  // Refuse to overwrite an existing v2 course.
  const { data: existingNew } = await supabase
    .from('courses')
    .select('id')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existingNew) throw new Error(`Course ${course.newSlug} already exists (${existingNew.id}); refusing to re-apply.`);

  // 1–2. Resolve OLD course; freeze it as published v1 if it has no published version.
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);

  const { data: publishedVersions, error: pvErr } = await supabase
    .from('course_versions')
    .select('id')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true);
  if (pvErr) throw pvErr;
  if (!publishedVersions?.length) {
    const vid = await snapshotCourse(supabase, oldCourse.id, 'v1 — frozen pre-v2 (current students)');
    console.log(`  froze old course as published v1: ${vid}`);
  } else {
    console.log(`  old course already has ${publishedVersions.length} published version(s); no freeze needed`);
  }

  // 3. Insert NEW course (program_id copied from the old course).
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

  // 4. Modules + lessons.
  const newLessonIds = new Map<string, string>();
  let order = 0;
  for (const [mi, mod] of course.modules.entries()) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: mi })
      .select('id')
      .single();
    if (modErr) throw modErr;

    for (const slug of mod.lessonSlugs) {
      const les = lessons.get(slug)!;
      const { data: lesRow, error: lesErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: modRow.id,
          slug: les.slug,
          title: les.title,
          content: les.contentHtml,
          lesson_type: les.type === 'simulation' ? 'lab' : les.type,
          order_index: order++,
          duration_minutes: les.durationMinutes,
          passing_score: les.quiz.passingScore,
          quiz_questions: les.quiz.questions.map((q) => ({
            question: q.prompt,
            options: q.choices,
            correct: q.answerIndex,
            explanation: q.rationale,
          })),
          key_terms: les.keyTerms,
          learning_objectives: les.objectives,
          hour_category: les.type === 'exam' || les.type === 'checkpoint' ? 'exam' : les.type === 'simulation' ? 'practical' : 'didactic',
          content_json: les.simulation
            ? { experience: { simulation: resolveSimulation(les.simulation.simulator, les.simulation.simId) } }
            : {},
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lesErr) throw lesErr;
      newLessonIds.set(slug, lesRow.id as string);
    }
  }

  // 5. Workbook + sections (lesson_id points at the matching NEW lesson).
  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: oldCourse.program_id })
    .select('id')
    .single();
  if (wbErr) throw wbErr;

  for (const sec of workbook.sections) {
    const { error: secErr } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: wbRow.id,
      section_number: sec.sectionNumber,
      title: sec.title,
      unit: sec.unit,
      pdf_page: sec.pdfPage,
      lesson_id: newLessonIds.get(sec.lessonSlug),
      // SPEC workbook format: prompts object {explain, checklist, practice,
      // scenario}; the section teaching text rides inside the same JSON
      // payload because digital_workbook_sections has no teaching column.
      prompts: [(sec.prompts as any).explain, (sec.prompts as any).practice, (sec.prompts as any).scenario], // production CHECK: array of exactly 3 strings; teaching+checklist remain in workbook.json
    });
    if (secErr) throw secErr;
  }

  // 6. Snapshot the NEW course as its published v1.
  const newVersionId = await snapshotCourse(supabase, newCourse.id, 'v2 — 2026-12-24 build (2090CB, 19 competencies, 210 RTI hours)');

  // 7. Summary.
  console.log('\nAPPLIED — Nail Technician v2');
  console.log(`  new course id       : ${newCourse.id}`);
  console.log(`  lessons inserted    : ${newLessonIds.size}`);
  console.log(`  total minutes       : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook sections   : ${workbook.sections.length}`);
  console.log(`  new course version  : ${newVersionId}`);
  console.log('  old course rows     : untouched');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

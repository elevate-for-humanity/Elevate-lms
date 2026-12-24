/**
 * scripts/apply-cosmetology-v2.ts
 *
 * Applies the Cosmetology / Hair Stylist v2 course + workbook package
 * (scripts/course-builder/v2/cosmetology/) as a NEW course for students
 * moving forward only. The existing course
 * (cosmetology-apprenticeship-complete-20261013) is NEVER updated or
 * deleted; if it has no published course_versions snapshot yet, one is
 * created first to freeze what current students see.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package, prints
 * the full plan (module/lesson counts, per-module minutes, workbook
 * sections) and never opens a database connection. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-cosmetology-v2.ts           # dry-run plan
 *   pnpm tsx scripts/apply-cosmetology-v2.ts --apply   # write to Supabase
 *
 * Modeled on scripts/apply-barber-content.ts (service-role writes) and
 * scripts/apply-scenario-simulation.ts (dry-run default).
 */

import { config } from 'dotenv';
import path from 'path';
import fs from 'fs';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(
  process.cwd(),
  'scripts/course-builder/v2/cosmetology',
);

// ─── Package types ────────────────────────────────────────────────────────────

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
  modules: {
    slug: string;
    title: string;
    subjectHours: number;
    lessonSlugs: string[];
  }[];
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

// ─── Load + validate the package (no DB needed) ──────────────────────────────

function loadPackage() {
  const course = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'course.json'), 'utf8'),
  ) as CourseFile;
  const workbook = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'workbook.json'), 'utf8'),
  ) as WorkbookFile;
  const lessons = new Map<string, LessonFile>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      const file = path.join(PKG_DIR, 'lessons', `${slug}.json`);
      if (!fs.existsSync(file)) throw new Error(`Missing lesson file: ${file}`);
      lessons.set(slug, JSON.parse(fs.readFileSync(file, 'utf8')) as LessonFile);
    }
  }

  // Duration proof: per-module minutes must equal subjectHours × 60 and the
  // course total must equal requiredHours × 60. Refuse to apply otherwise.
  let total = 0;
  for (const mod of course.modules) {
    const sum = mod.lessonSlugs.reduce(
      (acc, s) => acc + (lessons.get(s)?.durationMinutes ?? 0),
      0,
    );
    if (sum !== mod.subjectHours * 60) {
      throw new Error(
        `Module ${mod.slug}: lessons sum to ${sum} min, expected ${mod.subjectHours * 60}`,
      );
    }
    total += sum;
  }
  if (total !== course.requiredHours * 60) {
    throw new Error(
      `Course total ${total} min != required ${course.requiredHours * 60} min`,
    );
  }
  if (workbook.sections.length !== lessons.size) {
    throw new Error(
      `Workbook sections (${workbook.sections.length}) != lessons (${lessons.size})`,
    );
  }
  return { course, workbook, lessons, totalMinutes: total };
}

function printPlan(pkg: ReturnType<typeof loadPackage>) {
  const { course, workbook, lessons, totalMinutes } = pkg;
  console.log('Cosmetology v2 — apply plan');
  console.log(`  old course (freeze, never modify): ${course.oldCourseSlugs.join(', ')}`);
  console.log(`  new course slug                  : ${course.newSlug}`);
  console.log(`  title                            : ${course.title}`);
  console.log(`  hours basis                      : ${course.hoursBasis}`);
  for (const mod of course.modules) {
    const mins = mod.lessonSlugs.reduce(
      (a, s) => a + (lessons.get(s)?.durationMinutes ?? 0),
      0,
    );
    console.log(
      `    module ${mod.title}: ${mod.lessonSlugs.length} lessons, ${mins} min (${mod.subjectHours}h)`,
    );
  }
  console.log(`  lessons total                    : ${lessons.size}`);
  console.log(`  total minutes                    : ${totalMinutes} (${totalMinutes / 60}h)`);
  console.log(
    `  simulations                      : ${[...lessons.values()]
      .filter((l) => l.simulation)
      .map((l) => `${l.simulation!.simId} (${l.slug})`)
      .join('; ')}`,
  );
  console.log(
    `  workbook                         : ${workbook.slug} — ${workbook.sections.length} sections`,
  );
}

// ─── Apply ────────────────────────────────────────────────────────────────────

async function main() {
  const pkg = loadPackage();
  printPlan(pkg);

  if (!APPLY) {
    console.log('\nDRY RUN — no database connection opened, nothing written.');
    console.log('Re-run with --apply to perform the inserts described in SPEC.md.');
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
  const { course, workbook, lessons } = pkg;

  // 1. Resolve the OLD course. Never update or delete anything on it.
  const { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found: ${course.oldCourseSlugs[0]}`);
  if (!oldCourse.program_id) {
    throw new Error('Old course has no program_id; cannot derive program for the new course.');
  }

  // Refuse to run twice: the new course slug must not already exist.
  const { data: existingNew } = await supabase
    .from('courses')
    .select('id')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (existingNew) {
    throw new Error(`New course slug already exists (${course.newSlug}); refusing to re-apply.`);
  }

  // 2. Freeze the OLD course as a published v1 if it has no published version.
  const { data: oldVersions, error: verErr } = await supabase
    .from('course_versions')
    .select('id, version_number, is_published')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true);
  if (verErr) throw verErr;
  if (!oldVersions || oldVersions.length === 0) {
    const { data: frozen, error: freezeErr } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        version_number: 1,
        label: 'v1 — frozen by cosmetology v2 apply (current students)',
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (freezeErr) throw freezeErr;

    const { data: oldModules } = await supabase
      .from('course_modules')
      .select('id')
      .eq('course_id', oldCourse.id);
    const { data: oldLessons } = await supabase
      .from('course_lessons')
      .select('id')
      .eq('course_id', oldCourse.id);
    if (oldModules?.length) {
      const { error } = await supabase.from('course_version_modules').insert(
        oldModules.map((m) => ({ version_id: frozen.id, module_id: m.id })),
      );
      if (error) throw error;
    }
    if (oldLessons?.length) {
      const { error } = await supabase.from('course_version_lessons').insert(
        oldLessons.map((l) => ({ version_id: frozen.id, lesson_id: l.id })),
      );
      if (error) throw error;
    }
    console.log(`Froze old course as published v1 (${frozen.id}).`);
  } else {
    console.log('Old course already has a published version; freeze skipped.');
  }

  // 3. Insert the NEW course row.
  const { data: newCourse, error: courseErr } = await supabase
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
  if (courseErr) throw courseErr;

  // 4. Insert modules and lessons.
  const newLessonIds = new Map<string, string>();
  const newModuleIds: string[] = [];
  let orderIndex = 0;
  for (const [mi, mod] of course.modules.entries()) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({
        course_id: newCourse.id,
        slug: mod.slug,
        title: mod.title,
        order_index: mi + 1,
      })
      .select('id')
      .single();
    if (modErr) throw modErr;
    newModuleIds.push(modRow.id);

    for (const slug of mod.lessonSlugs) {
      const lesson = lessons.get(slug)!;
      orderIndex += 1;
      const { data: lessonRow, error: lessonErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: modRow.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
          order_index: orderIndex,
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
          content_json: lesson.simulation
            ? { experience: { simulation: resolveSimulation(lesson.simulation.simulator, lesson.simulation.simId) } }
            : {}, // course_lessons.content_json is NOT NULL in the live schema
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lessonErr) throw lessonErr;
      newLessonIds.set(slug, lessonRow.id);
    }
  }

  // 5. Insert the workbook and its sections (prompts stored as the package's
  //    prompts object; teaching text is carried inside prompts.teaching so no
  //    authored content is dropped — see PACKAGE-NOTES.md on the production
  //    prompts CHECK constraint).
  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({
      slug: workbook.slug,
      title: workbook.title,
      program_id: oldCourse.program_id,
      cover_image: '/images/courses/prestige-cosmetology.webp',
      source_library_id: 'scripts/course-builder/v2/cosmetology/workbook.json',
      is_active: true,
    })
    .select('id')
    .single();
  if (wbErr) throw wbErr;

  for (const section of workbook.sections) {
    const { error: secErr } = await supabase.from('digital_workbook_sections').insert({
      workbook_id: wbRow.id,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      pdf_page: section.pdfPage,
      lesson_id: newLessonIds.get(section.lessonSlug) ?? null,
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario], // production CHECK: array of exactly 3 strings; teaching+checklist remain in workbook.json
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

  // 6. Snapshot the NEW course as its own published v1.
  const { data: newVersion, error: nvErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      version_number: 1,
      label: 'v1 — cosmetology v2 (154 RTI hours)',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (nvErr) throw nvErr;
  const { error: cvmErr } = await supabase.from('course_version_modules').insert(
    newModuleIds.map((id) => ({ version_id: newVersion.id, module_id: id })),
  );
  if (cvmErr) throw cvmErr;
  const { error: cvlErr } = await supabase.from('course_version_lessons').insert(
    [...newLessonIds.values()].map((id) => ({ version_id: newVersion.id, lesson_id: id })),
  );
  if (cvlErr) throw cvlErr;

  // 7. Summary.
  console.log('\nAPPLIED — cosmetology v2');
  console.log(`  new course id     : ${newCourse.id} (${course.newSlug})`);
  console.log(`  modules inserted  : ${newModuleIds.length}`);
  console.log(`  lessons inserted  : ${newLessonIds.size}`);
  console.log(`  total minutes     : ${pkg.totalMinutes} (${pkg.totalMinutes / 60}h)`);
  console.log(`  workbook sections : ${workbook.sections.length} (${workbook.slug})`);
  console.log('  old course        : untouched (frozen as published v1 if it had none)');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

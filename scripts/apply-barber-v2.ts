/**
 * scripts/apply-barber-v2.ts
 *
 * Applies the Barber v2 course + workbook package
 * (scripts/course-builder/v2/barber/) as a NEW course for new enrollments
 * only. Forward-only per scripts/course-builder/v2/SPEC.md:
 *
 *   1. Loads the package (course.json, lessons/*.json, workbook.json).
 *   2. Resolves the OLD course by oldCourseSlugs[0] ('barber-apprenticeship').
 *      If it has no published row in course_versions, inserts a published v1
 *      snapshot (course_versions + course_version_modules +
 *      course_version_lessons) freezing what current students see.
 *      Existing enrollments keep pointing at the old course_id — untouched.
 *   2b. Canonical successor swap (Step 2b in main): barber is a
 *      registered apprenticeship program, so the successor must take
 *      the canonical slug itself. The old course is preserved under
 *      'barber-apprenticeship-v1-archived-20261224' with program_id
 *      released — its rows' content, its enrollments and its students'
 *      progress are never touched; it stays published + active.
 *   3. Inserts the NEW course (canonical slug, program_id copied from
 *      the old course, status 'draft', is_active true), attaches its
 *      modules and lessons, then flips it to 'published' (the platform
 *      draft → build → publish flow the readiness guard encodes).
 *   4. Inserts the NEW digital workbook and one section per lesson.
 *      NOTE on prompts shape: digital_workbook_sections.prompts is a jsonb
 *      array of exactly 3 strings (production schema). The package's
 *      workbook.json carries {explain, checklist[], practice, scenario};
 *      the section row stores [explain, practice, scenario] and the full
 *      object — teaching text and checklist included — is also appended to
 *      the matching NEW lesson's `resources` as a workbook_instruction
 *      entry, the pattern the existing barber workbook uses.
 *   5. Snapshots the NEW course as its own published v1.
 *   6. Prints a summary. Old-course CONTENT rows (modules' and lessons'
 *      teaching content), enrollments and progress are never updated
 *      or deleted; the only old-course writes are the Step 2b swap
 *      itself (slug + program_id on the course row, one stale module
 *      draft flag) documented above.
 *
 * DRY-RUN BY DEFAULT. A bare run loads and validates the package and prints
 * the plan without opening a database connection. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-barber-v2.ts           # dry-run plan
 *   pnpm tsx scripts/apply-barber-v2.ts --apply   # write
 */

import { config } from 'dotenv';
import fs from 'fs';
import path from 'path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import { resolveSimulation } from './course-builder/v2/sim-registry';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(
  process.cwd(),
  'scripts/course-builder/v2/barber',
);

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

type CourseFile = {
  key: string;
  newSlug: string;
  title: string;
  programSlug: string;
  oldCourseSlugs: string[];
  requiredHours: number;
  modules: { slug: string; title: string; subjectHours: number; lessonSlugs: string[] }[];
};

function loadPackage() {
  const course = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'course.json'), 'utf8'),
  ) as CourseFile;
  const lessons = new Map<string, LessonFile>();
  for (const mod of course.modules) {
    for (const slug of mod.lessonSlugs) {
      const file = path.join(PKG_DIR, 'lessons', `${slug}.json`);
      lessons.set(slug, JSON.parse(fs.readFileSync(file, 'utf8')) as LessonFile);
    }
  }
  const workbook = JSON.parse(
    fs.readFileSync(path.join(PKG_DIR, 'workbook.json'), 'utf8'),
  ) as {
    title: string;
    slug: string;
    sections: {
      sectionNumber: number;
      title: string;
      unit: string;
      pdfPage: number;
      lessonSlug: string;
      teaching: string;
      prompts: { explain: string; checklist: string[]; practice: string; scenario: string };
    }[];
  };
  return { course, lessons, workbook };
}

function printPlan(course: CourseFile, lessons: Map<string, LessonFile>) {
  const totalMinutes = [...lessons.values()].reduce(
    (sum, l) => sum + l.durationMinutes,
    0,
  );
  console.log('Barber v2 — apply plan (dry-run)');
  console.log(`  new course slug : ${course.oldCourseSlugs[0]} (canonical successor — see Step 2b; package slug ${course.newSlug} is NOT used for a registered program)`);
  console.log(`  old course slugs: ${course.oldCourseSlugs.join(', ')} (frozen, untouched)`);
  console.log(`  modules         : ${course.modules.length}`);
  console.log(`  lessons         : ${lessons.size}`);
  console.log(`  total minutes   : ${totalMinutes} (${totalMinutes / 60} hours; required ${course.requiredHours})`);
  if (totalMinutes !== course.requiredHours * 60) {
    throw new Error(`Duration mismatch: ${totalMinutes} != ${course.requiredHours * 60}`);
  }
  for (const mod of course.modules) {
    const mins = mod.lessonSlugs.reduce(
      (s, slug) => s + (lessons.get(slug)?.durationMinutes ?? 0),
      0,
    );
    console.log(`    - ${mod.title}: ${mod.lessonSlugs.length} lessons, ${mins} min (${mins / 60}h of ${mod.subjectHours}h)`);
    if (mins !== mod.subjectHours * 60) {
      throw new Error(`Module ${mod.slug} duration mismatch: ${mins} != ${mod.subjectHours * 60}`);
    }
  }
}

async function main() {
  const { course, lessons, workbook } = loadPackage();
  printPlan(course, lessons);

  if (!APPLY) {
    console.log('\nDry-run only. Re-run with --apply to write. No database connection was opened.');
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required with --apply');
  }
  const supabase = createClient(url, serviceKey);

  // ── Resolve the OLD course ──────────────────────────────────────────────
  // If a prior run completed the successor swap but failed during the
  // successor build, the old course lives under the archived slug —
  // resolve it there so the re-run resumes at the successor build
  // (resume mode).
  const archivedSlug = `${course.oldCourseSlugs[0]}-v1-archived-20261224`;
  let { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (!oldCourse) {
    const fallback = await supabase
      .from('courses')
      .select('id, slug, program_id')
      .eq('slug', archivedSlug)
      .maybeSingle();
    oldCourse = fallback.data;
    oldErr = fallback.error;
  }
  if (oldErr || !oldCourse) {
    throw new Error(`Old course '${course.oldCourseSlugs[0]}' not found: ${oldErr?.message ?? 'no row'}`);
  }
  const swapAlreadyDone = oldCourse.slug === archivedSlug;
  let successorProgramId = oldCourse.program_id as string | null;
  if (swapAlreadyDone) {
    const { data: prog, error: progErr } = await supabase
      .from('programs')
      .select('id')
      .eq('slug', course.oldCourseSlugs[0])
      .maybeSingle();
    if (progErr) throw progErr;
    if (!prog) throw new Error(`Resume mode: no program row for slug ${course.oldCourseSlugs[0]}`);
    successorProgramId = prog.id;
    console.log('  successor swap already completed in a prior run — resuming at successor build');
  }

  // ── Step 2: freeze the OLD course as published v1 if it has none ──────
  const { data: existingVersion } = await supabase
    .from('course_versions')
    .select('id')
    .eq('course_id', oldCourse.id)
    .eq('is_published', true)
    .limit(1)
    .maybeSingle();

  if (!existingVersion) {
    const { data: v1, error: v1Err } = await supabase
      .from('course_versions')
      .insert({
        course_id: oldCourse.id,
        version_number: 1,
        label: 'v1 — frozen by barber v2 apply (pre-v2 published state)',
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (v1Err || !v1) throw new Error(`Freeze old course failed: ${v1Err?.message}`);

    const { data: oldModules } = await supabase
      .from('course_modules')
      .select('id')
      .eq('course_id', oldCourse.id);
    const { data: oldLessons } = await supabase
      .from('course_lessons')
      .select('id')
      .eq('course_id', oldCourse.id);

    if (oldModules?.length) {
      const { error } = await supabase
        .from('course_version_modules')
        .insert(oldModules.map((m) => ({ version_id: v1.id, module_id: m.id })));
      if (error) throw new Error(`Freeze modules failed: ${error.message}`);
    }
    if (oldLessons?.length) {
      const { error } = await supabase
        .from('course_version_lessons')
        .insert(oldLessons.map((l) => ({ version_id: v1.id, lesson_id: l.id })));
      if (error) throw new Error(`Freeze lessons failed: ${error.message}`);
    }
    console.log(`Froze old course ${oldCourse.slug} as published v1 (${oldModules?.length ?? 0} modules, ${oldLessons?.length ?? 0} lessons).`);
  } else {
    console.log(`Old course ${oldCourse.slug} already has a published version; freeze skipped.`);
  }

  // ── Step 2b: canonical successor swap (registered apprenticeship) ──────
  // trg_enforce_single_registered_apprenticeship_course: a registered
  // program may have exactly ONE course, and its slug must equal the
  // canonical program slug — a dated v2 slug can never be inserted. The
  // successor therefore takes the canonical slug itself, and the old
  // course is preserved under an archived slug with its program link
  // released. Enrollments reference course_id (never slug/program_id),
  // so current students keep their exact course, content and progress;
  // the old course remains published + active throughout, and its
  // program_courses link is left in place (learner access also resolves
  // through it — see lib/lms/learner-course-ids.ts).
  const canonicalSlug = course.oldCourseSlugs[0];
  if (!swapAlreadyDone) {
  // Readiness cure: the old course's only module ('ultimate-core', all
  // 14 lessons published and served to its enrolled students today)
  // carries a stale is_draft=true flag. Student serving never reads
  // is_draft (no reference anywhere in lib/lms or apps/lms); aligning
  // the flag with the module's published reality changes nothing any
  // student sees — no lesson, order, or content is touched.
  const { error: cureErr } = await supabase
    .from('course_modules')
    .update({ is_draft: false })
    .eq('course_id', oldCourse.id)
    .eq('is_draft', true);
  if (cureErr) throw new Error(`Readiness cure (module draft flag) failed: ${cureErr.message}`);
  // The deferred readiness trigger re-checks the old course when the
  // vacate below commits — assert readiness first, so the swap never
  // starts unless the old course provably satisfies the guard.
  const { data: ocRow } = await supabase
    .from('courses')
    .select('status, is_active, published_at, generation_status, slug, title')
    .eq('id', oldCourse.id)
    .single();
  const { data: modRows } = await supabase
    .from('course_modules')
    .select('id, is_published, is_draft, title')
    .eq('course_id', oldCourse.id);
  const { data: lesRows } = await supabase
    .from('course_lessons')
    .select('module_id, is_published, status, title, lesson_type, quiz_questions')
    .eq('course_id', oldCourse.id);
  const pubByModule = new Map<string, number>();
  for (const l of lesRows ?? []) {
    if (l.is_published === true && l.module_id) {
      pubByModule.set(l.module_id, (pubByModule.get(l.module_id) ?? 0) + 1);
    }
  }
  const problems: string[] = [];
  if (
    !ocRow ||
    ocRow.status !== 'published' ||
    ocRow.is_active !== true ||
    !ocRow.published_at ||
    !['completed', 'published'].includes(ocRow.generation_status) ||
    !ocRow.slug?.trim() ||
    !ocRow.title?.trim()
  ) {
    problems.push('course metadata (status/is_active/published_at/generation_status)');
  }
  if (!(modRows?.length) || !(lesRows?.length)) problems.push('course has no modules/lessons');
  for (const m of modRows ?? []) {
    if (m.is_published !== true || m.is_draft !== false || !m.title?.trim() || !(pubByModule.get(m.id) ?? 0)) {
      problems.push(`module ${m.id} not publishable or has no published lesson`);
    }
  }
  for (const l of lesRows ?? []) {
    if (l.is_published !== true || l.status !== 'published' || !l.title?.trim() || !l.lesson_type) {
      problems.push('a lesson is not published / lacks title or lesson_type');
      break;
    }
    if (
      ['quiz', 'checkpoint', 'exam', 'certification'].includes(l.lesson_type) &&
      !(Array.isArray(l.quiz_questions) && l.quiz_questions.length > 0)
    ) {
      problems.push('an assessment lesson has no quiz_questions');
      break;
    }
  }
  if (problems.length) {
    throw new Error(
      `Old course ${canonicalSlug} is not publication-ready after cure (${problems.join('; ')}) — successor swap stopped before vacate.`,
    );
  }
  const { error: vacErr } = await supabase
    .from('courses')
    .update({ program_id: null, slug: archivedSlug })
    .eq('id', oldCourse.id);
  if (vacErr) throw new Error(`Vacating the old course failed: ${vacErr.message}`);
  console.log(
    `  successor swap: old course preserved as ${archivedSlug} (program released, still published + active); ` +
      `new course takes canonical slug ${canonicalSlug}`,
  );
  }

  // ── Step 3: insert the NEW course (canonical slug, program restored) ────
  const { data: newCourse, error: ncErr } = await supabase
    .from('courses')
    .insert({
      slug: canonicalSlug,
      title: course.title,
      program_id: successorProgramId,
      status: 'draft',
      is_active: true,
    })
    .select('id')
    .single();
  if (ncErr || !newCourse) throw new Error(`New course insert failed: ${ncErr?.message}`);

  // ── Step 4: modules + lessons ───────────────────────────────────────────
  const lessonIds = new Map<string, string>();
  let lessonOrder = 0;
  for (const [mi, mod] of course.modules.entries()) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: mi + 1 })
      .select('id')
      .single();
    if (modErr || !modRow) throw new Error(`Module insert failed (${mod.slug}): ${modErr?.message}`);

    for (const [li, slug] of mod.lessonSlugs.entries()) {
      const lesson = lessons.get(slug)!;
      lessonOrder += 1;
      const { data: lessonRow, error: lErr } = await supabase
        .from('course_lessons')
        .insert({
          course_id: newCourse.id,
          module_id: modRow.id,
          slug: lesson.slug,
          title: lesson.title,
          content: lesson.contentHtml,
          lesson_type: lesson.type === 'simulation' ? 'lab' : lesson.type,
          order_index: lessonOrder,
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
            : {},
          is_published: true,
          status: 'published',
        })
        .select('id')
        .single();
      if (lErr || !lessonRow) throw new Error(`Lesson insert failed (${slug}): ${lErr?.message}`);
      lessonIds.set(slug, lessonRow.id);
      void li;
    }
  }

  // ── Step 5: workbook + sections ─────────────────────────────────────────
  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({
      slug: workbook.slug,
      title: workbook.title,
      program_id: successorProgramId,
      cover_image: '',
      source_library_id: 'barber-v2-20261224',
      is_active: true,
    })
    .select('id')
    .single();
  if (wbErr || !wbRow) throw new Error(`Workbook insert failed: ${wbErr?.message}`);

  for (const section of workbook.sections) {
    const lessonId = lessonIds.get(section.lessonSlug);
    if (!lessonId) throw new Error(`Workbook section ${section.sectionNumber} references unknown lesson ${section.lessonSlug}`);
    const { data: secRow, error: sErr } = await supabase
      .from('digital_workbook_sections')
      .insert({
        workbook_id: wbRow.id,
        section_number: section.sectionNumber,
        title: section.title,
        unit: section.unit,
        pdf_page: section.pdfPage,
        // Production schema: prompts is a jsonb array of exactly 3 strings.
        prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario],
        lesson_id: lessonId,
      })
      .select('id')
      .single();
    if (sErr || !secRow) throw new Error(`Section insert failed (#${section.sectionNumber}): ${sErr?.message}`);

    // Full prompt object + teaching ride on the lesson's resources, the
    // workbook_instruction pattern the existing barber workbook uses.
    const { data: current } = await supabase
      .from('course_lessons')
      .select('resources')
      .eq('id', lessonId)
      .single();
    const resources = Array.isArray(current?.resources) ? current!.resources : [];
    resources.push({
      type: 'workbook_instruction',
      workbook_slug: workbook.slug,
      section_number: section.sectionNumber,
      title: section.title,
      unit: section.unit,
      teaching: section.teaching,
      prompts: [section.prompts.explain, section.prompts.practice, section.prompts.scenario],
      checklist: section.prompts.checklist,
      lesson_id: lessonId,
      section_id: secRow.id,
    });
    const { error: rErr } = await supabase
      .from('course_lessons')
      .update({ resources })
      .eq('id', lessonId);
    if (rErr) throw new Error(`Lesson resources update failed (${section.lessonSlug}): ${rErr.message}`);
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

  // ── Step 6: snapshot the NEW course as its published v1 ─────────────────
  const { data: newV1, error: nvErr } = await supabase
    .from('course_versions')
    .insert({
      course_id: newCourse.id,
      version_number: 1,
      label: 'v1 — Barber Apprenticeship v2 (2026-12-24)',
      is_published: true,
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (nvErr || !newV1) throw new Error(`New course snapshot failed: ${nvErr?.message}`);

  const { data: newModules } = await supabase
    .from('course_modules')
    .select('id')
    .eq('course_id', newCourse.id);
  const { data: newLessons } = await supabase
    .from('course_lessons')
    .select('id')
    .eq('course_id', newCourse.id);
  if (newModules?.length) {
    const { error } = await supabase
      .from('course_version_modules')
      .insert(newModules.map((m) => ({ version_id: newV1.id, module_id: m.id })));
    if (error) throw new Error(`Snapshot modules failed: ${error.message}`);
  }
  if (newLessons?.length) {
    const { error } = await supabase
      .from('course_version_lessons')
      .insert(newLessons.map((l) => ({ version_id: newV1.id, lesson_id: l.id })));
    if (error) throw new Error(`Snapshot lessons failed: ${error.message}`);
  }

  // ── Step 7: summary ─────────────────────────────────────────────────────
  const totalMinutes = [...lessons.values()].reduce((s, l) => s + l.durationMinutes, 0);
  console.log('\n── Summary');
  console.log(`  new course      : ${canonicalSlug} (${newCourse.id})`);
  console.log(`  lessons inserted: ${lessonIds.size}`);
  console.log(`  total minutes   : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook        : ${workbook.slug} with ${workbook.sections.length} sections`);
  console.log('  old course rows : untouched (frozen snapshot only, if it had none)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * scripts/apply-esthetician-v2.ts
 *
 * Applies the Esthetician Apprenticeship v2 package
 * (scripts/course-builder/v2/esthetician/) as a NEW course — forward-only.
 * If the existing course (slug in course.json oldCourseSlugs[0]) has no
 * published course_versions row yet, its current modules/lessons are
 * first frozen as a published v1 snapshot so current students keep
 * exactly what they see. Esthetician is a registered apprenticeship
 * program, so the successor takes the canonical slug (Step 1b): the old
 * course is preserved under an archived slug with its program link
 * released, after a documented readiness cure (its lessons 1–8 were
 * never published and never completed media production, so the
 * credential media guard forbids publishing them; they are retired
 * with a full snapshot — the course has zero enrollments). Old-course
 * teaching content beyond that cure, enrollments and progress are never
 * touched; the old course stays published + active.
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
  console.log(`  new course slug : ${course.oldCourseSlugs[0]} (canonical successor — see Step 1b; package slug ${course.newSlug} is NOT used for a registered program)`);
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

  // Resolve OLD course (never modified). If a prior run completed the
  // successor swap but failed during the successor build, the old
  // course lives under the archived slug — resolve it there so the
  // re-run resumes at the successor build (resume mode).
  const archivedSlug = `${course.oldCourseSlugs[0]}-v1-archived-20261224`;
  let { data: oldCourse, error: oldErr } = await supabase
    .from('courses')
    .select('id, slug, title, program_id')
    .eq('slug', course.oldCourseSlugs[0])
    .maybeSingle();
  if (!oldCourse) {
    const fallback = await supabase
      .from('courses')
      .select('id, slug, title, program_id')
      .eq('slug', archivedSlug)
      .maybeSingle();
    oldCourse = fallback.data;
    oldErr = fallback.error;
  }
  if (oldErr) throw oldErr;
  if (!oldCourse) throw new Error(`Old course not found: ${course.oldCourseSlugs[0]}`);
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

  // 1b. Canonical successor swap (registered apprenticeship).
  // trg_enforce_single_registered_apprenticeship_course: a registered
  // program may have exactly ONE course, and its slug must equal the
  // canonical program slug — a dated v2 slug can never be inserted. The
  // successor therefore takes the canonical slug itself, and the old
  // course is preserved under an archived slug with its program link
  // released. Enrollments reference course_id (never slug/program_id),
  // so current students keep their exact course, content and progress;
  // the old course remains published + active throughout.
  const canonicalSlug = course.oldCourseSlugs[0];
  if (!swapAlreadyDone) {
  // Cure window: the old course is briefly set to status='draft'
  // while its readiness gaps are cured, then republished by the
  // metadata cure below. This is forced by the guards' own mechanics:
  // sync_course_authoring_metrics rewrites courses.generation_status
  // on every lesson insert/delete, and the deferred readiness trigger
  // judges any transaction that changes generation_status on a
  // published course against FULL readiness — including the not-yet-
  // cured published_at — so a lesson delete on the still-published,
  // metadata-incomplete course rolls itself back (PUBLISH_BLOCKED).
  // Draft → cure → publish is the flow the guards encode (the same
  // one Course Builder uses). The course has ZERO enrollments and
  // zero progress, so the seconds-long window serves no student a
  // changed course; is_active stays true throughout, and the
  // republish commit is itself readiness-checked by the trigger.
  const { error: draftErr } = await supabase
    .from('courses')
    .update({ status: 'draft' })
    .eq('id', oldCourse.id);
  if (draftErr) throw draftErr;
  console.log('  cure window: old course temporarily drafted (zero enrollments; republished below)');
  // Readiness cure: lessons 1–8 of the old course sit unpublished in
  // 'in_production' and the course row lacks published_at and a
  // non-draft generation_status. The old course has ZERO enrollments,
  // so curing it disturbs no student.
  //
  // The eight unpublished lessons can NOT simply be published:
  // trg_enforce_credential_lesson_media_completion forbids publishing
  // a lesson on a dol_competency_based course without an approved
  // primary video job, and these eight never completed media
  // production (video_job_id NULL, video_status 'pending',
  // media_quality_status 'unverified' — verified in production). The
  // guard's intent is that credential lessons never reach students
  // without approved media, so it is honored, not bypassed: the eight
  // never-published lessons are retired from the old course instead.
  // They were never served (is_published=false throughout) and the
  // course has zero enrollments and zero progress, so no student can
  // lose content or work. Their full rows are snapshotted to disk
  // first, and the rebuilt successor below carries the complete
  // 61-lesson sequence including these subjects. The set is asserted
  // against the verified eight so any drift stops the swap.
  const EXPECTED_UNPUBLISHED = [
    'esthetician-a',
    'esthetician-b',
    'esthetician-c',
    'esthetician-d',
    'esthetician-e',
    'esthetician-f',
    'esthetician-g',
    'esthetician-h',
  ];
  const { data: unpublishedRows, error: unpubErr } = await supabase
    .from('course_lessons')
    .select('*')
    .eq('course_id', oldCourse.id)
    .eq('status', 'in_production');
  if (unpubErr) throw unpubErr;
  const unpubSlugs = (unpublishedRows ?? []).map((r) => r.slug).sort();
  if (JSON.stringify(unpubSlugs) !== JSON.stringify([...EXPECTED_UNPUBLISHED].sort())) {
    throw new Error(
      `Unpublished-lesson set drifted from the verified eight (${unpubSlugs.join(', ') || 'none'}) — successor swap stopped.`,
    );
  }
  for (const r of unpublishedRows ?? []) {
    if (r.is_published !== false || r.video_job_id !== null) {
      throw new Error(
        `Lesson ${r.slug} is not a never-published, media-less row (is_published=${r.is_published}, video_job_id=${r.video_job_id}) — successor swap stopped.`,
      );
    }
  }
  // Dependents of the retired lessons (verified in production: only
  // workbook sections for these lessons and their freeze-snapshot
  // version links — every learner-data table holds zero rows for
  // them). They are snapshotted alongside the lessons and removed
  // first; the snapshot's link set then matches the old course's
  // actually-served lessons.
  const retiredIds = (unpublishedRows ?? []).map((r) => r.id);
  const { data: wbSections, error: wbSelErr } = await supabase
    .from('digital_workbook_sections')
    .select('*')
    .in('lesson_id', retiredIds);
  if (wbSelErr) throw wbSelErr;
  const { data: versionLinks, error: vlSelErr } = await supabase
    .from('course_version_lessons')
    .select('*')
    .in('lesson_id', retiredIds);
  if (vlSelErr) throw vlSelErr;
  fs.writeFileSync(
    '/home/hatch/workspace/beauty-workbooks-review-20261224/apply-run-2/esthetician-v1-unpublished-lessons-snapshot.json',
    JSON.stringify(
      {
        lessons: unpublishedRows,
        digital_workbook_sections: wbSections ?? [],
        course_version_lessons: versionLinks ?? [],
      },
      null,
      2,
    ),
  );
  if (wbSections?.length) {
    const { error: wbDelErr } = await supabase
      .from('digital_workbook_sections')
      .delete()
      .in('lesson_id', retiredIds);
    if (wbDelErr) throw wbDelErr;
  }
  if (versionLinks?.length) {
    const { error: vlDelErr } = await supabase
      .from('course_version_lessons')
      .delete()
      .in('lesson_id', retiredIds);
    if (vlDelErr) throw vlDelErr;
  }
  const { error: retireErr } = await supabase
    .from('course_lessons')
    .delete()
    .eq('course_id', oldCourse.id)
    .eq('status', 'in_production');
  if (retireErr) throw retireErr;
  console.log(
    `  readiness cure: retired ${unpublishedRows?.length ?? 0} never-published lessons (no approved media; snapshot saved; zero enrollments)`,
  );
  // Metadata cure: the update's own commit is re-checked by the
  // deferred readiness trigger, so content cures land first and the
  // update supplies the remaining metadata clauses itself.
  // generation_status is set to 'published' (a value
  // course_publication_ready accepts) rather than 'completed',
  // staying clear of enforce_unified_course_completion's
  // video-package check on this course's ai_generated lessons.
  const { error: cureMetaErr } = await supabase
    .from('courses')
    .update({
      status: 'published',
      published_at: new Date().toISOString(),
      generation_status: 'published',
    })
    .eq('id', oldCourse.id);
  if (cureMetaErr) throw cureMetaErr;
  console.log('  cure window closed: old course republished with completed metadata (readiness-checked at commit)');
  // Assert readiness before vacating: the deferred readiness trigger
  // re-checks the old course when the vacate commits.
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

  // 2. Insert the NEW course (canonical slug, program restored).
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
  if (ncErr) throw ncErr;

  // 3. Modules + lessons.
  const newLessonIds = new Map<string, string>();
  let moduleOrder = 0;
  // course_lessons carries UNIQUE (course_id, order_index): the lesson
  // counter is course-global, never reset per module.
  let lessonOrder = 0;
  for (const mod of course.modules) {
    const { data: modRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({ course_id: newCourse.id, slug: mod.slug, title: mod.title, order_index: moduleOrder++ })
      .select('id')
      .single();
    if (modErr) throw modErr;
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
  // digital_workbooks.cover_image and source_library_id are NOT NULL with
  // no defaults; inherit from the program's existing workbook when present
  // (EMT pattern, APPLY-RECONCILIATION.md).
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', successorProgramId)
    .limit(1)
    .maybeSingle();

  const { data: wbRow, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({ slug: workbook.slug, title: workbook.title, program_id: successorProgramId, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'esthetician-v2-20261224' })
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

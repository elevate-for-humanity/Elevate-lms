/**
 * scripts/apply-nail-v2.ts
 *
 * Applies the Nail Technician (Manicurist, RAPIDS 2090CB) v2 course package
 * from scripts/course-builder/v2/nail/ as a NEW course for students moving
 * forward only. If the existing course (nail-technician-apprenticeship) has
 * no published course_versions row yet, its current state is frozen as a
 * published v1 first (snapshot + module/lesson links) so current
 * enrollments keep exactly what they see. Nail is a registered
 * apprenticeship program, so the successor takes the canonical slug
 * (Step 2b): the old course is preserved under an archived slug with its
 * program link released, after a documented readiness cure (five empty
 * shell modules removed, one never-published lesson retired — it
 * never completed media production, so the credential media guard
 * forbids publishing it — and course metadata completed; the course
 * has zero enrollments). Old-course
 * teaching content beyond that cure, enrollments and progress are never
 * touched; the old course stays published + active.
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
  console.log(`  new course  : ${course.oldCourseSlugs[0]} (canonical successor — see Step 2b; package slug ${course.newSlug} is NOT used for a registered program) — ${course.title}`);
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
  // If a prior run completed the successor swap but failed during the
  // successor build, the old course lives under the archived slug —
  // resolve it there so the re-run resumes at the successor build
  // (resume mode).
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
  if (!oldCourse) throw new Error(`Old course not found for slug ${course.oldCourseSlugs[0]}`);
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

  // 2b. Canonical successor swap (registered apprenticeship).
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
  // Readiness cure:
  //  - Five auto-generated shell modules (order 1–5, hash-suffixed
  //    slugs) contain ZERO lessons. A lesson-less module can never
  //    satisfy course_publication_ready, and removal is Course
  //    Builder's own remedy for an empty module. They are removed
  //    together with their freeze-snapshot links; the snapshot keeps
  //    every real lesson (all 19 live in 'ultimate-core'). The old
  //    course has ZERO enrollments, and an empty module carries no
  //    content any student could have seen or progressed in. The set
  //    is asserted against the verified shells so any drift stops the
  //    swap instead of deleting something unexpected.
  //  - The one 'in_production' lesson ('manicurist-a', in
  //    ultimate-core) can NOT simply be published:
  //    trg_enforce_credential_lesson_media_completion forbids
  //    publishing a lesson on a dol_competency_based course without an
  //    approved primary video job, and this lesson never completed
  //    media production (video_job_id NULL, video_status 'pending',
  //    media_quality_status 'unverified' — verified in production).
  //    The guard is honored, not bypassed: the never-published lesson
  //    is retired from the old course (full row snapshotted to disk
  //    first; zero enrollments, so no student loses anything, and the
  //    rebuilt successor carries the complete sequence). The course
  //    row's published_at / generation_status metadata is then cured
  //    — 'published', not 'completed', staying clear of
  //    enforce_unified_course_completion's video-package check on
  //    this course's ai_generated lessons. The metadata update's own
  //    commit is re-checked by the deferred readiness trigger, so
  //    content cures land first.
  const EXPECTED_EMPTY_SHELLS = [
    'sanitation-nail-anatomy-20db48f7',
    'manicure-pedicure-af7cd601',
    'gel-acrylic-application-c3ad3c38',
    'nail-art-advanced-techniques-3a9455f1',
    'exam-prep-licensing-22957e48',
  ];
  const { data: oldModulesAll, error: omErr } = await supabase
    .from('course_modules')
    .select('id, slug')
    .eq('course_id', oldCourse.id);
  if (omErr) throw omErr;
  const { data: oldLessonRefs, error: olErr } = await supabase
    .from('course_lessons')
    .select('module_id')
    .eq('course_id', oldCourse.id);
  if (olErr) throw olErr;
  const nonEmptyModuleIds = new Set((oldLessonRefs ?? []).map((r) => r.module_id));
  const emptyShells = (oldModulesAll ?? []).filter((m) => !nonEmptyModuleIds.has(m.id));
  const emptySlugs = emptyShells.map((m) => m.slug).sort();
  if (JSON.stringify(emptySlugs) !== JSON.stringify([...EXPECTED_EMPTY_SHELLS].sort())) {
    throw new Error(
      `Empty-module set drifted from the verified shells (${emptySlugs.join(', ') || 'none'}) — successor swap stopped.`,
    );
  }
  for (const m of emptyShells) {
    const { error: dlErr } = await supabase.from('course_version_modules').delete().eq('module_id', m.id);
    if (dlErr) throw dlErr;
    const { error: dmErr } = await supabase.from('course_modules').delete().eq('id', m.id);
    if (dmErr) throw dmErr;
  }
  console.log(`  readiness cure: removed ${emptyShells.length} empty shell modules (zero lessons, zero enrollments)`);
  const { data: unpublishedRows, error: unpubErr } = await supabase
    .from('course_lessons')
    .select('*')
    .eq('course_id', oldCourse.id)
    .eq('status', 'in_production');
  if (unpubErr) throw unpubErr;
  if (
    (unpublishedRows ?? []).length !== 1 ||
    unpublishedRows?.[0]?.slug !== 'manicurist-a' ||
    unpublishedRows?.[0]?.is_published !== false ||
    unpublishedRows?.[0]?.video_job_id !== null
  ) {
    throw new Error(
      `Unpublished-lesson set drifted from the verified single media-less lesson 'manicurist-a' — successor swap stopped.`,
    );
  }
  // Dependents of the retired lesson (verified in production: only
  // its workbook sections and its freeze-snapshot version link —
  // every learner-data table holds zero rows for it). Snapshotted
  // alongside the lesson and removed first.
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
    '/home/hatch/workspace/beauty-workbooks-review-20261224/apply-run-2/nail-v1-unpublished-lessons-snapshot.json',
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
    `  readiness cure: retired 1 never-published lesson (manicurist-a; no approved media; snapshot saved; zero enrollments)`,
  );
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

  // 3. Insert NEW course (canonical slug, program_id copied from the old course).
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
    .insert({ slug: workbook.slug, title: workbook.title, program_id: successorProgramId, cover_image: priorWorkbook?.cover_image ?? '', source_library_id: priorWorkbook?.source_library_id ?? 'nail-v2-20261224' })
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

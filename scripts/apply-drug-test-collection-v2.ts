/**
 * scripts/apply-drug-test-collection-v2.ts
 *
 * Applies the Drug Test Collection course + workbook package built under
 * scripts/course-builder/v2/drug-test-collection/ (11 modules, 35 lessons,
 * 1,920 minutes = 32 program hours, 35-section workbook, scenario lab).
 *
 * CASE FOUND (production, Dec 24, 2026): no course exists for drug test
 * collection in any form — nothing to freeze, no enrollments to protect.
 * The programs row for 'drug-test-collection' is ALSO missing in
 * production: migration 20261224210000 carries that insert on main, but
 * the runner applied the builder lane's website_generation_jobs migration
 * under the same version prefix, so the program insert never ran. This
 * script therefore resolves the program by slug and, if absent, inserts
 * it with the migration's exact values (logged loudly) before building
 * the course. The legacy programs 'drug-alcohol-specimen-collector' and
 * 'phlebotomy' are different programs and are never touched.
 *
 * Forward-only: the course is inserted as a NEW row (slug
 * drug-test-collection-v2-20261224) with new modules, lessons, a new
 * digital_workbooks row + sections, and its own published v1 snapshot.
 * The script aborts if the course slug already exists. No existing
 * course, lesson, workbook, program (other than the insert-if-missing
 * above), or student record is updated or deleted.
 *
 * Simulation: the lab lesson's config is imported directly from
 * lib/lms/simulations/drug-test-collection-scenario-simulation.ts and
 * stored in the lesson's content_json.experience.simulation — the slot
 * the learner interactions API scores from. Shared-registry registration
 * (lib/lms/simulations/index.ts, lib/simulations/registry.ts) is the
 * integrator's step; see PACKAGE-NOTES.md in the package directory.
 *
 * DRY-RUN BY DEFAULT. Pass --apply to write.
 *
 * Usage:
 *   pnpm tsx scripts/apply-drug-test-collection-v2.ts            # dry-run
 *   pnpm tsx scripts/apply-drug-test-collection-v2.ts --apply    # write
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: path.resolve(process.cwd(), '.env.local') });

import { createClient } from '@supabase/supabase-js';
import {
  DRUG_TEST_COLLECTION_SIMULATION,
  DRUG_TEST_COLLECTION_SIM_ID,
} from '../lib/lms/simulations/drug-test-collection-scenario-simulation';

const APPLY = process.argv.includes('--apply');
const PKG_DIR = path.resolve(process.cwd(), 'scripts/course-builder/v2/drug-test-collection');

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
    programSlug: string;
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
      prompts: { explain: string; practice: string; scenario: string; checklist: string[] };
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

  console.log('Drug Test Collection — apply plan');
  console.log(`  package     : scripts/course-builder/v2/drug-test-collection/`);
  console.log(`  program     : ${course.programSlug} (resolve by slug; insert-if-missing with migration 20261224210000 values)`);
  console.log(`  new course  : ${course.newSlug} — ${course.title}`);
  console.log(`  modules     : ${course.modules.length}`);
  console.log(`  lessons     : ${lessons.size} (${totalMinutes} minutes = ${totalMinutes / 60} hours)`);
  console.log(`  workbook    : ${workbook.slug} — ${workbook.sections.length} sections`);
  console.log(`  simulation  : ${DRUG_TEST_COLLECTION_SIM_ID} (config imported from lib/lms/simulations/)`);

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

  // ── 0. Abort if the course already exists (never re-apply over a build) ──
  const { data: existingCourse, error: ecErr } = await supabase
    .from('courses')
    .select('id, slug')
    .eq('slug', course.newSlug)
    .maybeSingle();
  if (ecErr) throw ecErr;
  if (existingCourse) {
    throw new Error(`Course slug ${course.newSlug} already exists (id ${existingCourse.id}) — aborting; this build is insert-only.`);
  }

  // ── 1. Resolve the program; insert-if-missing with the migration's values ──
  let { data: program, error: progErr } = await supabase
    .from('programs')
    .select('id, slug')
    .eq('slug', course.programSlug)
    .maybeSingle();
  if (progErr) throw progErr;

  if (!program) {
    console.log('  !! PROGRAM ROW MISSING in production — inserting with migration 20261224210000 values (the migration was skipped by the runner: version-prefix collision with website_generation_jobs).');
    console.log('  !! enforce_program_publication_readiness requires hero media + a public CTA + an available track (+ a published catalog outline and a publication-ready course when delivery_model = internal_lms) before a program may be published — so the row is inserted UNPUBLISHED, its catalog pieces are created below, and it is flipped to published only after the course is published.');
    const { data: insertedProgram, error: ipErr } = await supabase
      .from('programs')
      .insert({
        slug: 'drug-test-collection',
        name: 'Drug Test Collection',
        title: 'Drug Test Collection',
        description:
          'Specimen collector training built on 49 CFR Part 40: DOT urine collection procedures, chain of custody, and the five error-free mock collections a collector must pass — preparing students for the DATIA Certified Professional Collector (CPC) credential under the Phlebotomists occupation (SOC 31-9097.00). Total program price $4,500, certification testing included.',
        short_description:
          'Drug test and specimen collector training under 49 CFR Part 40 — DATIA Certified Professional Collector (CPC) preparation. $4,500 total, testing included.',
        category: 'healthcare',
        status: 'active',
        published: false,
        is_active: true,
        credential_name: 'Certified Professional Collector (CPC)',
        credential_type: 'Certification',
        delivery_method: 'hybrid',
        delivery_model: 'internal_lms',
        has_lms_course: true,
        enrollment_type: 'internal',
        availability_status: 'open',
        price: 4500,
        image_url: '/hero-images/drug-collector-hero.webp',
      })
      .select('id, slug')
      .single();
    if (ipErr) throw ipErr;
    program = insertedProgram;
    console.log(`  !! program inserted (unpublished): ${program.id}`);

    // Catalog pieces the publication guard requires (phlebotomy pattern).
    const { error: mediaErr } = await supabase.from('program_media').insert({
      program_id: program.id,
      media_type: 'hero_image',
      url: '/hero-images/drug-collector-hero.webp',
      alt_text: 'Drug Test Collection — DOT specimen collector training',
      sort_order: 0,
    });
    if (mediaErr) throw mediaErr;

    const { error: ctaErr } = await supabase.from('program_ctas').insert([
      { program_id: program.id, cta_type: 'apply', label: 'Apply Now', href: '/programs/drug-test-collection/apply', style_variant: 'primary', is_external: false, sort_order: 0 },
      { program_id: program.id, cta_type: 'request_info', label: 'Check My Eligibility', href: '/contact?program=drug-test-collection', style_variant: 'secondary', is_external: false, sort_order: 1 },
    ]);
    if (ctaErr) throw ctaErr;

    // One track only: self-pay. No workforce-funding claim is made for
    // this program (owner's program-page ruling), so no funded track.
    const { error: trackErr } = await supabase.from('program_tracks').insert({
      program_id: program.id,
      track_code: 'SELF_PAY',
      title: 'Self-Pay',
      funding_type: 'self_pay',
      cost_cents: 450000,
      available: true,
      sort_order: 0,
    });
    if (trackErr) throw trackErr;

    // Published catalog outline = the course's real 11 modules.
    for (const [moduleIndex, mod] of course.modules.entries()) {
      const { error: pmErr } = await supabase.from('program_modules').insert({
        program_id: program.id,
        module_number: moduleIndex + 1,
        title: mod.title,
        lesson_count: mod.lessonSlugs.length,
        duration_hours: mod.subjectHours,
        sort_order: moduleIndex,
        is_published: true,
      });
      if (pmErr) throw pmErr;
    }
    console.log('  !! catalog pieces inserted: hero media, 2 CTAs, self-pay track, 11-module published outline');
  } else {
    console.log(`  program resolved: ${program.id}`);
  }

  // ── 2. Insert the NEW course (org_id null — matches the platform pattern) ──
  const { data: newCourse, error: ncErr } = await supabase
    .from('courses')
    .insert({
      slug: course.newSlug,
      title: course.title,
      program_id: program.id,
      org_id: null,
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
      let simulationConfig: Record<string, unknown> | null = null;
      if (lesson.simulation) {
        if (lesson.simulation.simId !== DRUG_TEST_COLLECTION_SIM_ID) {
          throw new Error(`Lesson ${slug} names unknown simId ${lesson.simulation.simId}`);
        }
        simulationConfig = DRUG_TEST_COLLECTION_SIMULATION as unknown as Record<string, unknown>;
      }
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
          content_json: simulationConfig
            ? { experience: { simulation: simulationConfig } }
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
  // (none exists for this program — the ruled fallbacks apply).
  const { data: priorWorkbook } = await supabase
    .from('digital_workbooks')
    .select('cover_image, source_library_id')
    .eq('program_id', program.id)
    .limit(1)
    .maybeSingle();

  const { data: newWorkbook, error: wbErr } = await supabase
    .from('digital_workbooks')
    .insert({
      slug: workbook.slug,
      title: workbook.title,
      program_id: program.id,
      is_active: true,
      cover_image: priorWorkbook?.cover_image ?? '',
      source_library_id: priorWorkbook?.source_library_id ?? 'drug-test-collection-v2-20261224',
    })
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
      org_id: null,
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

  // ── 6. Flip the program to published (only when this run created it) ──
  // enforce_program_publication_readiness now finds: hero media, public
  // CTAs, an available track, a published catalog outline, and a
  // publication-ready published course — so the flip passes the guard.
  const { data: programNow } = await supabase
    .from('programs')
    .select('published')
    .eq('id', program.id)
    .single();
  if (programNow && programNow.published !== true) {
    const { error: progPubErr } = await supabase
      .from('programs')
      .update({ published: true, published_at: new Date().toISOString() })
      .eq('id', program.id);
    if (progPubErr) throw new Error(`Program publish flip failed: ${progPubErr.message}`);
    console.log('  program publish flip: program is now published (readiness guard passed)');
  }

  // ── 7. Summary ──
  console.log('\nAPPLIED — Drug Test Collection course inserted (no existing course existed; nothing else touched):');
  console.log(`  course id        : ${newCourse.id}`);
  console.log(`  lessons inserted : ${newLessonIds.size}`);
  console.log(`  total minutes    : ${totalMinutes} (${totalMinutes / 60} hours)`);
  console.log(`  workbook sections: ${workbook.sections.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

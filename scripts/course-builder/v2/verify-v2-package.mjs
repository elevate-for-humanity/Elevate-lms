/**
 * scripts/course-builder/v2/verify-v2-package.mjs
 *
 * Verifies a v2 course package against the build standard in SPEC.md:
 *   node scripts/course-builder/v2/verify-v2-package.mjs <key>
 *
 * Checks, per package directory scripts/course-builder/v2/<key>/:
 *   - course.json parses; module subjectHours sum == requiredHours
 *   - every module lesson file exists; lesson durations per module sum
 *     == subjectHours × 60; course total == requiredHours × 60
 *   - every lesson: ≥3 objectives, ≥5 key terms, content ≥ 2,500 chars
 *     (lesson/simulation types), quiz present with ≥5 questions
 *     (checkpoints ≥10, exam ≥40)
 *   - no two lessons share identical content; no quiz question repeats
 *     verbatim inside the same lesson
 *   - workbook: one section per lesson, pdfPage sequential, every
 *     explain/practice/scenario prompt unique across the workbook,
 *     teaching ≥ 600 chars per section
 *   - simulation lessons reference known simIds
 * Exits non-zero and prints every failure when the package is short.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const key = process.argv[2];
if (!key) {
  console.error('usage: verify-v2-package.mjs <key>');
  process.exit(2);
}
const dir = path.join(__dirname, key);
const failures = [];
const notes = [];
const fail = (msg) => failures.push(msg);

const course = JSON.parse(fs.readFileSync(path.join(dir, 'course.json'), 'utf8'));
const workbook = JSON.parse(fs.readFileSync(path.join(dir, 'workbook.json'), 'utf8'));

const KNOWN_SIMS = new Set([
  'barbering-client-lab', 'barber-chemical-texture-lab', 'barber-station-3d',
  'cosmetology-salon-client-lab', 'cosmetology-color-formulation-lab', 'cosmetology-station-3d',
  'esthetician-treatment-room-lab', 'esthetician-peel-protocol-lab', 'esthetician-station-3d',
  'nail-station-lab', 'nail-gel-system-lab', 'nail-station-3d',
  'ai-engineering-workflow-lab', 'bookkeeping-month-end-lab', 'business-operations-lab',
  'financial-household-money-lab', 'hipaa-privacy-scenario-lab', 'osha-hazard-inspection-lab',
  'welding-weld-booth-lab', 'emt-patient-assessment-lab', 'cna-resident-care-lab',
  'cdl-pre-trip-inspection-lab', 'culinary-food-safety-lab', 'tax-preparation-practice-lab',
  'manifold-gauge-charging',
  'drug-test-collection-lab',
]);

let moduleHours = 0;
let totalMinutes = 0;
let lessonCount = 0;
let simLessons = 0;
const contentHashes = new Map();
const allLessonSlugs = [];

for (const mod of course.modules) {
  moduleHours += mod.subjectHours;
  let moduleMinutes = 0;
  for (const slug of mod.lessonSlugs) {
    const file = path.join(dir, 'lessons', `${slug}.json`);
    if (!fs.existsSync(file)) {
      fail(`module ${mod.slug}: missing lesson file ${slug}.json`);
      continue;
    }
    const lesson = JSON.parse(fs.readFileSync(file, 'utf8'));
    allLessonSlugs.push(slug);
    lessonCount += 1;
    moduleMinutes += lesson.durationMinutes ?? 0;
    totalMinutes += lesson.durationMinutes ?? 0;
    if (lesson.moduleSlug !== mod.slug) fail(`${slug}: moduleSlug ${lesson.moduleSlug} != ${mod.slug}`);
    if (!Array.isArray(lesson.objectives) || lesson.objectives.length < 3)
      fail(`${slug}: fewer than 3 objectives`);
    if (!Array.isArray(lesson.keyTerms) || lesson.keyTerms.length < 5)
      fail(`${slug}: fewer than 5 key terms`);
    const minContent = lesson.type === 'exam' || lesson.type === 'checkpoint' ? 400 : 2500;
    if (typeof lesson.contentHtml !== 'string' || lesson.contentHtml.length < minContent)
      fail(`${slug}: content ${lesson.contentHtml?.length ?? 0} chars < ${minContent}`);
    const hash = (lesson.contentHtml ?? '').replace(/\s+/g, ' ').trim();
    if (contentHashes.has(hash)) fail(`${slug}: content identical to ${contentHashes.get(hash)}`);
    contentHashes.set(hash, slug);
    const questions = lesson.quiz?.questions ?? [];
    const minQ = lesson.type === 'exam' ? 40 : lesson.type === 'checkpoint' ? 10 : 5;
    if (questions.length < minQ) fail(`${slug}: ${questions.length} quiz questions < ${minQ}`);
    const seenQ = new Set();
    for (const q of questions) {
      if (!Array.isArray(q.choices) || q.choices.length < 3) fail(`${slug}: a question has <3 choices`);
      if (typeof q.answerIndex !== 'number' || q.answerIndex < 0 || q.answerIndex >= (q.choices?.length ?? 0))
        fail(`${slug}: answerIndex out of range`);
      if (seenQ.has(q.prompt)) fail(`${slug}: duplicate question "${q.prompt.slice(0, 40)}"`);
      seenQ.add(q.prompt);
    }
    if (lesson.type === 'simulation') {
      simLessons += 1;
      const simId = lesson.simulation?.simId;
      if (!simId || !KNOWN_SIMS.has(simId)) fail(`${slug}: unknown simulation simId ${simId}`);
    }
  }
  if (moduleMinutes !== mod.subjectHours * 60)
    fail(`module ${mod.slug}: lesson minutes ${moduleMinutes} != subject hours ${mod.subjectHours}×60=${mod.subjectHours * 60}`);
}
if (moduleHours !== course.requiredHours)
  fail(`module subjectHours sum ${moduleHours} != requiredHours ${course.requiredHours}`);
if (totalMinutes !== course.requiredHours * 60)
  fail(`total lesson minutes ${totalMinutes} != required ${course.requiredHours * 60}`);

// Workbook checks
const sections = workbook.sections ?? [];
if (sections.length !== lessonCount)
  fail(`workbook sections ${sections.length} != lessons ${lessonCount}`);
const promptSets = { explain: new Set(), practice: new Set(), scenario: new Set() };
sections.forEach((section, i) => {
  if (section.sectionNumber !== i + 1) fail(`workbook section ${i + 1}: sectionNumber ${section.sectionNumber}`);
  if (section.pdfPage !== i + 1) fail(`workbook section ${section.sectionNumber}: pdfPage ${section.pdfPage} not sequential`);
  if (!allLessonSlugs.includes(section.lessonSlug))
    fail(`workbook section ${section.sectionNumber}: lessonSlug ${section.lessonSlug} not in course`);
  if ((section.teaching ?? '').length < 600)
    fail(`workbook section ${section.sectionNumber}: teaching ${(section.teaching ?? '').length} chars < 600`);
  for (const kind of Object.keys(promptSets)) {
    const value = section.prompts?.[kind];
    if (!value || typeof value !== 'string' || value.length < 30)
      fail(`workbook section ${section.sectionNumber}: ${kind} prompt missing/short`);
    else if (promptSets[kind].has(value)) fail(`workbook section ${section.sectionNumber}: duplicate ${kind} prompt`);
    else promptSets[kind].add(value);
  }
  if (!Array.isArray(section.prompts?.checklist) || section.prompts.checklist.length < 4)
    fail(`workbook section ${section.sectionNumber}: checklist < 4 items`);
});

notes.push(`lessons: ${lessonCount}`);
notes.push(`total duration: ${totalMinutes} minutes = ${totalMinutes / 60} hours (required ${course.requiredHours})`);
notes.push(`simulation lessons: ${simLessons}`);
notes.push(`workbook sections: ${sections.length}; unique explain prompts: ${promptSets.explain.size}`);

console.log(`── v2 package "${key}" ──`);
for (const note of notes) console.log(`  ${note}`);
if (failures.length) {
  console.log(`  FAILURES (${failures.length}):`);
  for (const f of failures) console.log(`    ✗ ${f}`);
  process.exit(1);
}
console.log('  ALL CHECKS PASSED');

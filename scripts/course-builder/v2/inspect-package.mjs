import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const fail = (message) => { throw new Error(message); };
const slug = (value) => typeof value === 'string' && /^[a-z0-9-]+$/.test(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const load = (root, name) => JSON.parse(readFileSync(join(root, name), 'utf8'));

/** Static, read-only inspection of already materialized V2 packages.
 * This cannot write to or authenticate against a database. It is not a
 * publication or acceptance receipt. The Course Factory publisher/clone
 * service owns all future versioned publication after review. */
export function inspectV2Package(root) {
  const course = load(root, 'course.json');
  const workbook = load(root, 'workbook.json');
  if (!slug(course.newSlug) || !text(course.title) || !Number.isFinite(course.requiredHours) || course.requiredHours <= 0 ||
      !Array.isArray(course.modules) || course.modules.length === 0)
    fail('Invalid course manifest');
  if (!slug(workbook.slug) || !Array.isArray(workbook.sections)) fail('Invalid workbook manifest');
  const lessons = new Map();
  for (const file of readdirSync(join(root, 'lessons')).filter((name) => name.endsWith('.json'))) {
    const lesson = load(root, join('lessons', file));
    if (!slug(lesson.slug) || file !== lesson.slug + '.json' || lessons.has(lesson.slug))
      fail('Invalid or duplicated lesson file: ' + file);
    lessons.set(lesson.slug, lesson);
  }
  const moduleSlugs = new Set(), ordered = [], referenced = new Set();
  let totalMinutes = 0;
  for (const mod of course.modules) {
    if (!slug(mod.slug) || moduleSlugs.has(mod.slug) || !Number.isFinite(mod.subjectHours) ||
        mod.subjectHours < 0 || !Array.isArray(mod.lessonSlugs) || mod.lessonSlugs.length === 0)
      fail('Invalid or duplicate module: ' + mod.slug);
    moduleSlugs.add(mod.slug);
    let minutes = 0;
    for (const ref of mod.lessonSlugs) {
      const lesson = lessons.get(ref);
      if (!lesson || referenced.has(ref) || lesson.moduleSlug !== mod.slug ||
          !Number.isInteger(lesson.durationMinutes) || lesson.durationMinutes < 0)
        fail('Missing, duplicated, wrong-module or invalid-duration lesson: ' + ref);
      if (!text(lesson.title) || !text(lesson.contentHtml)) fail('Empty lesson: ' + ref);
      referenced.add(ref); ordered.push(ref); minutes += lesson.durationMinutes;
    }
    if (minutes !== mod.subjectHours * 60) fail('Module duration differs from outline: ' + mod.slug);
    totalMinutes += minutes;
  }
  if (lessons.size !== referenced.size || totalMinutes !== course.requiredHours * 60)
    fail('Unmapped lesson or incorrect total course duration');
  if (workbook.sections.length !== ordered.length) fail('Workbook section count differs from lesson count');
  const sectionLessons = new Set();
  let orderMismatch = 0;
  for (const [index, section] of workbook.sections.entries()) {
    const prompts = section.prompts;
    if (section.sectionNumber !== index + 1 || section.pdfPage !== index + 1 ||
        !referenced.has(section.lessonSlug) || sectionLessons.has(section.lessonSlug) ||
        !text(section.teaching) || !text(prompts?.explain) || !text(prompts?.practice) ||
        !text(prompts?.scenario) || !Array.isArray(prompts?.checklist) ||
        prompts.checklist.length < 4 || !prompts.checklist.every(text))
      fail('Invalid workbook section or lesson reference: ' + (index + 1));
    sectionLessons.add(section.lessonSlug);
    if (section.lessonSlug !== ordered[index]) orderMismatch++;
  }
  return { course:course.newSlug, modules:moduleSlugs.size, lessons:ordered.length,
    minutes:totalMinutes, workbook:workbook.slug, sections:sectionLessons.size, orderMismatch };
}

/** Preserve the old inspection entry point but explicitly reject all
 * mutation flags, before reading files or loading any service credentials. */
export function runV2Inspection(key, args = process.argv.slice(2), cwd = process.cwd()) {
  if (!slug(key) || args.some((arg) => arg !== '--dry-run'))
    fail('COURSE_FACTORY_REQUIRED: retired write path; use the governed Course Builder publisher.');
  const result = inspectV2Package(join(cwd, 'scripts/course-builder/v2', key));
  console.log(JSON.stringify(result, null, 2));
  if (result.orderMismatch) fail('Workbook order differs from lesson order; preserve IDs and reconcile through Course Builder.');
  return result;
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const table = readFileSync(new URL('../../apps/admin/app/programs/programs-table.tsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../../apps/admin/app/programs/page.tsx', import.meta.url), 'utf8');

test('published LMS action uses the server-resolved course ID, not the retired map', () => {
  assert.ok(table.includes('curriculum?.publishedCourseId ? ('));
  assert.ok(table.includes('${lmsUrl}/lms/courses/${curriculum.publishedCourseId}'));
  assert.ok(!table.includes('programCourseMap'));
  assert.ok(page.includes("if (course.status === 'published') curriculum.publishedCourseId ??= course.id;"));
  assert.ok(page.includes('curriculumByProgram={curriculumByProgram}'));
});

test('draft builder and public program fallback remain separate from the published LMS action', () => {
  assert.ok(table.includes('curriculum?.publishedCourseId ?? curriculum?.builderCourseId'));
  assert.ok(table.includes('/studio/courses?courseId=${builderCourseId}'));
  assert.ok(table.includes('/studio/courses?tab=courses&programId=${program.id}'));
  assert.ok(table.includes(') : program.published ? ('));
  assert.ok(table.includes('${publicSiteUrl}/programs/${encodeURIComponent(program.slug)}'));
});

test('unavailable curriculum does not fabricate a module count', () => {
  assert.ok(table.includes("curriculumUnavailable ? 'Unavailable' : (curriculum?.moduleCount ?? 0)"));
  assert.ok(page.includes('const curriculumUnavailable = Boolean(coursesError || linksError);'));
  assert.ok(page.includes('if (!curriculumUnavailable) {'));
});

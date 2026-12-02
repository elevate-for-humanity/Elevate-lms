import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const table = readFileSync(new URL('../../apps/admin/app/programs/programs-table.tsx', import.meta.url), 'utf8');

test('Programs course link uses the published ID from the canonical curriculum record', () => {
  assert.ok(table.includes('const curriculum = curriculumByProgram[program.id];'));
  assert.ok(table.includes('{curriculum?.publishedCourseId ? ('));
  assert.ok(table.includes('href={`${lmsUrl}/lms/courses/${curriculum.publishedCourseId}`}'));
  assert.ok(!table.includes('programCourseMap'));
});

test('Draft course IDs remain eligible for Builder but not the published learner link', () => {
  assert.ok(table.includes('const builderCourseId = curriculum?.publishedCourseId ?? curriculum?.builderCourseId;'));
  assert.ok(table.includes(' : program.published ? ('));
});

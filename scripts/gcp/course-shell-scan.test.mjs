import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyLessonShell,
  classifyCourseShell,
} from '../../lib/course-integrity/shell-detector.mjs';
import { planShellRepairs, scanCourseShells } from './course-shell-scan.mjs';

const fullLesson = (extra = {}) => ({
  id: 'lesson-full',
  slug: 'full',
  title: 'Full lesson',
  content_json: { sections: ['x'.repeat(5000)] },
  quiz_questions: [{ q: 'q1' }, { q: 'q2' }, { q: 'q3' }],
  activities: [{ type: 'practice' }],
  approved: true,
  is_published: true,
  ...extra,
});

test('development-plan stub is a shell (curriculum-development pattern)', () => {
  const verdict = classifyLessonShell({
    content_json: {},
    quiz_questions: [],
    activities: [],
    content: 'x'.repeat(298),
  });
  assert.equal(verdict.shell, true);
});

test('metadata-only stub is a shell (ICBP icbp-3-4 pattern: 267 chars, no quiz, no activities)', () => {
  const verdict = classifyLessonShell({
    content_json: { instructor: 'a', competency: 'b', pad: 'x'.repeat(240) },
    quiz_questions: null,
    activities: null,
  });
  assert.equal(verdict.shell, true);
});

test('outline-only lesson is a shell even when the legacy outline is long (Tax Preparation pattern)', () => {
  const verdict = classifyLessonShell({
    content_json: {},
    quiz_questions: [],
    activities: [],
    content: 'topic outline '.repeat(120),
  });
  assert.equal(verdict.shell, true);
});

test('legacy-form lesson with a real quiz bank is NOT a shell (CDL/CNA pattern)', () => {
  const verdict = classifyLessonShell({
    content_json: {},
    quiz_questions: Array.from({ length: 25 }, (_, i) => ({ q: `q${i}` })),
    activities: [],
  });
  assert.equal(verdict.shell, false);
});

test('authored lesson with full content_json is NOT a shell', () => {
  assert.equal(classifyLessonShell(fullLesson()).shell, false);
});

test('published course with zero student-visible lessons is a catalog shell (Culinary/EMT/Youth pattern)', () => {
  const course = { id: 'c1', title: 'Pathway', status: 'published' };
  const lessons = [fullLesson({ id: 'l1', approved: false, is_published: false })];
  const verdict = classifyCourseShell(course, lessons);
  assert.equal(verdict.shell, true);
  assert.equal(verdict.kind, 'zero_visible_lessons');
  assert.equal(verdict.studentFacing, true);
});

test('published course with zero lessons at all is a catalog shell', () => {
  const verdict = classifyCourseShell({ id: 'c0', title: 'Empty', status: 'published' }, []);
  assert.equal(verdict.shell, true);
  assert.equal(verdict.kind, 'zero_visible_lessons');
});

test('published one-lesson course is a fragment (EPA 608 Complete Lesson Build pattern)', () => {
  const course = { id: 'c2', title: 'EPA fragment', status: 'published' };
  const verdict = classifyCourseShell(course, [fullLesson()]);
  assert.equal(verdict.shell, true);
  assert.equal(verdict.kind, 'fragment');
});

test('student-facing shell lesson inside a live course is flagged per-lesson', () => {
  const course = { id: 'c3', title: 'ICBP', status: 'published' };
  const lessons = [
    fullLesson({ id: 'ok-1' }),
    fullLesson({ id: 'ok-2' }),
    {
      id: 'shell-13',
      slug: 'icbp-3-4',
      title: 'Lesson 13',
      content_json: { pad: 'x'.repeat(240) },
      quiz_questions: [],
      activities: [],
      approved: true,
      is_published: true,
    },
  ];
  const verdict = classifyCourseShell(course, lessons);
  assert.equal(verdict.kind, 'contains_shell_lessons');
  assert.equal(verdict.studentFacing, true);
  const planned = planShellRepairs([course], new Map([[course.id, lessons]]));
  assert.equal(planned.length, 1);
  assert.equal(planned[0].fingerprint, 'lesson-shell:shell-13');
  assert.equal(planned[0].kind, 'student_facing_shell_lesson');
});

test('draft course shells are build-out items, one repair per course', () => {
  const course = { id: 'c4', title: 'Tax Preparation', status: 'draft' };
  const stub = {
    id: 't1', slug: 'tax-w1', title: 'Week 1', content_json: {}, quiz_questions: [], activities: [],
    approved: false, is_published: false,
  };
  const planned = planShellRepairs([course], new Map([[course.id, [stub]]]));
  assert.equal(planned.length, 1);
  assert.equal(planned[0].fingerprint, 'course-shell:c4:contains_shell_lessons');
});

test('healthy published course plans no repairs; archived courses are skipped', () => {
  const course = { id: 'c5', title: 'HVAC', status: 'published' };
  const lessons = [fullLesson({ id: 'a' }), fullLesson({ id: 'b' })];
  assert.equal(planShellRepairs([course], new Map([[course.id, lessons]])).length, 0);
  const archived = { id: 'c6', title: 'Old', status: 'archived' };
  assert.equal(planShellRepairs([archived], new Map([[archived.id, []]])).length, 0);
});

test('scan files repairs through the policy gate and reads receipts back', async () => {
  const calls = [];
  const request = async (url, options = {}) => {
    calls.push({ url, options });
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('paris_autopilot_policy')) return json([{ enabled: true, actor_id: 'actor-1' }]);
    if (url.includes('/courses?')) return json([{ id: 'c9', title: 'Shell Course', status: 'published', total_lessons: 0 }]);
    if (url.includes('/course_lessons?')) return json([]);
    if (options.method === 'POST') return { ok: true, status: 201, json: async () => [] };
    if (url.includes('paris_code_repairs?select=id')) return json([{ id: 'repair-1', status: 'queued' }]);
    throw Error('unexpected url ' + url);
  };
  const result = await scanCourseShells({ request, headers: {}, now: new Date('2026-12-24T11:30:00Z') });
  assert.equal(result.policyEnabled, true);
  assert.equal(result.filed.length, 1);
  assert.equal(result.filed[0].repairId, 'repair-1');
  assert.equal(result.filed[0].fingerprint, 'course-shell:c9:zero_visible_lessons');
  const post = calls.find((c) => c.options.method === 'POST');
  assert.match(post.options.headers.Prefer, /ignore-duplicates/);
});

test('scan files nothing when the PARIS policy is disabled, but still reports findings', async () => {
  const request = async (url) => {
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('paris_autopilot_policy')) return json([{ enabled: false, actor_id: null }]);
    if (url.includes('/courses?')) return json([{ id: 'c9', title: 'Shell Course', status: 'published', total_lessons: 0 }]);
    if (url.includes('/course_lessons?')) return json([]);
    throw Error('unexpected url ' + url);
  };
  const result = await scanCourseShells({ request, headers: {} });
  assert.equal(result.policyEnabled, false);
  assert.equal(result.planned.length, 1);
  assert.equal(result.filed.length, 0);
});

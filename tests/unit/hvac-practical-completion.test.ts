// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { checkCourseCompletion } from '@/lib/course-completion';
import { checkCertificateGate } from '@/lib/certificates/compiler';
import { checkCompetencyGate } from '@/lib/lms/competency-gate';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import {
  checkHvacAnswers,
  getHvacPracticalRubric,
  hvacWrittenKey,
} from '@/lib/lms/hvac-workbook-practicals';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), workbook: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/lms/hvac-workbook-completion', () => ({
  checkHvacWorkbookCompletion: mocks.workbook,
}));
vi.mock('@/lib/course-builder/competency-mapper', () => ({
  getLearnerCompetencyStatus: async () => [],
}));
vi.mock('@/lib/ai/runtime/supervision', () => ({
  recordParisObservation: vi.fn(),
}));
vi.mock('@/lib/lms/lesson-requirements', () => ({
  reportCourseBlockToParis: vi.fn(),
}));

const chapters = [8, 9, 10, 12];
const student = 'student';
const courseId = HVAC_COURSE_ID;
const certificateParams = {
  userId: student,
  courseId,
  programSlug: 'hvac',
  enrollmentId: 'e',
  programId: 'p',
};

// Model an otherwise complete course with one ordinary lesson and legacy credit
// for every practical. Neither mutable metadata nor historical progress is a grade.
function fixture() {
  const cases = chapters.map((chapter) => ({
    id: getHvacPracticalRubric(chapter)!.lessonId,
    course_id: courseId,
    practical_required: true,
    is_required: true,
    is_published: true,
    requires_verification: true,
    requires_instructor_signoff: false,
    lesson_type: 'lesson',
    content_json: {
      experience: {
        practicalTask: { competencyKeys: [hvacWrittenKey(chapter)] },
      },
    },
  }));
  const lessons = [...cases, { ...cases[0], id: 'other', practical_required: false }];
  const tables: Record<string, Record<string, unknown>[]> = {
    courses: [{ id: courseId, slug: 'generic' }],
    course_lessons: lessons,
    lesson_progress: lessons.map((lesson) => ({
      user_id: student,
      course_id: courseId,
      lesson_id: lesson.id,
      completed: true,
    })),
    step_submissions: cases.map((lesson, index) => ({
      user_id: student,
      course_lesson_id: lesson.id,
      status: 'approved',
      competency_key: hvacWrittenKey(chapters[index]),
    })),
  };
  const db = {
    from(table: string) {
      let rows = tables[table] ?? [];
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          rows = rows.filter((row) => row[key] === value);
          return query;
        },
        in: (key: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[key]));
          return query;
        },
        like: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (result: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  } as unknown as Parameters<typeof checkCompetencyGate>[0];
  mocks.admin.mockResolvedValue(db);
  mocks.workbook.mockResolvedValue({ complete: true, completed: 17 });
  return { db, cases, lessons, tables };
}

it.each(chapters)(
  'blocks a missing chapter %i even when progress and flags hide the omission',
  async (chapter) => {
    const { db, cases, lessons } = fixture();
    const index = chapters.indexOf(chapter);
    const lessonId = cases[index].id;
    lessons.splice(index, 1);
    const gate = await checkCompetencyGate(db, { userId: student, lessonId });
    expect(gate.allowed).toBe(false);
    const course = await checkCourseCompletion(student, courseId);
    const cert = await checkCertificateGate(db, certificateParams);
    for (const list of [course.missingRequirements, cert.blockers]) {
      expect(list.join(' ')).toContain('Chapter ' + chapter);
    }
    expect(course.isComplete).toBe(false);
    expect(cert.eligible).toBe(false);
  },
);

it.each([
  { practical_required: false },
  { is_published: false },
  { is_required: false },
  { requires_verification: false },
  { requires_instructor_signoff: true },
  { course_id: 'different' },
  { content_json: {} },
])('detects changed practical metadata %j before the generic fallback', async (drift) => {
  const { db, cases } = fixture();
  Object.assign(cases[0], drift);
  const gate = await checkCompetencyGate(db, {
    userId: student,
    lessonId: cases[0].id,
  });
  expect(gate).toMatchObject({
    allowed: false,
    applicable: false,
    missingKeys: [hvacWrittenKey(8)],
  });
});

it('reports outstanding chapter numbers even before all lessons are complete', async () => {
  const { lessons } = fixture();
  lessons.push({
    ...lessons[0],
    id: 'more-lessons',
    practical_required: false,
  });
  const course = await checkCourseCompletion(student, courseId);
  expect(course.internalLessonsComplete).toBe(false);
  for (const chapter of chapters)
    expect(course.missingRequirements.join(' ')).toContain('Chapter ' + chapter);
  expect(course.missingRequirements.join(' ')).toContain('supervised');
});

it('requires saved HVAC workbook reviews and practice passes for the compiler as well', async () => {
  const { db } = fixture();
  mocks.workbook.mockResolvedValue({ complete: false, completed: 16 });
  const cert = await checkCertificateGate(db, certificateParams);
  expect(cert.eligible).toBe(false);
  expect(cert.blockers.join(' ')).toContain('HVAC workbook');
});

it('connects all four authorized cases to both completion paths and withholds credit for a later revision', async () => {
  const { db, tables } = fixture();
  const values: Record<string, string> = {
    running: '9',
    stopped: '8',
    vacuum: '10',
    microns: '25000',
    superheat: '15',
  };
  const approvals = chapters.map((chapter) => {
    const rubric = getHvacPracticalRubric(chapter)!;
    const answers = Object.fromEntries(
      rubric.fields.map((field) => [
        field.key,
        field.kind === 'text'
          ? 'A reviewed explanation supported by the observations.'
          : values[field.key],
      ]),
    );
    const observed = { classification: true, measurement: true, disconnection: true };
    const marks = Object.fromEntries([
      ...rubric.competencies.map((row) => [row.key, true]),
      [hvacWrittenKey(chapter), true],
      ...(chapter === 8
        ? Object.keys(observed).map((key) => ['hvac.8.observed.' + key, true])
        : []),
    ]);
    return {
      learner_id: student,
      course_id: courseId,
      lesson_id: rubric.lessonId,
      submitted_at: '2025-05-20T08:00:00Z',
      interaction_id: 'hvac-written:v1:original',
      evidence: [
        {
          type: 'text',
          answers,
          checks: checkHvacAnswers(chapter, answers),
          previousAttemptId: null,
        },
      ],
      status: 'approved',
      learner_attestation: true,
      competency_keys: [hvacWrittenKey(chapter)],
      course_practical_reviews: [
        {
          reviewed_at: '2025-05-20T09:00:00Z',
          reviewer_id: 'teacher',
          decision: 'approved',
          comments: 'Reviewed the original evidence.',
          competency_results: marks,
          hvac_observation:
            chapter === 8 ? { ...observed, observedOn: '2025-05-19', reference: 'LAB-1234' } : null,
        },
      ],
    };
  });
  tables.course_practical_submissions = approvals;
  expect((await checkCourseCompletion(student, courseId)).isComplete).toBe(true);
  expect((await checkCertificateGate(db, certificateParams)).eligible).toBe(true);
  tables.course_practical_submissions = [
    {
      ...approvals[2],
      status: 'submitted',
      submitted_at: '2025-05-21T08:00:00Z',
      course_practical_reviews: [],
    },
    ...approvals,
  ];
  const pending = await checkCourseCompletion(student, courseId);
  expect(pending.isComplete).toBe(false);
  expect(pending.missingRequirements).toEqual([expect.stringContaining('Chapter 10')]);
  expect((await checkCertificateGate(db, certificateParams)).eligible).toBe(false);
});

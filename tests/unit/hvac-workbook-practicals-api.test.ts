// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/apps/lms/app/api/learner/hvac-practicals/route';
import {
  getHvacPracticalRubric,
  hvacPracticalChapter,
  checkHvacAnswers,
} from '@/lib/lms/hvac-workbook-practicals';
import { submitCoursePractical } from '@/lib/lms/course-practical-workflow';

const m = vi.hoisted(() => ({
  id: '' as string | null,
  mode: 'learner',
  signed: false,
  preview: false,
  ready: true,
  edit: true,
  rpc: vi.fn(),
  access: vi.fn(),
  rate: vi.fn(),
  rows: [] as unknown[],
}));
function book() {
  return {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    single() {
      return { data: { id: 'book' } };
    },
    maybeSingle() {
      return this.single();
    },
  };
}
vi.mock('@/lib/auth/requireAuth', () => ({
  requireAuth: async () => ({ user: m.id ? { id: m.id } : null }),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: m.rate }));
vi.mock('@/lib/lms/workbook-staff-preview', () => ({
  isWorkbookStaffPreview: () => m.preview,
}));
vi.mock('@/lib/lms/hvac-access-mode', () => ({
  getHvacAccessMode: () => ({ mode: m.mode }),
}));
vi.mock('@/lib/legal/instructorCurriculumLicense', () => ({
  getInstructorCurriculumLicenseStatus: () => ({
    authorized: m.signed,
    agreementVersion: '2.0',
  }),
}));
vi.mock('@/lib/lms/access-control', () => ({
  assertLessonAccess: m.access,
  accessErrorResponse: () => ({ status: 403, body: { error: 'locked' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    from: book,
    rpc: async (name: string) => ({
      data: name === 'hvac_simulation_session_ready' ? m.ready : m.edit,
    }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: () => ({ from: book, rpc: m.rpc }),
}));
vi.mock('@/lib/lms/competency-gate', () => ({ checkCompetencyGate: vi.fn() }));

const student = randomUUID(),
  teacher = randomUUID(),
  id = randomUUID();
const url = 'https://lms.elevateforhumanity.org/api/learner/hvac-practicals';
const get = (query = 'chapter=8') => GET(new NextRequest(url + '?' + query));
const post = (body: object, owner = student, origin = 'https://lms.elevateforhumanity.org') =>
  POST(
    new NextRequest(url, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'x-workbook-owner': owner,
      },
      body: JSON.stringify(body),
    }),
  );
const rubric = getHvacPracticalRubric(8)!;
const answers = {
  running: '9',
  stopped: '8',
  classification: 'Record the factory classification from the label.',
  reasoning: 'Compare both calculated masses and gauge readings.',
  inspection: 'Trainer approval and a separate observed checkoff are required.',
};
const submission = {
  action: 'submit',
  chapter: 8,
  answers,
  learnerAttestation: true,
  previousAttemptId: null,
};
const pending = {
  id,
  learnerId: student,
  lessonId: rubric.lessonId,
  submittedAt: '2026-12-10T15:00:00Z',
  status: 'submitted',
  review: null,
  answers,
};
const results = Object.fromEntries(rubric.competencies.map((c) => [c.key, true]));
const observation = {
  classification: true,
  measurement: true,
  disconnection: true,
  observedOn: '2025-02-28',
  reference: 'LAB-1234',
};
const review = {
  action: 'review',
  submissionId: id,
  comments: 'Calculations and explanation reviewed.',
  competencyResults: results,
  decision: 'approved',
};
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    id: student,
    mode: 'learner',
    signed: false,
    preview: false,
    ready: true,
    edit: true,
    rows: [],
  });
  m.rpc.mockImplementation(async (_name: string, params: { p_action: string }) => ({
    data: ['read', 'queue'].includes(params.p_action)
      ? m.rows
      : params.p_action === 'preview'
        ? true
        : { id },
  }));
});
it('returns only the learner case, no solution key or other learner answers', async () => {
  const reply = await get();
  expect(reply.headers.get('cache-control')).toContain('no-store');
  const data = await reply.json();
  expect(data).toMatchObject({
    accountId: student,
    rubric: { chapter: 8 },
    attempts: [],
    preview: false,
  });
  expect(data.rubric).not.toHaveProperty('expected');
  m.rows = [{ ...pending, learnerId: teacher }];
  expect((await get()).status).toBe(503);
});
it('preserves the privileged session gate, eligibility, workbook access and lesson pacing', async () => {
  m.id = null;
  expect((await get()).status).toBe(401);
  m.id = student;
  m.ready = false;
  expect((await post(submission)).status).toBe(403);
  m.ready = true;
  m.preview = true;
  expect((await post(submission)).status).toBe(403);
  m.preview = false;
  m.mode = 'denied';
  expect((await get()).status).toBe(403);
  m.mode = 'learner';
  m.edit = false;
  expect((await post(submission)).status).toBe(403);
  m.edit = true;
  m.access.mockRejectedValueOnce(new Error('ACCESS_DENIED'));
  expect((await post(submission)).status).toBe(403);
  expect(m.rpc).not.toHaveBeenCalled();
});
it('permits a licensed preview without access to learner records or submissions', async () => {
  m.mode = 'instructor';
  m.signed = true;
  m.id = teacher;
  m.rows = [pending];
  expect(await (await get()).json()).toMatchObject({
    preview: true,
    attempts: [],
  });
  expect((await post(submission, teacher)).status).toBe(403);
  expect(m.rpc.mock.calls.every((row) => row[1].p_action === 'preview')).toBe(true);
});
it('rejects spoofed identity, approval, score, skipped attestation, malformed answers and cross-site input', async () => {
  for (const forged of [
    { learnerId: teacher },
    { checks: { running: true } },
    { learnerAttestation: false },
    { decision: 'approved' },
    { score: 100 },
    { chapter: 6 },
    { answers: { ...answers, stopped: '8e0' } },
    { answers: { ...answers, inspection: 'short' } },
  ]) {
    expect((await post({ ...submission, ...forged })).status).toBe(400);
  }
  expect((await post(submission, teacher)).status).toBe(409);
  expect((await post(submission, student, 'https://outside.invalid')).status).toBe(403);
  expect(m.rpc).not.toHaveBeenCalled();
});
it('records a wrong calculation as submitted evidence, never as a pass', async () => {
  expect((await post({ ...submission, answers: { ...answers, running: '7' } })).status).toBe(201);
  expect(m.rpc).toHaveBeenCalledWith(
    'hvac_workbook_attempts',
    expect.objectContaining({
      p_actor: student,
      p_action: 'submit',
      p_data: expect.objectContaining({
        checks: { running: false, stopped: true },
        lessonId: rubric.lessonId,
      }),
    }),
  );
  m.id = teacher;
  m.signed = true;
  m.rows = [{ ...pending, answers: { ...answers, running: '7' } }];
  expect((await post(review)).status).toBe(409);
  expect((await post({ ...review, decision: 'revision_required' })).status).toBe(201);
});
it('requires a current licensed reviewer and every server-defined criterion, denies self-approval', async () => {
  m.id = teacher;
  m.rows = [pending];
  expect((await get('queue=1')).status).toBe(403);
  expect((await post(review)).status).toBe(403);
  m.signed = true;
  expect((await post({ ...review, competencyResults: {} })).status).toBe(409);
  expect((await post({ ...review, competencyResults: { ...results, fake: true } })).status).toBe(
    400,
  );
  expect((await post({ ...review, comments: '  ' })).status).toBe(400);
  m.id = student;
  expect((await post(review)).status).toBe(403);
  m.id = teacher;
  expect((await post(review)).status).toBe(409);
  expect((await post({ ...review, observation })).status).toBe(201);
  expect(m.rpc.mock.calls.at(-1)?.[1].p_data.observation).toEqual(observation);
});
it('returns only same-chapter, same-learner prior evidence in a queued case', async () => {
  m.id = teacher;
  m.signed = true;
  const old = {
    ...pending,
    id: randomUUID(),
    status: 'revision_required',
    review: {
      decision: 'revision_required',
      comments: 'Revise the stopped mass.',
      reviewedAt: pending.submittedAt,
      competencyResults: results,
    },
  };
  m.rows = [pending, old, { ...old, id: randomUUID(), learnerId: randomUUID() }];
  const data = await (await get('queue=1')).json();
  expect(data.submissions).toHaveLength(1);
  expect(data.submissions[0].history.map((r: { id: string }) => r.id)).toEqual([old.id]);
});
it('refuses an unconfirmed save or a stale correction', async () => {
  m.rpc.mockResolvedValueOnce({ data: null });
  expect((await post(submission)).status).toBe(503);
  m.rpc.mockResolvedValueOnce({ error: { code: '40001' } });
  expect((await post(submission)).status).toBe(409);
});
it.each([
  [8, 'running', '9'],
  [9, 'vacuum', '10'],
  [10, 'microns', '25000'],
  [12, 'superheat', '15'],
] as const)(
  'grades chapter %i with the matching authored case and prevents generic upsert',
  async (chapter, key, target) => {
    const item = getHvacPracticalRubric(chapter)!;
    expect(hvacPracticalChapter(item.lessonId)).toBe(chapter);
    const fields = Object.fromEntries(
      item.fields.map((f) => [
        f.key,
        f.kind === 'number' ? '8' : 'A response for review by the instructor.',
      ]),
    );
    expect(checkHvacAnswers(chapter, { ...fields, [key]: target })?.[key]).toBe(true);
    expect(checkHvacAnswers(chapter, { ...fields, [key]: '0' })?.[key]).toBe(false);
    await expect(
      submitCoursePractical({}, student, {
        lessonId: item.lessonId.toUpperCase(),
      }),
    ).rejects.toThrow('PRACTICAL_USE_HVAC_WORKBOOK');
  },
);

it('falls back only to a licensed preview for a dual-role account with course access but no learner workbook entitlement', async () => {
  m.id = teacher;
  m.mode = 'learner';
  m.edit = false;
  expect((await get()).status).toBe(403);
  m.signed = true;
  expect(await (await get()).json()).toMatchObject({
    preview: true,
    attempts: [],
  });
  expect((await post(submission, teacher)).status).toBe(403);
  expect(m.rpc.mock.calls.every((row) => row[1].p_action === 'preview')).toBe(true);
});

it('rejects forged, future or incomplete checkoffs and keeps them separate from revision requests', async () => {
  expect((await post({ ...submission, observation })).status).toBe(400);
  m.id = teacher;
  m.signed = true;
  m.rows = [pending];
  for (const edit of [
    { measurement: false },
    { observedOn: '2025-02-29' },
    { observedOn: '2999-01-01' },
    { reference: '?' },
    { reviewerId: teacher },
  ]) {
    expect((await post({ ...review, observation: { ...observation, ...edit } })).status).toBe(400);
  }
  expect((await post({ ...review, observation, decision: 'revision_required' })).status).toBe(400);
  expect(m.rpc.mock.calls.some((row) => row[1].p_action === 'review')).toBe(false);
  m.id = student;
  m.rows = [
    {
      ...pending,
      status: 'approved',
      review: { ...review, reviewedAt: pending.submittedAt, observation },
    },
  ];
  const data = await (await get()).json();
  expect(data.attempts[0].review.observation).toEqual(observation);
});

it('does not attach physical credit to the separate Chapter 9 written case', async () => {
  const item = getHvacPracticalRubric(9)!;
  const fields = Object.fromEntries(
    item.fields.map((f) => [
      f.key,
      f.kind === 'number' ? '10' : 'Written case for a reviewer to evaluate.',
    ]),
  );
  m.id = teacher;
  m.signed = true;
  m.rows = [{ ...pending, lessonId: item.lessonId, answers: fields }];
  const request = {
    ...review,
    competencyResults: Object.fromEntries(item.competencies.map((c) => [c.key, true])),
  };
  expect((await post({ ...request, observation })).status).toBe(400);
  expect((await post(request)).status).toBe(201);
  expect(m.rpc.mock.calls.at(-1)?.[1].p_data).not.toHaveProperty('observation');
});

it('keeps instructor history within the reviewed student and chapter and never includes pending responses', async () => {
  m.id = teacher;
  expect((await get('queue=1&reviewed=1')).status).toBe(403);
  m.signed = true;
  const approved = {
    ...pending,
    learnerName: 'Sample learner',
    status: 'approved',
    review: {
      decision: 'approved',
      comments: 'Approved after a supervised observation.',
      reviewedAt: pending.submittedAt,
      competencyResults: results,
      observation,
    },
  };
  const prior = {
    ...approved,
    id: randomUUID(),
    status: 'revision_required',
    review: { ...approved.review, decision: 'revision_required', observation: null },
  };
  m.rows = [
    approved,
    prior,
    { ...pending, id: randomUUID() },
    { ...prior, id: randomUUID(), learnerId: randomUUID() },
  ];
  const result = await (await get('queue=1&reviewed=1')).json();
  expect(m.rpc.mock.calls.at(-1)?.[1]).toMatchObject({
    p_actor: teacher,
    p_action: 'queue',
    p_data: { reviewed: true },
  });
  expect(result.submissions).toHaveLength(2);
  expect(result.submissions[0].learnerName).toBe('Sample learner');
  expect(result.submissions[0].history.map((row: { id: string }) => row.id)).toEqual([prior.id]);
});

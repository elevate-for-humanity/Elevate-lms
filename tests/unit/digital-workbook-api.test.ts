import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { emptyWorkbookAnswers } from '@/lib/lms/workbook-validation';
import { BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  staffPreview: vi.fn(async () => false),
  sections: {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockReturnThis(),
    overrideTypes: vi.fn(),
    lt: vi.fn(),
  },
  reviews: {
    maybeSingle: vi.fn(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn(),
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({}) }));
vi.mock('@/lib/lms/workbook-staff-preview', () => ({
  isWorkbookStaffPreview: mocks.staffPreview,
}));
import { POST } from '@/apps/lms/app/api/workbooks/sections/[sectionId]/route';
const section = '11111111-1111-4111-8111-111111111111';
const request = (body: unknown, origin?: string) =>
  new NextRequest('https://app.elevateforhumanity.org/api/workbooks/sections/' + section, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-workbook-owner': 'current-user',
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify(body),
  });
const save = { answers: emptyWorkbookAnswers(), reviewed: false, expectedVersion: 0 };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockImplementation((table: string) => {
    if (table === 'digital_workbook_sections') return mocks.sections;
    if (table === 'digital_workbook_responses') return mocks.reviews;
    throw new Error(`Unexpected workbook table: ${table}`);
  });
  mocks.sections.overrideTypes.mockResolvedValue({
    data: { workbook_id: 'workbook', section_number: 1, prompts: [] },
    error: null,
  });
  mocks.sections.lt.mockResolvedValue({ data: [], error: null });
  mocks.reviews.maybeSingle.mockResolvedValue({ data: null, error: null });
  mocks.reviews.in.mockResolvedValue({ data: [], error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'current-user' } }, error: null });
  mocks.staffPreview.mockResolvedValue(false);
});
describe('Workbook API', () => {
  it('preserves a submitted bookkeeping self-check when a regular save omits it', async () => {
    const selfCheck = 'A balance sheet shows a point in time.';
    mocks.sections.overrideTypes.mockResolvedValueOnce({
      data: { workbook_id: 'workbook', prompts: [], digital_workbooks: { slug: BOOKKEEPING_WORKBOOK_SLUG } },
      error: null,
    });
    mocks.reviews.maybeSingle.mockResolvedValueOnce({
      data: { answers: { ...save.answers, selfCheck }, version: 1 },
      error: null,
    });
    const answers = { ...save.answers, notes: 'New notes' };
    mocks.rpc.mockResolvedValueOnce({
      data: [{ section_id: section, version: 2, answers: { ...answers, selfCheck }, reviewed: false }],
      error: null,
    });
    const response = await POST(request({ ...save, answers, expectedVersion: 1 }), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('save_digital_workbook_section', {
      p_section_id: section,
      p_answers: { ...answers, selfCheck },
      p_reviewed: false,
      p_expected_version: 1,
    });
  });

  it('rejects a self-check on a different workbook before executing the save RPC', async () => {
    mocks.sections.overrideTypes.mockResolvedValueOnce({
      data: { workbook_id: 'different', prompts: [], digital_workbooks: { slug: 'another-workbook' } },
      error: null,
    });
    const response = await POST(request({ ...save, answers: { ...save.answers, selfCheck: 'Answer' } }), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('keeps the learner on the workbook when verification is throttled before saving', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 429 } });
    const response = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('30');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({
      data: [{ section_id: section, version: 1, answers: save.answers, reviewed: false }],
      error: null,
    });
    const retry = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
    expect(retry.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it('rejects a workbook left open under a different signed-in account', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ section_id: section, version: 1, answers: save.answers, reviewed: false }],
      error: null,
    });
    const stale = request(save);
    stale.headers.set('x-workbook-owner', 'previous-account');
    expect((await POST(stale, { params: Promise.resolve({ sectionId: section }) })).status).toBe(
      409,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('refuses saves from a read-only staff preview even when the owner header matches', async () => {
    mocks.staffPreview.mockResolvedValue(true);
    const response = await POST(request(save), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('WORKBOOK_PREVIEW_READ_ONLY');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('reports a staff preview instead of a wrong-account conflict', async () => {
    mocks.staffPreview.mockResolvedValue(true);
    const previewSave = request(save);
    previewSave.headers.set('x-workbook-owner', 'previewed-learner');
    const response = await POST(previewSave, {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('WORKBOOK_PREVIEW_READ_ONLY');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('accepts the canonical LMS origin behind the Google service proxy', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ section_id: section, version: 1, answers: save.answers, reviewed: false }],
      error: null,
    });
    const forwarded = new NextRequest('http://localhost:8080/api/workbooks/sections/' + section, {
      method: 'POST',
      headers: {
        origin: 'https://app.elevateforhumanity.org',
        'Content-Type': 'application/json',
        'x-workbook-owner': 'current-user',
      },
      body: JSON.stringify(save),
    });
    expect(
      (await POST(forwarded, { params: Promise.resolve({ sectionId: section }) })).status,
    ).toBe(200);
  });
  it('accepts the live LMS hostname when the configured app origin uses the legacy alias', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.elevateforhumanity.org');
    mocks.rpc.mockResolvedValue({
      data: [{ section_id: section, version: 1, answers: save.answers, reviewed: false }],
      error: null,
    });
    try {
      const forwarded = new NextRequest('http://localhost:8080/api/workbooks/sections/' + section, {
        method: 'POST',
        headers: {
          origin: 'https://lms.elevateforhumanity.org',
          'Content-Type': 'application/json',
          'x-workbook-owner': 'current-user',
        },
        body: JSON.stringify(save),
      });
      expect(
        (await POST(forwarded, { params: Promise.resolve({ sectionId: section }) })).status,
      ).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each(['https://other.example', 'https://lms.elevateforhumanity.org.attacker.example', 'null'])(
    'requires authentication and rejects cross-site saves from %s',
    async (origin) => {
      mocks.getUser.mockResolvedValue({ data: { user: null } });
      expect(
        (await POST(request(save), { params: Promise.resolve({ sectionId: section }) })).status,
      ).toBe(401);
      expect(
        (
          await POST(request(save, origin), {
            params: Promise.resolve({ sectionId: section }),
          })
        ).status,
      ).toBe(403);
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );
  it('passes no client user ID to the session-scoped RPC', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          section_id: section,
          version: 1,
          answers: save.answers,
          reviewed: false,
          updated_at: 'now',
        },
      ],
      error: null,
    });
    const result = await POST(request({ ...save, user_id: 'someone-else' }), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(result.status).toBe(200);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    expect(mocks.rpc).toHaveBeenCalledWith('save_digital_workbook_section', {
      p_section_id: section,
      p_answers: save.answers,
      p_reviewed: false,
      p_expected_version: 0,
    });
  });
  it.each([
    ['42501', 403],
    ['40001', 409],
    ['XX000', 503],
  ])('reports %s without claiming a save', async (code, status) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code } });
    expect(
      (await POST(request(save), { params: Promise.resolve({ sectionId: section }) })).status,
    ).toBe(status);
  });
  it('does not acknowledge a successful version when the stored practice answers are missing', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          section_id: section,
          version: 1,
          answers: { ...save.answers, practice1: 'Different data' },
          reviewed: false,
        },
      ],
      error: null,
    });
    const result = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
    expect(result.status).toBe(503);
    expect((await result.json()).error).toContain('could not be verified');
  });

  it('reviews a chapter with completed writing without waiting on earlier chapters', async () => {
    mocks.sections.overrideTypes.mockResolvedValue({
      data: { prompts: [] },
      error: null,
    });
    const reviewedAnswers = {
      ...save.answers,
      notes: 'Meaningful study notes',
      nextGoal: 'My next learning goal',
    };
    mocks.rpc.mockResolvedValue({
      data: [{ section_id: section, version: 1, answers: reviewedAnswers, reviewed: true }],
      error: null,
    });
    const response = await POST(request({ ...save, reviewed: true, answers: reviewedAnswers }), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(200);
    expect(mocks.sections.lt).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('save_digital_workbook_section', {
      p_section_id: section,
      p_answers: reviewedAnswers,
      p_reviewed: true,
      p_expected_version: 0,
    });
  });
  it('preserves drafts in accessible later chapters without advancing their review', async () => {
    mocks.sections.overrideTypes.mockResolvedValue({
      data: { workbook_id: 'workbook', section_number: 7, prompts: [] },
      error: null,
    });
    mocks.sections.lt.mockResolvedValue({ data: [{ id: 'earlier' }], error: null });
    mocks.rpc.mockResolvedValue({
      data: [{ section_id: section, version: 1, answers: save.answers, reviewed: false }],
      error: null,
    });
    const response = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
    expect(response.status).toBe(200);
    expect(mocks.reviews.in).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_digital_workbook_section',
      expect.objectContaining({ p_reviewed: false }),
    );
  });
  it('does not mark unfinished writing as reviewed', async () => {
    const response = await POST(request({ ...save, reviewed: true }), {
      params: Promise.resolve({ sectionId: section }),
    });
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('rejects malformed fields before any database write', async () => {
    expect(
      (
        await POST(request({ ...save, answers: { notes: 2 } }), {
          params: Promise.resolve({ sectionId: section }),
        })
      ).status,
    ).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

it('acknowledges a committed save after its response was lost, without writing over newer work', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: '40001' } });
  mocks.reviews.maybeSingle.mockResolvedValue({
    data: { section_id: section, answers: save.answers, reviewed: false, version: 1 },
    error: null,
  });
  const response = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
  expect(response.status).toBe(200);
  expect((await response.json()).version).toBe(1);
  expect(mocks.reviews.eq).toHaveBeenCalledWith('user_id', 'current-user');
  expect(mocks.rpc).toHaveBeenCalledOnce();
});
it('preserves genuinely different newer answers on retry', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: '40001' } });
  mocks.reviews.maybeSingle.mockResolvedValue({
    data: {
      section_id: section,
      answers: { ...save.answers, practice1: 'Newer work' },
      reviewed: false,
      version: 1,
    },
    error: null,
  });
  expect(
    (await POST(request(save), { params: Promise.resolve({ sectionId: section }) })).status,
  ).toBe(409);
});
it('does not claim a retry saved when the stored copy cannot be checked', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: '40001' } });
  mocks.reviews.maybeSingle.mockResolvedValue({ data: null, error: { message: 'offline' } });
  expect(
    (await POST(request(save), { params: Promise.resolve({ sectionId: section }) })).status,
  ).toBe(503);
});

it('rejects a stale database receipt even if the submitted fields match', async () => {
  mocks.rpc.mockResolvedValueOnce({
    data: [{ section_id: section, version: 0, answers: save.answers, reviewed: false }], error: null,
  });
  const response = await POST(request(save), { params: Promise.resolve({ sectionId: section }) });
  expect(response.status).toBe(503);
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  role: 'student',
  userId: '33333333-3333-4333-8333-333333333333',
  rpc: vi.fn(),
  batches: [] as any[][],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/auth/resolve-session', () => ({
  getVerifiedUser: async () => ({ status: 'authenticated', user: { id: mock.userId } }),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    rpc: mock.rpc,
    from: (table: string) => {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        maybeSingle: async () => ({
          data: { id: mock.userId, role: mock.role, is_active: true, suspended: false },
        }),
        range: async () => ({ data: mock.batches.shift() || [] }),
      };
      return chain;
    },
  }),
}));
import { nativeExamGet, nativeExamPost } from '@/lib/testing/native-exam-handler';
const id = '11111111-1111-4111-8111-111111111111';
const post = (body: object) =>
  nativeExamPost(
    new Request('https://example.test/api/exams/native', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
describe('EPA native API authorization and complete exports', () => {
  beforeEach(() => {
    mock.role = 'student';
    mock.batches = [];
    mock.rpc.mockReset().mockResolvedValue({ data: true });
  });
  it('uses the verified candidate identity for checkpoints, ignoring supplied actor IDs', async () => {
    expect(
      (
        await post({
          action: 'checkpoint',
          attemptId: id,
          actor: 'attacker',
          answers: [{ position: 1, answer: 0 }],
        })
      ).status,
    ).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith('epa_checkpoint_native_exam', {
      p_actor: mock.userId,
      p_attempt: id,
      p_answers: [{ position: 1, answer: 0 }],
    });
  });
  it('denies bank import and delivery recording to candidates', async () => {
    expect((await post({ action: 'import-bank', questions: [] })).status).toBe(403);
    expect((await post({ action: 'record-delivery', attemptId: id })).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('requires a reviewed site and does not start when session preparation fails', async () => {
    const body = {
      action: 'start',
      examType: 'universal',
      sessionId: id,
      bankVersion: 'test',
      address: '123 Test Street',
      city: 'Test City',
    };
    expect((await post(body)).status).toBe(400);
    mock.rpc.mockResolvedValue({ error: { message: 'Reviewed testing site required' } });
    expect((await post({ ...body, siteId: id })).status).toBe(400);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.rpc.mock.calls[0][0]).toBe('epa_prepare_session');
  });
  it('accepts only explicit candidate directory choices', async () => {
    expect((await post({ action: 'acknowledge', attemptId: id })).status).toBe(400);
    expect(
      (await post({ action: 'acknowledge', attemptId: id, directoryOptOut: true })).status,
    ).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith('epa_acknowledge_native_exam', {
      p_actor: mock.userId,
      p_attempt: id,
      p_opt_out: true,
    });
  });
  it('exports explicit pass/fail percentages', async () => {
    mock.role = 'admin';
    mock.rpc.mockResolvedValue({
      data: [
        {
          exam_type: 'universal',
          attempts: 4,
          passed: 3,
          failed: 1,
          pass_rate: 75,
          fail_rate: 25,
          certified: 2,
          incomplete: 1,
        },
      ],
    });
    const response = await nativeExamGet(
      new Request('https://example.test/api/exams/native?report=epa&year=2026&half=2'),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('Pass Rate (%)');
    expect(text).toContain('"75","25","2","1"');
  });
  it('restricts permanent records to admins and exports all pages without bank content', async () => {
    mock.role = 'staff';
    expect(
      (await nativeExamGet(new Request('https://example.test/api/exams/native?report=records')))
        .status,
    ).toBe(403);
    mock.role = 'admin';
    mock.batches = [
      Array.from({ length: 500 }, (_, i) => ({
        id: `attempt-${i}`,
        candidate_name: '=formula',
        candidate_address: '123 Test Street',
        section_results: {},
      })),
      [
        {
          id: 'last-attempt-501',
          candidate_name: 'Synthetic Final Candidate',
          section_results: {},
        },
      ],
    ];
    const response = await nativeExamGet(
      new Request('https://example.test/api/exams/native?report=records'),
    );
    const text = await response.text();
    expect(text).toContain('last-attempt-501');
    expect(text).toContain("'=formula");
    expect(text).not.toContain('correct_index');
    expect(text).not.toContain('prompt');
    expect(mock.batches).toHaveLength(0);
  });
});

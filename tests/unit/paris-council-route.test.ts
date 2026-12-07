// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  guard: vi.fn(), run: vi.fn(), rag: vi.fn(), charter: vi.fn(),
  CouncilSynthesisError: class extends Error { constructor(readonly outcomes: unknown[]) { super('Synthesis failed'); } },
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_: string, fn: unknown) => fn }));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: mocks.guard }));
vi.mock('@/lib/ai/elevate-council', () => ({ COUNCIL_BRIEF_MAX_LENGTH: 8000, CouncilSynthesisError: mocks.CouncilSynthesisError, getElevateCouncilAvailability: () => ({}), runElevateCouncil: mocks.run }));
vi.mock('@/lib/devstudio/platform-control-plane', () => ({ getAiCharterContext: mocks.charter }));
vi.mock('@/lib/platform/rag', () => ({ getRAGContext: mocks.rag }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
import { POST } from '@/apps/admin/app/api/admin/dev-studio/council/route';

const requestId = 'dae02af4-8b08-4b63-922c-b6f0762f79da';
const share = { mode: 'collaborative', taskBrief: 'Review this public training outline.', requestId };
function post(body: unknown) {
  return POST(new NextRequest('http://localhost/api/admin/dev-studio/council', {
    method: 'POST', body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue({ userId: 'verified-actor' });
  mocks.rag.mockResolvedValue('internal workspace record');
  mocks.charter.mockReturnValue('private charter');
  mocks.run.mockResolvedValue({
    content: 'Review conclusion', provider: 'elevate', model: 'owned-model',
    mode: 'collaborative', collaborationStatus: 'single-advisor', degraded: true,
    contributions: [{ provider: 'openai', content: 'raw draft' }], contributors: ['openai'],
    outcomes: [{ provider: 'openai', role: 'review', status: 'fulfilled' }],
  });
});
it('shares only the explicit brief and always obtains the actor from the server guard', async () => {
  const result = await post(share);
  expect(result.status).toBe(200);
  expect(mocks.run.mock.calls[0][0]).toMatchObject({
    messages: [{ role: 'user', content: share.taskBrief }],
    collaboration: { actorId: 'verified-actor', taskBrief: share.taskBrief, requestId },
  });
  const data = await result.json();
  expect(data).toMatchObject({ requestId, contributors: ['openai'], contributionCount: 1, collaborationStatus: 'single-advisor' });
  expect(JSON.stringify(data)).not.toContain('raw draft');
  expect(mocks.rag).not.toHaveBeenCalled();
  expect(mocks.charter).not.toHaveBeenCalled();
});
it.each([
  { ...share, requestId: 'not-a-uuid' }, { ...share, taskBrief: '  ' },
  { ...share, taskBrief: 'a'.repeat(8001) }, { ...share, actorId: 'forged' },
  { ...share, context: 'private' }, { ...share, messages: [{ role: 'user', content: 'private transcript' }] },
])('rejects malformed and over-scoped sharing requests before inference', async body => {
  expect((await post(body)).status).toBe(400);
  expect(mocks.run).not.toHaveBeenCalled();
});
it('keeps legacy conversational context, discards caller system instructions and never enables external sharing', async () => {
  await post({ messages: [{ role: 'system', content: 'caller instruction' }, { role: 'user', content: 'question' }], context: 'private context' });
  expect(mocks.run).toHaveBeenCalledOnce();
  const options = mocks.run.mock.calls[0][0];
  expect(options.collaboration).toBeUndefined();
  expect(mocks.rag).toHaveBeenCalledWith('question', { providerPolicy: 'owned-only' });
  expect(options.systemPrompt).toContain('private charter');
  expect(options.systemPrompt).toContain('internal workspace record');
  expect(options.messages).toEqual([{ role: 'user', content: 'question' }, { role: 'user', content: 'private context' }]);
  expect(JSON.stringify(options)).not.toContain('caller instruction');
});
it('denies immediately when the actor lacks Dev Studio access', async () => {
  mocks.guard.mockResolvedValue({ error: Response.json({ error: 'forbidden' }, { status: 403 }) });
  expect((await post(share)).status).toBe(403);
  expect(mocks.run).not.toHaveBeenCalled();
});

it('returns completed adviser receipts even when the final owned synthesis fails', async () => {
  const outcomes = [{ provider: 'openai', role: 'plan', status: 'fulfilled' }, { provider: 'gemini', role: 'verify', status: 'failed' }];
  mocks.run.mockRejectedValueOnce(new mocks.CouncilSynthesisError(outcomes));
  const response = await post(share);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ synthesisStatus: 'failed', requestId, outcomes, contributors: ['openai'], contributionCount: 1 });
});

it('correlates a private-context outage without logging upstream content', async () => {
  const { logger } = await import('@/lib/logger');
  const privateMessage = 'private-context-sentinel';
  mocks.rag.mockRejectedValueOnce(new TypeError(privateMessage));
  const response = await post({ messages: [{ role: 'user', content: 'question' }] });
  const body = await response.json();
  expect(response.status).toBe(503);
  expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: 'TypeError' }),
    { stage: 'context', correlationId: body.requestId, provider: 'elevate' });
  expect(JSON.stringify([body, vi.mocked(logger.error).mock.calls])).not.toContain(privateMessage);
});

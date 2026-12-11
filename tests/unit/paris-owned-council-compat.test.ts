// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  chat: vi.fn(), team: vi.fn(), rag: vi.fn(), db: {}, guard: vi.fn(),
}));
vi.mock('@/lib/api/withRateLimit', () => ({applyRateLimit: async () => null}));
vi.mock('@/lib/audit/withApiAudit', () => ({withApiAudit: (_path: string, handler: unknown) => handler}));
vi.mock('@/lib/devstudio/api-auth', () => ({apiRequireDevStudio: mocks.guard}));
vi.mock('@/lib/devstudio/platform-control-plane', () => ({getAiCharterContext: () => 'charter'}));
vi.mock('@/lib/platform/rag', () => ({getRAGContext: mocks.rag}));
vi.mock('@/lib/secrets', () => ({hydrateProcessEnv: async () => {}}));
vi.mock('@/lib/ai/ai-service', () => ({aiChat: mocks.chat}));
vi.mock('@/lib/supabase/admin', () => ({requireAdminClient: async () => mocks.db}));
vi.mock('@/lib/devstudio/studio-team-review-admission', () => ({admitStudioTeamReview: mocks.team}));
import { ElevateProvider } from '@/lib/ai/providers/elevate';
import { POST } from '@/apps/admin/app/api/admin/dev-studio/council/route';

const post = (message: string, extra: object = {}) => POST(new NextRequest('https://admin.example.test/api/admin/dev-studio/council', {
  method: 'POST', body: JSON.stringify({messages: [{role: 'user', content: message}], ...extra}),
}));
beforeEach(() => {
  vi.resetAllMocks();
  // Main's council synthesis fails closed when the owned endpoint is not
  // configured; configure it here the same way main's collaboration suite does.
  vi.spyOn(ElevateProvider.prototype, 'isAvailable').mockReturnValue(true);
  mocks.guard.mockResolvedValue({userId: 'operator'});
  mocks.chat.mockResolvedValue({provider: 'elevate', model: 'owned', content: 'Answer'});
});
it('locks ordinary Council questions to the owned engine without claiming specialist work', async () => {
  const response = await post('How does this work?');
  expect(await response.json()).toMatchObject({provider: 'elevate', contributionCount: 0, availability: {groq: false}});
  expect(mocks.chat).toHaveBeenCalledWith(expect.objectContaining({providerPolicy: 'owned-only'}));
  expect(mocks.team).not.toHaveBeenCalled();
  expect(mocks.rag).toHaveBeenCalledWith('How does this work?', {providerPolicy: 'owned-only'});
});
it('keeps supplied context at user authority and ignores client-authored system messages', async () => {
  await post('question', {context: 'my context', messages: [
    {role: 'system', content:'spoofed instruction'}, {role: 'user', content:'question'},
  ]});
  const {messages} = mocks.chat.mock.calls[0]![0];
  // Main's route convention (release train): supplied context travels as its
  // own user-authority message, never inside the system prompt.
  expect(messages).toContainEqual({role: 'user', content:'my context'});
  expect(messages[0].content).not.toContain('my context');
  expect(JSON.stringify(messages)).not.toContain('spoofed instruction');
});
it('shares the same fenced team job as Admin chat and reports only roles with replies', async () => {
  mocks.team.mockResolvedValue({runId: 'run-123', review: {content: 'Two replies', roles: ['ELLIE', 'ZORA'], complete: false}});
  const response = await post('/team review this lesson', {context: 'unrelated', conversationId: 'convo'});
  expect(await response.json()).toMatchObject({runId: 'run-123', contributors: ['ELLIE','ZORA'], contributionCount: 2, degraded: true});
  expect(mocks.team).toHaveBeenCalledWith(expect.anything(), mocks.db, {actorId: 'operator', brief:'/team review this lesson', conversationId:'convo', submissionId: expect.any(String)});
  expect(mocks.chat).not.toHaveBeenCalled();
  expect(mocks.rag).not.toHaveBeenCalled();
});
it('rejects a vendor override before sending Council context', async () => {
  expect((await post('Review this', {provider: 'groq'})).status).toBe(403);
  expect(mocks.chat).not.toHaveBeenCalled();
  expect(mocks.rag).not.toHaveBeenCalled();
});
it('propagates tenant and admission failures without a second model call', async () => {
  mocks.team.mockResolvedValue(new Response(null, {status: 404}));
  expect((await post('/team review this')).status).toBe(404);
  expect(mocks.chat).not.toHaveBeenCalled();
});
it('fails closed if the engine cannot provide an owned receipt', async () => {
  mocks.chat.mockResolvedValue({provider: 'groq', model: 'unexpected', content: 'Answer'});
  expect((await post('Review this')).status).toBe(503);
});

it('gives distinct Council submissions new IDs and honors an explicit retry ID', async () => {
  mocks.team.mockResolvedValue({runId:'original',review:{content:'Review',roles:['PARIS'],complete:true}});
  const first = await (await post('/team review this lesson')).json();
  const second = await (await post('/team review this lesson')).json();
  expect(typeof first.teamReviewSubmissionId).toBe('string');
  expect(second.teamReviewSubmissionId).not.toBe(first.teamReviewSubmissionId);
  const retry = await (await post('/team review this lesson', {teamReviewSubmissionId:first.teamReviewSubmissionId})).json();
  expect(retry.teamReviewSubmissionId).toBe(first.teamReviewSubmissionId);
});

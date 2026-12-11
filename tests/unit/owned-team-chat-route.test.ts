// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  auth: vi.fn(),
  rate: vi.fn(),
  tenant: vi.fn(),
  review: vi.fn(),
  from: vi.fn(),
  probe: vi.fn(),
  rag: vi.fn(),
  plan: vi.fn(),
  event: vi.fn(),
  stream: vi.fn(),
}));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: f.auth }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: f.rate }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_name: string, handler: unknown) => handler,
}));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({
  resolveStudioActivityTenantIdForUser: f.tenant,
}));
vi.mock('@/lib/devstudio/studio-team-review-run', () => ({
  getOrRunStudioTeamReview: f.review,
  StudioTeamReviewBusy: class extends Error {},
  StudioTeamReviewLimit: class extends Error {},
}));
vi.mock('@/lib/ai/providers/owned-model-health.mjs', () => ({ probeOwnedModel: f.probe }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChatStream: f.stream }));
vi.mock('@/lib/platform/rag', () => ({ getRAGContext: f.rag }));
vi.mock('@/lib/studio/master-runtime', () => ({ createMasterStudioRun: f.plan }));
vi.mock('@/lib/devstudio/studio-run', () => ({ appendStudioRunEvent: f.event }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: f.from }) }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/devstudio/ultimate-course-control', () => ({
  DevStudioUltimateCourseControl: class {},
}));
vi.mock('@/lib/studio/runtime-command', () => ({ executeStudioCommand: vi.fn() }));
import { POST } from '@/apps/admin/app/api/admin/dev-studio/chat/route';

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/admin/dev-studio/chat', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
const scope = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
};
beforeEach(() => {
  vi.clearAllMocks();
  f.auth.mockResolvedValue({ userId: 'operator', id: 'operator' });
  f.rate.mockResolvedValue(null);
  f.tenant.mockResolvedValue('verified-tenant');
  f.from.mockImplementation((name: string) =>
    name === 'studio_conversations' ? scope : { insert: async () => ({ error: null }) },
  );
  scope.maybeSingle.mockResolvedValue({ data: { id: 'conversation' }, error: null });
  f.review.mockResolvedValue({
    runId: 'run',
    review: { roles: ['ELLIE'], complete: false, content: 'Only Ellie provided a draft' },
  });
  f.probe.mockResolvedValue({ verified: true });
  f.rag.mockResolvedValue('');
  f.plan.mockResolvedValue({ run: { id: 'run' }, plan: { id: 'plan', steps: [] } });
  f.stream.mockImplementation(async function* () {
    yield 'A text response';
  });
});

describe('owned team review through authenticated admin chat', () => {
  it('passes only the current brief and the verified tenant to the team, without running operational tools', async () => {
    const reply = await POST(
      request({
        messages: [
          { role: 'system', content: 'private-system-text' },
          { role: 'user', content: 'old conversation' },
          { role: 'user', content: '/team Review our training outline' },
        ],
        conversationId: 'conversation',
        documentsContext: 'confidential records',
        fileContext: 'private file',
        organizationId: 'forged-tenant',
      }),
    );
    expect(reply.status).toBe(200);
    const body = await reply.text();
    expect(body).toContain('"capabilitiesUsed":["ellie"]');
    expect(body).toContain('"teamReviewComplete":false');
    expect(f.review).toHaveBeenCalledWith(expect.anything(), {
      actorId: 'operator',
      organizationId: 'verified-tenant',
      conversationId: 'conversation',
      submissionId: undefined,
      brief: 'Review our training outline',
      signal: expect.anything(),
    });
    expect(scope.eq).toHaveBeenCalledWith('user_id', 'operator');
    expect(f.plan).not.toHaveBeenCalled();
    expect(f.rag).not.toHaveBeenCalled();
    expect(f.stream).not.toHaveBeenCalled();
  });
  it('protects admission, tenant evidence and owning conversation before invoking any review', async () => {
    f.auth.mockResolvedValueOnce({ error: new Response('', { status: 403 }) });
    expect((await POST(request({ message: '/team review this' }))).status).toBe(403);
    scope.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(
      (await POST(request({ message: '/team review this', conversationId: 'foreign' }))).status,
    ).toBe(404);
    f.tenant.mockRejectedValueOnce(new Error('lookup failed'));
    expect((await POST(request({ message: '/team review this' }))).status).toBe(503);
    expect((await POST(request({ message: '/team' }))).status).toBe(400);
    expect(
      (await POST(request({ message: '/team review this', teamReviewSubmissionId: 'invalid' })))
        .status,
    ).toBe(400);
    expect(f.review).not.toHaveBeenCalled();
  });
  it('plain text mentioning admissions, curriculum, operations and compliance does not certify four specialists', async () => {
    const reply = await POST(
      request({ message: 'Discuss admissions, curriculum, operations and compliance together.' }),
    );
    const body = await reply.text();
    expect(body).toContain('"capabilitiesUsed":[]');
    expect(f.review).not.toHaveBeenCalled();
    expect(f.from).not.toHaveBeenCalledWith('ai_agents');
    expect(f.stream).toHaveBeenCalledWith(
      expect.objectContaining({ providerPolicy: 'owned-only' }),
    );
  });
});

// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { setVerifiedApiAuditActor, withApiAudit } from '@/lib/audit/withApiAudit';

const { getUser, writeAudit } = vi.hoisted(() => ({
  getUser: vi.fn(),
  writeAudit: vi.fn(async (_event: unknown) => {}),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock('@/lib/audit/api-audit', () => ({ writeApiAuditEvent: writeAudit }));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: vi.fn() }));

describe('sign-in audit attribution', () => {
  it.each([null, { id: 'previous-account' }])('attributes a successful sign-in to the verified account when the incoming user is %j', async (user) => {
    getUser.mockResolvedValue({ data: { user } });
    const handler = withApiAudit('/api/auth/signin', async (request) => {
      setVerifiedApiAuditActor(request, 'new-account');
      return new Response(null, { status: 200 });
    });
    await handler(new Request('https://lms.elevateforhumanity.org/api/auth/signin', { method: 'POST' }));
    expect(writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      actor_id: 'new-account',
      actor_type: 'user',
      status_code: 200,
    }));
  });

  it('uses normal request attribution if sign-in fails', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const handler = withApiAudit('/api/auth/signin', async () => new Response(null, { status: 401 }));
    await handler(new Request('https://lms.elevateforhumanity.org/api/auth/signin', { method: 'POST' }));
    await vi.waitFor(() => expect(writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      actor_id: null,
      actor_type: 'anonymous',
      status_code: 401,
    })));
  });
});

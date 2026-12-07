// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  after: vi.fn(), admin: vi.fn(), audit: vi.fn(), qa: vi.fn(),
  signIn: vi.fn(async () => ({
    data: { user: { id: 'signed-in', email: 'learner@example.test', user_metadata: {} }, session: {} },
    error: null,
  })),
}));
vi.mock('next/server', async (original) => ({ ...await original<typeof import('next/server')>(), after: m.after }));
vi.mock('@/lib/api', () => ({ withErrorHandling: (handler: unknown) => handler }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/public-config', () => ({ getServerPublicSupabaseConfig: () => ({ url: 'https://example.invalid', anonKey: 'fixture' }) }));
vi.mock('@/lib/supabase/auth-response', () => ({ createAuthResponseClient: () => ({
  client: { auth: { signInWithPassword: m.signIn } },
  writeCookies: (response: Response) => response.headers.append('Set-Cookie', 'session=fixture; Path=/'),
}) }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_: string, handler: unknown) => handler, setVerifiedApiAuditActor: m.audit }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: m.admin }));
vi.mock('@/lib/qa/is-qa-e2e-identity', () => ({ isQaE2EIdentity: m.qa }));
vi.mock('@/lib/auth/portal-auth-notify', () => ({ notifyPortalAuthEvent: vi.fn(), resolvePortalKind: vi.fn() }));

import { POST } from '@/apps/lms/app/api/auth/signin/route';
describe('password sign-in issues the session before owner notifications', () => {
  it('sends the cookie before alert dependencies run and isolates delivery failure', async () => {
    m.qa.mockReturnValue(false);
    const request = new NextRequest('https://lms.elevateforhumanity.org/api/auth/signin', {
      method: 'POST', body: JSON.stringify({ email: 'learner@example.test', password: 'fixture-password' }),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('session=fixture;');
    expect(await response.json()).toMatchObject({ success: true, user: { id: 'signed-in' } });
    expect(m.audit).toHaveBeenCalledWith(request, 'signed-in');
    expect(m.admin).not.toHaveBeenCalled();
    expect(m.after).toHaveBeenCalledOnce();
    m.admin.mockRejectedValueOnce(new Error('notification service unavailable'));
    await expect(m.after.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(m.admin).toHaveBeenCalledOnce();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ exchange: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { exchangeCodeForSession: auth.exchange } }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn() }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn() }));
vi.mock('@/lib/api', () => ({ withErrorHandling: (handler: unknown) => handler, APIErrors: {} }));
vi.mock('@/lib/auth/two-factor', () => ({ verify2FAToken: vi.fn(), verifyBackupCode: vi.fn() }));
vi.mock('@/lib/portal/router', () => ({ resolvePortalForUser: vi.fn() }));
vi.mock('@/lib/enrollment-service', () => ({ linkOrphanedApplications: vi.fn(), linkOrphanedEnrollments: vi.fn() }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, handler: unknown) => handler }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
import { GET } from '@/apps/marketing/app/auth/callback/route';
beforeEach(() => { auth.exchange.mockReset(); auth.exchange.mockResolvedValue({ data: { session: {} }, error: null }); });
describe('native trial email callback return', () => {
  it('exchanges the mailed Auth code through the existing callback then resumes the saved trial form', async () => {
    const response = await GET(new Request('https://www.elevateforhumanity.org/auth/callback?code=mailbox-proof-code&next=%2Fstore%2Ftrial%3Fresume%3D1'));
    expect(auth.exchange).toHaveBeenCalledExactlyOnceWith('mailbox-proof-code');
    expect(response.headers.get('location')).toBe('https://www.elevateforhumanity.org/store/trial?resume=1');
    expect(response.headers.get('location')).not.toContain('mailbox-proof-code');
  });
  it('does not resume setup when Auth cannot validate the mailed code', async () => {
    auth.exchange.mockResolvedValue({ error: new Error('expired') });
    const response = await GET(new Request('https://www.elevateforhumanity.org/auth/callback?code=expired&next=%2Fstore%2Ftrial%3Fresume%3D1'));
    expect(response.headers.get('location')).toBe('https://www.elevateforhumanity.org/login?error=oauth_failed');
  });
  it('does not redirect mailbox proof to an untrusted caller destination', async () => {
    const response = await GET(new Request('https://www.elevateforhumanity.org/auth/callback?code=code&next=https%3A%2F%2Fattacker.invalid%2Fcollect'));
    expect(response.headers.get('location')).toBe('https://www.elevateforhumanity.org/');
  });
});

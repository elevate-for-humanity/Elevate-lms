import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ client: null as any }));
vi.mock('@supabase/ssr', () => ({ createBrowserClient: () => mocks.client }));
vi.mock('@/lib/supabase/public-config', () => ({
  getBrowserPublicSupabaseConfig: () => ({ url: 'https://project.supabase.co', anonKey: 'fixture-public-key' }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
beforeEach(() => {
  vi.resetModules();
  mocks.client = { auth: {
    onAuthStateChange: vi.fn(),
    getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  } };
});
describe('cached Supabase browser client initialization', () => {
  it('installs one wrapper and no sign-out listener across repeated component calls', async () => {
    const { createBrowserClient } = await import('@/lib/supabase/client');
    const client = createBrowserClient();
    const getSession = client.auth.getSession;
    for (let i = 0; i < 20; i++) {
      expect(createBrowserClient()).toBe(client);
      expect(client.auth.getSession).toBe(getSession);
    }
    // No auth-state-change listener is installed: the SDK already removes a
    // stale session itself before these errors reach a caller, so a local
    // sign-out listener here would be a redundant deletion (Crystal Simms
    // workbook login loop, Dec 2026).
    expect(mocks.client.auth.onAuthStateChange).not.toHaveBeenCalled();
  });
  it('reports anonymous without signing out when the refresh token is invalid', async () => {
    const original = mocks.client.auth.getSession.mockResolvedValue({
      data: { session: null }, error: { message: 'Invalid Refresh Token: Refresh Token Not Found' },
    });
    const { createBrowserClient } = await import('@/lib/supabase/client');
    for (let i = 0; i < 20; i++) createBrowserClient();
    expect(await mocks.client.auth.getSession()).toEqual({ data: { session: null }, error: null });
    expect(original).toHaveBeenCalledOnce();
    // The SDK removes the stored session itself on a failed refresh; the
    // wrapper must not delete anything on top of that (Crystal Simms
    // workbook login loop, Dec 2026).
    expect(mocks.client.auth.signOut).not.toHaveBeenCalled();
  });
  it('does not clear a session for transient auth rate limiting', async () => {
    const limited = { data: { session: null }, error: { message: 'Request rate limit reached', status: 429 } };
    mocks.client.auth.getSession.mockResolvedValue(limited);
    const { createBrowserClient } = await import('@/lib/supabase/client');
    expect(await createBrowserClient().auth.getSession()).toBe(limited);
    expect(mocks.client.auth.signOut).not.toHaveBeenCalled();
  });
});

it('clears a local LMS preview together with browser sign-out', async () => {
  vi.stubGlobal('window', { location: { hostname: 'lms.elevateforhumanity.org' } });
  const clearPreview = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', clearPreview);
  try {
    const original = mocks.client.auth.signOut;
    const { createBrowserClient } = await import('@/lib/supabase/client');
    await createBrowserClient().auth.signOut();
    expect(original).toHaveBeenCalledOnce();
    expect(clearPreview).toHaveBeenCalledWith('/api/admin/preview', { method: 'DELETE', credentials: 'same-origin' });
  } finally {
    vi.unstubAllGlobals();
  }
});

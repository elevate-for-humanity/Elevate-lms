// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const { signOut, onAuthStateChange, getSessionImpl } = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({})),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  getSessionImpl: vi.fn(),
}));

const fakeClient = vi.hoisted(() => ({
  auth: {
    getSession: (...args: unknown[]) => getSessionImpl(...args),
    signOut,
    onAuthStateChange,
  },
}));

vi.mock('@supabase/ssr', () => ({
  createBrowserClient: () => fakeClient,
}));
vi.mock('@/lib/supabase/public-config', () => ({
  getBrowserPublicSupabaseConfig: () => ({
    url: 'https://project.supabase.co',
    anonKey: 'example-public-key',
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { createBrowserClient } from '@/lib/supabase/client';

// A stale stored refresh token must never delete the current session. The
// stored token can be stale because the middleware or another tab already
// rotated it, while the valid session still lives in the cookie the sign-in
// just set. A previous version signed out locally on these errors, which
// deleted the fresh session and bounced the learner back to /login after
// every successful sign-in (Crystal Simms workbook login loop, Dec 2026).
describe('browser client stale refresh token', () => {
  it.each([
    'Invalid Refresh Token: Refresh Token Not Found',
    'Invalid Refresh Token',
    'refresh_token_not_found',
  ])('reports anonymous without signing out on %s', async (message) => {
    getSessionImpl.mockResolvedValueOnce({
      data: { session: null },
      error: { message },
    });
    const client = createBrowserClient();

    const result = await client.auth.getSession();

    expect(result).toEqual({ data: { session: null }, error: null });
    expect(signOut).not.toHaveBeenCalled();
  });

  it('passes a valid session through untouched', async () => {
    const session = { access_token: 'live-token', refresh_token: 'live-refresh' };
    getSessionImpl.mockResolvedValueOnce({ data: { session }, error: null });
    const client = createBrowserClient();

    const result = await client.auth.getSession();

    expect(result).toEqual({ data: { session }, error: null });
    expect(signOut).not.toHaveBeenCalled();
  });

  it('installs no auth-state-change listener that signs out', () => {
    createBrowserClient();
    expect(onAuthStateChange).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });
});

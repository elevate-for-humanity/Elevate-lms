// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Regression: a browser carrying an sb-*-auth-token cookie whose payload
// can no longer be decoded (left behind by an older build) made auth-js
// THROW out of getUser(). The middleware resolves the session for
// /api/auth/* before the sign-in route runs, so the throw killed fresh
// password sign-ins with a 500 — the one request that could replace the
// dead cookie could never proceed. The resolver now classifies an
// undecodable cookie as session_expired: protected pages demand a fresh
// sign-in, and the sign-in endpoint itself stays reachable.
const state = vi.hoisted(() => ({ getUser: vi.fn(), hasCookie: true }));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => state.hasCookie,
  createMiddlewareSupabaseClient: () => ({
    auth: {
      getUser: state.getUser,
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      refreshSession: vi.fn(async () => ({ data: { user: null, session: null }, error: null })),
    },
  }),
}));
import { middleware } from '@/apps/lms/middleware';
import { LMS_HOST } from '@/lib/routing/portal-map';

const signin = () =>
  new NextRequest(new URL('/api/auth/signin', LMS_HOST), { method: 'POST' });
const workbook = () =>
  new NextRequest(new URL('/workbooks/intuit-bookkeeping-guided-practice', LMS_HOST));

beforeEach(() => {
  state.getUser.mockReset();
  state.hasCookie = true;
  state.getUser.mockRejectedValue(
    new Error('Invalid Base64-URL character "@" at position 0'),
  );
});

describe('middleware with an undecodable stale session cookie', () => {
  it('lets a fresh password sign-in proceed to the sign-in route', async () => {
    const result = await middleware(signin());
    expect(result.headers.get('x-middleware-next')).toBe('1');
    expect(result.headers.get('location')).toBeNull();
    expect(result.status).toBe(200);
  });

  it('demands a fresh sign-in on a protected page instead of crashing', async () => {
    const result = await middleware(workbook());
    expect(result.status).toBe(307);
    const location = new URL(result.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('redirect')).toBe(
      '/workbooks/intuit-bookkeeping-guided-practice',
    );
  });

  it('behaves as before when no session cookie is presented at sign-in', async () => {
    state.hasCookie = false;
    const result = await middleware(signin());
    expect(result.headers.get('x-middleware-next')).toBe('1');
    expect(result.headers.get('location')).toBeNull();
    expect(state.getUser).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';

// Regression coverage for the resolver sweep's middleware conversions:
// admin and marketing middleware used to resolve sessions with a bare
// supabase.auth.getUser(). These tests pin the converted behavior —
// expired-token recovery via the resolver's one explicit refresh,
// a retryable 503 for verification outages (including failures the old
// code let THROW out of the middleware), and corrupt-cookie throws
// classified as session_expired instead of crashing the request.

const USER = {
  id: 'user-1',
  email: 'admin@example.com',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
  app_metadata: {},
  user_metadata: {},
};

const state = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  from: vi.fn(),
}));

function installFrom() {
  state.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => {
        const chain: any = {
          maybeSingle: async () => ({
            data: table === 'profiles' ? { id: USER.id, role: 'admin', is_active: true, suspended: false } : null,
            error: null,
          }),
        };
        chain.then = (resolve: any) => resolve({ data: [], error: null });
        return chain;
      },
    }),
  }));
}

function fakeClient() {
  return {
    auth: {
      getUser: state.getUser,
      getSession: state.getSession,
      refreshSession: state.refreshSession,
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: 'aal2', nextLevel: 'aal2' },
          error: null,
        }),
      },
    },
    from: state.from,
  };
}

vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => true,
  createMiddlewareSupabaseClient: () => fakeClient(),
}));
vi.mock('@/lib/api/admin-ip-guard', () => ({ checkAdminIP: () => null }));
vi.mock('@/lib/tenant/middleware-tenant-routing', () => ({
  rewriteCustomDomainRequest: vi.fn(),
  rewriteTenantAppHostRequest: vi.fn(),
  tenantSlugFromAppHost: () => null,
}));
vi.mock('@/lib/health/public-runtime-service', () => ({ getPublicRuntimeService: () => 'marketing' }));

import { middleware as adminMiddleware } from '@/apps/admin/middleware';
import { middleware as marketingMiddleware } from '@/apps/marketing/middleware';

function expiredButRecoverable() {
  state.getUser
    .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError('JWT expired', 401) })
    .mockResolvedValue({ data: { user: USER }, error: null });
  state.getSession.mockResolvedValue({ data: { session: { refresh_token: 'rt-1' } }, error: null });
  state.refreshSession.mockResolvedValue({ data: { session: { access_token: 'fresh' } }, error: null });
}

function anonymous() {
  state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
  state.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

beforeEach(() => {
  state.getUser.mockReset();
  state.getSession.mockReset();
  state.refreshSession.mockReset();
  state.from.mockReset();
  installFrom();
});

describe('admin middleware after the resolver sweep', () => {
  it('recovers an expired access token with a valid refresh token instead of bouncing to /login', async () => {
    expiredButRecoverable();
    const result = await adminMiddleware(
      new NextRequest('https://admin.elevateforhumanity.org/api/admin/dev-studio/runtime'),
    );
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(200);
    expect(result.headers.get('location')).toBeNull();
    expect(result.headers.get('x-middleware-next')).toBe('1');
  });

  it('classifies a corrupt-cookie throw as signed out (401 JSON for API paths), never a crash', async () => {
    state.getUser.mockRejectedValue(new Error('Invalid UTF-8 in base64 payload'));
    const result = await adminMiddleware(
      new NextRequest('https://admin.elevateforhumanity.org/api/admin/dev-studio/runtime'),
    );
    expect(result.status).toBe(401);
    expect(result.headers.get('location')).toBeNull();
  });

  it('classifies a corrupt-cookie throw as signed out (login redirect for pages), never a crash', async () => {
    state.getUser.mockRejectedValue(new Error('Invalid UTF-8 in base64 payload'));
    const result = await adminMiddleware(new NextRequest('https://admin.elevateforhumanity.org/studio/repository'));
    expect(result.status).toBe(307);
    expect(result.headers.get('location')).toContain('/login?redirect=');
  });

  it('answers 503 when verification itself throws a retryable failure (the old code let it escape)', async () => {
    state.getUser.mockRejectedValue(new AuthRetryableFetchError('fetch failed', 503));
    const result = await adminMiddleware(
      new NextRequest('https://admin.elevateforhumanity.org/api/admin/dev-studio/runtime'),
    );
    expect(result.status).toBe(503);
    expect(result.headers.get('Retry-After')).toBe('30');
    expect(result.headers.get('location')).toBeNull();
  });
});

describe('marketing middleware after the resolver sweep', () => {
  const protectedUrl = 'https://www.elevateforhumanity.org/onboarding/learner';

  it('lets a recovered session through to the protected portal page', async () => {
    expiredButRecoverable();
    const result = await marketingMiddleware(new NextRequest(protectedUrl));
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(200);
    expect(result.headers.get('location')).toBeNull();
  });

  it('answers a plain-text 503 for a verification outage instead of a login bounce', async () => {
    state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError('upstream down', 503) });
    const result = await marketingMiddleware(new NextRequest(protectedUrl));
    expect(result.status).toBe(503);
    expect(result.headers.get('Retry-After')).toBe('30');
    expect(result.headers.get('location')).toBeNull();
    expect(await result.text()).toContain('temporarily unavailable');
  });

  it('still sends a genuinely anonymous visitor to the LMS login with the return path intact', async () => {
    anonymous();
    const result = await marketingMiddleware(new NextRequest(protectedUrl));
    expect(result.status).toBe(307);
    const login = new URL(result.headers.get('location')!);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('redirect')).toBe(protectedUrl);
  });
});

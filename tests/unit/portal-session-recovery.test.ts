// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { PORTAL_MAP } from '@/lib/routing/portal-map';

const state = vi.hoisted(() => ({
  getUser: vi.fn(), getSession: vi.fn(), refreshSession: vi.fn(),
  createClient: vi.fn(), role: 'admin',
}));
vi.mock('@/lib/api/admin-ip-guard', () => ({ checkAdminIP: () => null }));
vi.mock('@/lib/auth/privileged-mfa', () => ({
  PRIVILEGED_MFA_ROLES: [], privilegedMfaEnforcementEnabled: () => false,
}));
vi.mock('@/lib/tenant/middleware-tenant-routing', () => ({
  tenantSlugFromAppHost: () => null, rewriteCustomDomainRequest: vi.fn(), rewriteTenantAppHostRequest: vi.fn(),
}));
vi.mock('@/lib/health/public-runtime-service', () => ({ getPublicRuntimeService: () => 'marketing' }));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: (req: NextRequest) => req.cookies.has('sb-project-auth-token'),
  createMiddlewareSupabaseClient: (req: NextRequest, setAll: Function) => {
    state.createClient();
    return {
      auth: {
        getUser: state.getUser, getSession: state.getSession,
        refreshSession: async () => {
          const result = await state.refreshSession();
          if (!result.error) setAll([{ name: 'sb-project-auth-token', value: 'rotated', options: { path: '/' } }]);
          return result;
        },
      },
      from: (table: string) => ({ select: () => ({ eq: () => table === 'profiles'
        ? { maybeSingle: async () => ({ data: { role: state.role }, error: null }) }
        : Promise.resolve({ data: [], error: null }),
      }) }),
    };
  },
}));
import { middleware as lms } from '@/apps/lms/middleware';
import { middleware as admin } from '@/apps/admin/middleware';
import { middleware as marketing } from '@/apps/marketing/middleware';

const user = { id: 'verified-fixture' };
const expired = () => new AuthApiError('JWT expired', 401, 'bad_jwt');
const request = (url: string, cookie = true, method = 'GET') => new NextRequest(url, {
  method, headers: { host: new URL(url).host, ...(cookie ? { cookie: 'sb-project-auth-token=expired' } : {}) },
});
const portals = Object.entries(PORTAL_MAP).map(([name, portal]) => ({
  name, url: portal.host + portal.defaultPath,
  middleware: portal.subdomain === 'admin' ? admin : portal.subdomain === 'marketing' ? marketing : lms,
}));
portals.push(...[
  '/lms/courses',
  '/lms/courses/d48c61c4-8880-4d9d-9ab5-fab4dd51b201',
  '/workbooks/hvac-epa608-guided-practice',
  '/api/workbooks/hvac-epa608-guided-practice',
  '/tax-software/office',
].map(path => ({ name: path, url: (path.startsWith('/tax-software')
  ? 'https://www.elevateforhumanity.org' : 'https://lms.elevateforhumanity.org') + path,
  middleware: path.startsWith('/tax-software') ? marketing : lms,
})));

beforeEach(() => {
  vi.resetAllMocks();
  state.role = 'admin';
  state.getUser.mockResolvedValue({ data: { user: null }, error: expired() });
  state.getSession.mockResolvedValue({ data: { session: { refresh_token: 'fixture-refresh' } }, error: null });
  state.refreshSession.mockResolvedValue({ data: { session: {}, user }, error: null });
});

describe.each(portals)('$name session boundary', ({ middleware, url }) => {
  it('recovers an expired token once and forwards its cookies to the page and browser', async () => {
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: expired() })
      .mockResolvedValueOnce({ data: { user }, error: null });
    const result = await middleware(request(url));
    expect(result.status).toBe(200);
    expect(result.headers.get('location')).toBeNull();
    expect(result.headers.get('x-middleware-request-cookie')).toContain('sb-project-auth-token=rotated');
    expect(result.cookies.get('sb-project-auth-token')?.value).toBe('rotated');
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
    expect(state.getUser).toHaveBeenCalledTimes(2);
  });
  it.each([new AuthRetryableFetchError('timeout', 0), new AuthApiError('throttled', 429, undefined), new AuthApiError('unavailable', 503, undefined)])(
    'keeps a temporary provider failure off the login redirect', async error => {
      state.getUser.mockResolvedValue({ data: { user: null }, error });
      const result = await middleware(request(url));
      expect(result.status).toBe(503);
      expect(result.headers.get('location')).toBeNull();
      expect(result.headers.get('retry-after')).toBe('30');
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(state.refreshSession).not.toHaveBeenCalled();
    },
  );
  it('still denies anonymous requests without calling the provider', async () => {
    const result = await middleware(request(url, false));
    // Learning API handlers own the final 401; middleware never authorizes them.
    if (new URL(url).pathname.startsWith('/api/')) {
      expect(result.headers.get('x-middleware-next')).toBe('1');
      expect(state.createClient).not.toHaveBeenCalled();
      return;
    }
    expect(result.status).toBe(307);
    expect(result.headers.get('location')).toContain('/login');
    expect(state.createClient).not.toHaveBeenCalled();
  });
  it('still rejects a revoked refresh token', async () => {
    state.refreshSession.mockResolvedValue({ data: { session: null }, error: new AuthApiError('revoked', 400, 'refresh_token_not_found') });
    const result = await middleware(request(url));
    if (new URL(url).pathname.startsWith('/api/')) {
      expect(result.headers.get('x-middleware-next')).toBe('1');
      expect(state.refreshSession).toHaveBeenCalledTimes(1);
      return;
    }
    expect(result.status).toBe(307);
    expect(result.headers.get('location')).toContain('/login');
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
  });
});

describe('fresh credentials must not depend on a prior session', () => {
  it.each(['/api/auth/signin', '/api/auth/recovery-callback'])('%s bypasses stale-session refresh and deletion', async path => {
    state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('old refresh throttled', 429) });
    const result = await lms(request('https://lms.elevateforhumanity.org' + path, true, path.endsWith('signin') ? 'POST' : 'GET'));
    expect(result.status).toBe(200);
    expect(result.headers.get('x-middleware-next')).toBe('1');
    expect(result.headers.get('x-middleware-set-cookie')).not.toContain('sb-project-auth-token');
    expect(state.createClient).not.toHaveBeenCalled();
  });
  it('continues refreshing the authenticated me endpoint', async () => {
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: expired() })
      .mockResolvedValueOnce({ data: { user }, error: null });
    const result = await lms(request('https://lms.elevateforhumanity.org/api/auth/me?include=portal'));
    expect(result.status).toBe(200);
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
  });
  it('denies unrelated roles after recovery in Admin', async () => {
    state.role = 'student';
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: expired() })
      .mockResolvedValueOnce({ data: { user }, error: null });
    const result = await admin(request('https://admin.elevateforhumanity.org/api/admin/users'));
    expect(result.status).toBe(403);
  });
  it('returns an API failure rather than login HTML during Admin verification outages', async () => {
    state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError('unavailable', 503, undefined) });
    const result = await admin(request('https://admin.elevateforhumanity.org/api/admin/users'));
    expect(result.status).toBe(503);
    expect(result.headers.get('content-type')).toContain('application/json');
    expect(await result.json()).toMatchObject({ error: 'AUTH_PROVIDER_UNAVAILABLE' });
  });
});

// An error accompanying a user object must never confer identity, even after refresh.
describe('shared verifier rejects contradictory identity responses', () => {
  const client = () => ({ auth: { getUser: state.getUser, getSession: state.getSession, refreshSession: state.refreshSession } }) as any;
  it('rejects a user-shaped result when its verification failed and no refresh is available', async () => {
    const { getVerifiedUser } = await import('@/lib/auth/resolve-session');
    state.getUser.mockResolvedValue({ data: { user }, error: expired() });
    state.getSession.mockResolvedValue({ data: { session: null }, error: null });
    expect(await getVerifiedUser(client())).toMatchObject({ status: 'session_expired', user: null, refreshed: false });
    expect(state.refreshSession).not.toHaveBeenCalled();
  });
  it('does not authorize a user-shaped result after a successful refresh if re-verification failed', async () => {
    const { getVerifiedUser } = await import('@/lib/auth/resolve-session');
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: expired() })
      .mockResolvedValueOnce({ data: { user }, error: expired() });
    expect(await getVerifiedUser(client())).toMatchObject({ status: 'session_expired', user: null });
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
    expect(state.getUser).toHaveBeenCalledTimes(2);
  });
  it('classifies a user-shaped response with a temporary provider failure as unavailable', async () => {
    const { getVerifiedUser } = await import('@/lib/auth/resolve-session');
    state.getUser.mockResolvedValue({ data: { user }, error: new AuthApiError('unavailable', 503, undefined) });
    expect(await getVerifiedUser(client())).toMatchObject({ status: 'verification_unavailable', user: null });
    expect(state.refreshSession).not.toHaveBeenCalled();
  });
  it('accepts only an error-free re-verification after one refresh', async () => {
    const { getVerifiedUser } = await import('@/lib/auth/resolve-session');
    state.getUser.mockResolvedValueOnce({ data: { user }, error: expired() })
      .mockResolvedValueOnce({ data: { user }, error: null });
    expect(await getVerifiedUser(client())).toMatchObject({ status: 'authenticated', user, error: null, refreshed: true });
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
    expect(state.getUser).toHaveBeenCalledTimes(2);
  });
});

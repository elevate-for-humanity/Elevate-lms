// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ signedIn: false, role: 'admin' }));
vi.mock('@/lib/api/admin-ip-guard', () => ({ checkAdminIP: () => null }));
vi.mock('@/lib/auth/privileged-mfa', () => ({
  PRIVILEGED_MFA_ROLES: ['admin', 'super_admin'],
  privilegedMfaEnforcementEnabled: () => false,
}));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => session.signedIn,
  createMiddlewareSupabaseClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'studio-test-user' } }, error: null }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => table === 'profiles'
          ? { maybeSingle: async () => ({ data: { role: session.role } }) }
          : Promise.resolve({ data: [] }),
      }),
    }),
  }),
}));
import { middleware } from '@/apps/admin/middleware';

const studio = 'https://studio.elevateforhumanity.org';
const admin = 'https://admin.elevateforhumanity.org';
const request = (pathname: string, origin = studio) =>
  middleware(new NextRequest(origin + pathname, { headers: { host: new URL(origin).host } }));

beforeEach(() => {
  session.signedIn = false;
  session.role = 'admin';
});

describe('Dev Studio on its dedicated host through Admin middleware', () => {
  it('opens Studio from the dedicated root without changing canonical Admin root', async () => {
    const entry = await request('/');
    expect(entry.status).toBe(307);
    expect(entry.headers.get('location')).toBe(studio + '/studio');
    expect(entry.headers.get('cache-control')).toBe('private, no-store');
    const originalAdmin = await request('/', admin);
    expect(originalAdmin.headers.get('x-middleware-next')).toBe('1');
    expect(originalAdmin.headers.get('location')).toBeNull();
  });

  it('keeps install public but the actual workspace and APIs private', async () => {
    const publicInstall = await request('/studio/install');
    expect(publicInstall.headers.get('x-middleware-next')).toBe('1');
    const privateWorkspace = await request('/studio?mode=work');
    expect(privateWorkspace.status).toBe(307);
    const login = new URL(privateWorkspace.headers.get('location') ?? '');
    expect(login.origin).toBe(studio);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('redirect')).toBe('/studio?mode=work');
    const privateApi = await request('/api/admin/dev-studio/runtime');
    expect(privateApi.status).toBe(401);
    expect((await privateApi.json()).error).toBe('AUTH_REQUIRED');
  });

  it('requires the same Admin role for the Studio routes on both origins', async () => {
    const route = '/api/admin/dev-studio/runtime';
    session.signedIn = true;
    for (const origin of [studio, admin]) {
      session.role = 'student';
      expect((await request(route, origin)).status).toBe(403);
      session.role = 'admin';
      expect((await request(route, origin)).headers.get('x-middleware-next')).toBe('1');
      expect((await request('/studio', origin)).headers.get('x-middleware-next')).toBe('1');
    }
  });
});

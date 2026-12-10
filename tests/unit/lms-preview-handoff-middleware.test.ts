// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => false,
  createMiddlewareSupabaseClient: createClient,
}));

import { middleware } from '../../apps/lms/middleware';
import { createPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';
import { COURSE_PREVIEW_COOKIE } from '@/lib/admin/course-preview-cookie';
import { LEGACY_LMS_ORIGIN } from '@/lib/routing/lms-host';
import { LMS_HOST } from '@/lib/routing/portal-map';
import { PORTAL_PREVIEW_SESSION_COOKIE } from '@/lib/admin/portal-preview';

function request(path: string, cookie?: string) {
  return new NextRequest(`https://lms.elevateforhumanity.org${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

function handoffCookie(token: string) {
  return `${PORTAL_PREVIEW_SESSION_COOKIE}=${token}`;
}

describe('LMS middleware and cross-domain portal previews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'shared-test-signing-key');
    vi.stubEnv('PORTAL_PREVIEW_SIGNING_SECRET', 'legacy-test-signing-key');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps a matching course preview on its original host while requiring ordinary sign-in', async () => {
    const course = '/lms/courses/preview-course/lessons/lesson-one';
    const token = createPortalPreviewHandoff('staff', 'preview-course');
    const headers = { cookie: COURSE_PREVIEW_COOKIE + '=' + token };
    const response = await middleware(new NextRequest(LEGACY_LMS_ORIGIN + course, { headers }));
    const signIn = new URL(response.headers.get('location')!);
    expect(signIn.origin).toBe(LEGACY_LMS_ORIGIN);
    expect(signIn.pathname).toBe('/login');
    expect(signIn.searchParams.get('redirect')).toBe(course);
    const login = await middleware(new NextRequest(signIn, { headers }));
    expect(login.headers.get('location')).toBeNull();
  });

  it.each([['other-course', 60000], ['preview-course', -100]])(
    'redirects a mismatched or expired preview to the canonical course',
    async (target, lifetime) => {
      const path = '/lms/courses/preview-course';
      const token = createPortalPreviewHandoff('staff', String(target), Number(lifetime));
      const response = await middleware(new NextRequest(LEGACY_LMS_ORIGIN + path, {
        headers: { cookie: COURSE_PREVIEW_COOKIE + '=' + token },
      }));
      expect(response.headers.get('location')).toBe(LMS_HOST + path);
    },
  );

  it.each([
    '/program-holder/dashboard',
    '/program-holder/students',
    '/host-shop/dashboard',
    '/apprentice',
    '/lms/dashboard',
  ])('admits %s on a verified signed preview handoff without an LMS session', async (path) => {
    const token = createPortalPreviewHandoff('admin-1', 'holder-1');
    const response = await middleware(request(path, handoffCookie(token)));
    expect(response.headers.get('location')).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it('accepts a signed shop-only handoff within the shop dashboard', async () => {
    const token = createPortalPreviewHandoff('admin-1', 'shop-1');
    const cookie = `elevate_host_shop_preview_session=${token}`;
    const shop = await middleware(request('/host-shop/dashboard/certificates', cookie));
    expect(shop.headers.get('location')).toBeNull();
    const student = await middleware(request('/lms/dashboard', cookie));
    expect(student.headers.get('location')).toContain('/login?redirect=');
  });

  it('still bounces an anonymous Program Holder dashboard request to login', async () => {
    const response = await middleware(request('/program-holder/dashboard'));
    expect(response.headers.get('location')).toContain('/login?redirect=');
    expect(response.headers.get('location')).toContain(
      encodeURIComponent('/program-holder/dashboard'),
    );
  });

  it('rejects a forged preview handoff at the session gate', async () => {
    const token = createPortalPreviewHandoff('admin-1', 'holder-1');
    const [payload] = token.split('.');
    const response = await middleware(
      request('/program-holder/dashboard', handoffCookie(`${payload}.forged-signature`)),
    );
    expect(response.headers.get('location')).toContain('/login?redirect=');
  });

  it('rejects an expired preview handoff at the session gate', async () => {
    const token = createPortalPreviewHandoff('admin-1', 'holder-1', -1_000);
    const response = await middleware(request('/program-holder/dashboard', handoffCookie(token)));
    expect(response.headers.get('location')).toContain('/login?redirect=');
  });

  it('does not extend the handoff bypass to non-preview protected namespaces', async () => {
    const token = createPortalPreviewHandoff('admin-1', 'holder-1');
    const response = await middleware(request('/billing', handoffCookie(token)));
    expect(response.headers.get('location')).toContain('/login?redirect=');
  });
});

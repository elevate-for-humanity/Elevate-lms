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

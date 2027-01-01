// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Store-runtime Invicta checkout proofs (Dec 28, 2026): the store
 * service's middleware redirects every non-allowlisted path to the
 * www origin with a 307. The Invicta store page's own purchase
 * actions — Subscribe (POST /api/apps/invicta/checkout) and the
 * trial start (POST /api/apps/invicta/start-trial) — were missing
 * from the store runtime's app-checkout allowlist, so the browser
 * followed a cross-origin redirect, dropped the response, and the
 * buttons answered only "Failed to fetch": the trial wall's upgrade
 * door could not restore the ability to work. These tests pin the
 * endpoints as store-runtime-allowed while a non-allowlisted API
 * path keeps the redirect.
 */

vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => false,
  createMiddlewareSupabaseClient: vi.fn(),
}));
vi.mock('@/lib/health/public-runtime-service', () => ({
  getPublicRuntimeService: () => 'store',
}));
vi.mock('@/lib/tenant/middleware-tenant-routing', async () => {
  const { NextResponse } = await import('next/server');
  return {
    tenantSlugFromAppHost: () => null,
    hostPageAliasPath: () => null,
    rewriteHostPageAliasRequest: () => null,
    rewriteTenantAppHostRequest: () => null,
    rewriteCustomDomainRequest: () => NextResponse.next(),
  };
});

import { middleware } from '../../apps/marketing/middleware';

function storeRequest(path: string, method = 'POST') {
  return new NextRequest(`https://store.elevateforhumanity.org${path}`, {
    method,
    headers: { host: 'store.elevateforhumanity.org' },
  });
}

beforeEach(() => vi.clearAllMocks());

describe('store runtime middleware — Invicta purchase endpoints', () => {
  it.each([
    '/api/apps/invicta/checkout',
    '/api/apps/invicta/start-trial',
    '/api/apps/upgrade',
    '/api/apps/course-builder/checkout',
  ])('lets %s reach its handler on the store origin (no cross-origin redirect)', async (path) => {
    const response = await middleware(storeRequest(path));
    expect(response.headers.get('location')).toBeNull();
  });

  it('still redirects a non-allowlisted API path to the www origin', async () => {
    const response = await middleware(storeRequest('/api/apps/invicta/jobs'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://www.elevateforhumanity.org/api/apps/invicta/jobs',
    );
  });
});

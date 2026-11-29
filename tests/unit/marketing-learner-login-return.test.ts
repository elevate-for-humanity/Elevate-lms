// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('@/lib/supabase/middleware', () => ({ hasSupabaseAuthCookie: () => false, createMiddlewareSupabaseClient: vi.fn() }));
vi.mock('@/lib/tenant/middleware-tenant-routing', () => ({ rewriteCustomDomainRequest: vi.fn(), rewriteTenantAppHostRequest: vi.fn(), tenantSlugFromAppHost: () => null }));
vi.mock('@/lib/health/public-runtime-service', () => ({ getPublicRuntimeService: () => 'marketing' }));
import { middleware } from '@/apps/marketing/middleware';
import { LMS_HOST, MARKETING_HOST } from '@/lib/routing/portal-map';
import { siteUrls } from '@/lib/utils/site-urls';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { isSharedPostLoginDestination, resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { learnerOnboardingReturn } from '@/lib/routing/learner-onboarding-bridge';

 describe('Marketing-owned learner checklist authentication', () => {
  it.each(['', '/documents', '/complete', '/verify-identity'])('protects checklist%s before page/client fallback loses its owner', async suffix => {
    const destination = `${MARKETING_HOST}/onboarding/learner${suffix}`;
    const result = await middleware(new NextRequest(destination));
    expect(result.status).toBe(307);
    const login = new URL(result.headers.get('location')!);
    expect(login.origin).toBe(new URL(LMS_HOST).origin);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('redirect')).toBe(destination);
  });
  it('repairs the legacy relative page/client login handoff and resumes the verified checklist after login', async () => {
    const result = await middleware(new NextRequest(`${MARKETING_HOST}/login?redirect=%2Fonboarding%2Flearner`));
    const login = new URL(result.headers.get('location')!);
    const requested = login.searchParams.get('redirect')!;
    expect(requested).toBe(`${MARKETING_HOST}/onboarding/learner`);
    // Run the actual sanitizer and role-compatible resolver used by the LMS login.
    expect(validateRedirect(requested, '')).toBe(requested);
    expect(isSharedPostLoginDestination(requested)).toBe(true);
    expect(resolveRoleCompatiblePostLoginUrl(validateRedirect(requested, ''), 'student')).toBe(requested);
  });
  it('supports the configured local Marketing owner without trusting arbitrary loopback ports', () => {
    const expected = 'http://localhost:3000/onboarding/learner';
    expect(learnerOnboardingReturn('/onboarding/learner', 'http://localhost:3000', 'http://localhost:3002')).toBe(expected);
    expect(learnerOnboardingReturn('http://localhost:9999/onboarding/learner', 'http://localhost:3000', 'http://localhost:3002')).toBeNull();
  });
  it.each(['//evil.example/onboarding/learner', 'https://evil.example/onboarding/learner', '/onboarding/learner/unknown', '/onboarding/learner/documents/delete', '/onboarding/learner\\evil', '/onboarding/learner/%2f%2fevil'])('does not grant a shared return to %s', target => {
    expect(learnerOnboardingReturn(target, siteUrls.site, siteUrls.lms)).toBeNull();
    if (target.startsWith('https://')) expect(isSharedPostLoginDestination(target)).toBe(false);
  });
  it('discards caller-selected nested return URLs while preserving allowed checklist context', () => {
    expect(learnerOnboardingReturn('/onboarding/learner?reason=profile_missing&next=https://evil.example', siteUrls.site, siteUrls.lms)).toBe(`${siteUrls.site}/onboarding/learner?reason=profile_missing`);
  });
});

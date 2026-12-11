import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regression: each deployed app owns its authentication boundary. The retired
 * root proxy is not a portal authority in the multi-app architecture.
 */
describe('deployed portal middleware auth coverage', () => {
  const lms = readFileSync(resolve(process.cwd(), 'apps/lms/middleware.ts'), 'utf8');
  const admin = readFileSync(resolve(process.cwd(), 'apps/admin/middleware.ts'), 'utf8');
  const marketing = readFileSync(resolve(process.cwd(), 'apps/marketing/middleware.ts'), 'utf8');
  const marketingHome = readFileSync(resolve(process.cwd(), 'apps/marketing/app/page.tsx'), 'utf8');
  const homeHero = readFileSync(resolve(process.cwd(), 'components/home/PlatformHubHero.tsx'), 'utf8');

  const lmsProtectedPrefixes = [
    '/learner',
    '/lms/dashboard',
    '/lms/courses',
    '/apprentice',
    '/host-shop/dashboard',
    '/parent-portal',
    '/employer',
    '/workforce',
    '/program-holder',
    '/creator',
  ];

  it.each(lmsProtectedPrefixes)('LMS PROTECTED_PREFIXES includes %s', (prefix) => {
    expect(lms).toContain(`'${prefix}'`);
  });

  it.each(['/case-manager', '/workforce-board', '/provider'])(
    'Marketing PROTECTED_PORTAL_PREFIXES includes %s',
    (prefix) => {
      expect(marketing).toContain(`'${prefix}'`);
    },
  );

  it('validates the Supabase user before protected LMS rendering', () => {
    // Session validation runs through the shared resolver, which is the
    // code that calls getUser() (and refreshSession() on an expired
    // token) — the middleware no longer calls getUser() bare.
    const resolver = readFileSync(
      resolve(process.cwd(), 'lib/auth/resolve-session.ts'),
      'utf8',
    );
    expect(resolver).toContain('supabase.auth.getUser()');
    expect(resolver).toContain('supabase.auth.refreshSession()');
    expect(lms).toContain('getVerifiedUser(buildSessionClient())');
    expect(lms).toContain("if (session.status !== 'authenticated') {");
    expect(lms).toContain('redirect.cookies.set(cookie)');
    expect(lms).toContain("X-Robots-Tag', 'noindex, nofollow, noarchive'");
  });

  it('short-circuits anonymous portal requests without caching the decision', () => {
    expect(lms).toContain('if (!hasSupabaseAuthCookie(req)) return redirectToLogin');
    expect(admin).toContain('if (!hasSupabaseAuthCookie(req)) return unauthenticatedRedirect');
    expect(lms).toContain("response.headers.set('Vary', 'Cookie')");
    expect(admin).toContain("response.headers.set('Vary', 'Cookie')");
  });

  it('does not refresh Supabase sessions on public LMS entry points', () => {
    // Session resolution stays scoped to the protected branch, plus the
    // cookie-gated authenticated API namespaces — public entry points
    // (login, host-shop login) never trigger it.
    expect(lms).toMatch(
      /if \(protectedPath && !previewHandoffVerified\) \{[\s\S]*getVerifiedUser\(buildSessionClient\(\)\)/,
    );
    expect(lms).toContain('isAuthenticatedApiPath(pathname) && hasSupabaseAuthCookie(req)');
    expect(lms).not.toContain('hasSupabaseSession || protectedPath');
  });

  it('renders the marketing homepage from the conversion-focused static hero', () => {
    expect(marketingHome).not.toContain('getApprovedHomeHeroAsset');
    expect(marketingHome).toContain('<PlatformHubHero />');
    expect(marketingHome).not.toContain('<HomeHeroVideo');
    expect(homeHero).toContain('Train for your next career.');
    expect(homeHero).toContain('href="/programs"');
    expect(homeHero).not.toContain("fetch('/api/public/home-hero'");
  });

  it('validates the Supabase user before protected Marketing portal rendering', () => {
    // Session resolution goes through the shared resolver (the
    // resolver sweep): a bare getUser() must not reappear here, and a
    // verification outage must surface as its own status, never as a
    // login bounce.
    expect(marketing).toContain('getVerifiedUser(supabase)');
    expect(marketing).not.toContain('supabase.auth.getUser()');
    expect(marketing).toContain("session.status === 'verification_unavailable'");
    expect(marketing).toContain("session.status !== 'authenticated' || !session.user");
    expect(marketing).toContain(
      "response.headers.set('Cache-Control', 'private, no-store, max-age=0')",
    );
  });
});

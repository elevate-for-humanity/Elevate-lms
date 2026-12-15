import { appOrigin, peerOrigin } from './helpers/app-origins';
/**
 * Student login → dashboard → LMS smoke test.
 *
 * Runs against the live site when PLAYWRIGHT_BASE_URL is set to production,
 * or against localhost:3000 when running locally with the dev server.
 *
 * Requires TEST_STUDENT_EMAIL and TEST_STUDENT_PASSWORD to be set for
 * authenticated flow tests. Public-route tests always run.
 *
 * Run against production:
 *   PLAYWRIGHT_BASE_URL=https://www.elevateforhumanity.org \
 *   TEST_STUDENT_EMAIL=test@example.com \
 *   TEST_STUDENT_PASSWORD=... \
 *   pnpm exec playwright test tests/e2e/student-login-flow.spec.ts
 */

import { test, expect } from '@playwright/test';
import { gotoWithRestartTolerance, submitLoginWithRestartTolerance } from './helpers/verified-navigation.mjs';

const BASE = appOrigin('lms');
const MARKETING = appOrigin('marketing');
const STUDENT_EMAIL = process.env.TEST_STUDENT_EMAIL || '';
const STUDENT_PASSWORD = process.env.TEST_STUDENT_PASSWORD || '';
const HAS_CREDENTIALS = !!STUDENT_EMAIL && !!STUDENT_PASSWORD;

// ---------------------------------------------------------------------------
// Public route checks — always run
// ---------------------------------------------------------------------------

test.describe('Public routes', () => {
  test('login page loads and shows email/password fields', async ({ page }) => {
    const res = await gotoWithRestartTolerance(page, `${BASE}/login`);
    expect(res?.status()).toBeLessThan(400);
    await expect(page.locator('input[type="email"], input[name="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test('/learner/dashboard redirects unauthenticated users to /login', async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/learner/dashboard`);
    await expect(page).toHaveURL(/\/login/);
  });

  test('/lms/courses redirects unauthenticated users to /login', async ({ page }) => {
    await page.goto(`${BASE}/lms/courses`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login/);
  });

  test('/unauthorized page renders without 5xx', async ({ page }) => {
    const res = await page.goto(`${BASE}/unauthorized`, { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBeLessThan(500);
  });

  test('/lms/onboarding redirects unauthenticated users to /login', async ({ page }) => {
    // Learner onboarding lives on the LMS origin as /lms/onboarding
    // (apps/lms/app/lms/(app)/onboarding). /onboarding/learner is a
    // Marketing route (apps/marketing/app/onboarding/learner) and 404s on
    // this origin, so it can never redirect to /login here.
    await page.goto(`${BASE}/lms/onboarding`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login/);
  });

  test('Marketing learner onboarding redirects unauthenticated users to /login', async ({ page }) => {
    // Marketing owns the checklist; its protected-route middleware uses the
    // canonical LMS login and preserves the absolute Marketing return URL.
    const marketing = peerOrigin('marketing');
    const response = await page.goto(`${marketing}/onboarding/learner`, { waitUntil: 'domcontentloaded' });
    expect(response, 'Marketing learner onboarding must respond').not.toBeNull();
    await expect(page).toHaveURL(url =>
      url.origin === new URL(peerOrigin('lms')).origin &&
      url.pathname === '/login' &&
      url.searchParams.get('redirect') === `${marketing}/onboarding/learner`,
    );
  });
});

// ---------------------------------------------------------------------------
// Authenticated student flow — requires TEST_STUDENT_EMAIL + TEST_STUDENT_PASSWORD
// ---------------------------------------------------------------------------

test.describe('Authenticated student flow', () => {
  test.skip(!HAS_CREDENTIALS, 'Set TEST_STUDENT_EMAIL and TEST_STUDENT_PASSWORD to run');

  test.beforeEach(async ({ page }) => {
    // Log in before each test in this suite
    await gotoWithRestartTolerance(page, `${BASE}/login`);
    await page.locator('input[type="email"], input[name="email"]').first().fill(STUDENT_EMAIL);
    await page.locator('input[type="password"]').first().fill(STUDENT_PASSWORD);
    await submitLoginWithRestartTolerance(page, `${BASE}/login`,
      () => page.locator('button[type="submit"]').first().click(), {
        expectedDestination: url => !url.pathname.includes('/login'),
      });
  });

  test('student lands on /learner/dashboard or /onboarding after login', async ({ page }) => {
    const url = page.url();
    const isExpectedDestination =
      url.includes('/learner/dashboard') ||
      url.includes('/onboarding') ||
      url.includes('/lms');
    expect(
      isExpectedDestination,
      `Unexpected post-login destination: ${url}`,
    ).toBe(true);
  });

  test('student does NOT land on /unauthorized after login', async ({ page }) => {
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('/learner/dashboard is accessible after login (no redirect to /unauthorized)', async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/learner/dashboard`);
    expect(page.url()).not.toContain('/unauthorized');
    expect(page.url()).not.toContain('/login');
  });

  test('/learner/dashboard renders student content', async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/learner/dashboard`);
    // Keep the same content requirement while waiting for the learner view to render.
    await expect(page.locator('body'), 'Dashboard body has no student content')
      .toContainText(/dashboard|course|program|welcome|progress|enrollment/i);
  });

  test('profile_missing redirect reaches the Marketing learner checklist, not /unauthorized', async ({ page }) => {
    // resolveLandingDestination sends a signed-in account without a profile to
    // /onboarding/learner on the LMS origin, where the learner onboarding bridge
    // (apps/lms/app/onboarding/learner) hands off to the Marketing-owned checklist.
    // /lms/onboarding is the separate role-gated LMS checklist and never bridges.
    // The opening navigation carries the standard one-time dev-server restart
    // tolerance (see gotoWithRestartTolerance above).
    await gotoWithRestartTolerance(page, `${BASE}/onboarding/learner?reason=profile_missing`);
    // toHaveURL(predicate) also waits for the load event, which the image-heavy
    // Marketing checklist can miss within the expect timeout on a dev server;
    // the URL contract only needs the committed navigation.
    await page.waitForURL(
      url => url.origin === new URL(MARKETING).origin && url.pathname === '/onboarding/learner' && url.searchParams.get('reason') === 'profile_missing',
      { waitUntil: 'commit' },
    );
    await expect(page.getByRole('heading', { level: 1, name: /Welcome to/ })).toBeVisible();
    expect(page.url()).not.toContain('/unauthorized');
    await page.waitForLoadState('load');
    const status = await page.evaluate(() => document.readyState);
    expect(status).toBe('complete');
  });
});

// ---------------------------------------------------------------------------
// Enrollment state gate — verify proxy redirects work correctly
// ---------------------------------------------------------------------------

test.describe('Enrollment gate redirects', () => {
  test.skip(!HAS_CREDENTIALS, 'Set TEST_STUDENT_EMAIL and TEST_STUDENT_PASSWORD to run');

  test.beforeEach(async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/login`);
    await page.locator('input[type="email"], input[name="email"]').first().fill(STUDENT_EMAIL);
    await page.locator('input[type="password"]').first().fill(STUDENT_PASSWORD);
    await submitLoginWithRestartTolerance(page, `${BASE}/login`,
      () => page.locator('button[type="submit"]').first().click(), {
        expectedDestination: url => !url.pathname.includes('/login'),
      });
  });

  test('/lms/courses does not return 5xx for authenticated student', async ({ page }) => {
    const res = await page.goto(`${BASE}/lms/courses`, { waitUntil: 'domcontentloaded' });
    // May redirect to /learner/dashboard?access=pending or render courses —
    // either is correct. What must NOT happen is a 5xx or /unauthorized.
    expect(res?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('student with active enrollment can reach /lms without loop', async ({ page }) => {
    // Navigate to LMS and verify we don't end up in an infinite redirect
    let redirectCount = 0;
    page.on('response', res => {
      if (res.status() === 307 || res.status() === 302) redirectCount++;
    });
    await page.goto(`${BASE}/lms/courses`, { waitUntil: 'networkidle' });
    expect(redirectCount, 'Too many redirects — possible redirect loop').toBeLessThan(5);
  });
});

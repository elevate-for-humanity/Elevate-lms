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

import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const BASE = appOrigin('lms');
const MARKETING = appOrigin('marketing');
const STUDENT_EMAIL = process.env.TEST_STUDENT_EMAIL || '';
const STUDENT_PASSWORD = process.env.TEST_STUDENT_PASSWORD || '';
const HAS_CREDENTIALS = !!STUDENT_EMAIL && !!STUDENT_PASSWORD;

// A navigation failure that a dev-server restart or a cold-route compile
// under load can produce: the connection drops, or the server does not
// commit/respond before the navigation timeout. Mirrors the transient
// classification in tests/e2e/portal-responsive-design.spec.ts, which
// mirrors tests/e2e/public-site.spec.ts.
const NAVIGATION_TRANSIENT_MESSAGE =
  /ERR_ABORTED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ECONNRESET|ERR_CONNECTION_REFUSED|ECONNREFUSED|socket hang up|(?:page\.goto|page\.waitForLoadState): Timeout \d+ms exceeded/i;

// Poll an app origin until it answers again (bounded). This is the
// condition a navigation retry actually needs after a dev-server
// restart — the server accepting requests again.
async function waitForAppReady(request: APIRequestContext, origin: string): Promise<boolean> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await request.get(`${origin}/`, { maxRedirects: 5, timeout: 5_000 });
      if (response.status() < 400) return true;
    } catch {
      // Server is down or still restarting; keep polling until the deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

// One navigation with the sibling-standard restart tolerance: a transient
// failure waits until the origin answers again and re-navigates once; a
// second transient failure (or any non-transient failure) throws.
// Run 49354858769 (Dec 14, PR #3333 head 8ca0714b, shard 4/4): the LMS dev
// server logged its memory-threshold restart at 19:45:07.279Z and the
// profile_missing test's bare goto was refused 0.85s later
// (ERR_CONNECTION_REFUSED at 19:45:08.127Z), while the listener was down.
async function gotoWithRestartTolerance(page: Page, url: string) {
  try {
    return await page.goto(url, { waitUntil: 'domcontentloaded' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!NAVIGATION_TRANSIENT_MESSAGE.test(message)) throw error;
    const ready = await waitForAppReady(page.request, new URL(url).origin);
    if (!ready) throw error;
    return page.goto(url, { waitUntil: 'domcontentloaded' });
  }
}

// ---------------------------------------------------------------------------
// Public route checks — always run
// ---------------------------------------------------------------------------

test.describe('Public routes', () => {
  test('login page loads and shows email/password fields', async ({ page }) => {
    const res = await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBeLessThan(400);
    await expect(page.locator('input[type="email"], input[name="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test('/learner/dashboard redirects unauthenticated users to /login', async ({ page }) => {
    await page.goto(`${BASE}/learner/dashboard`, { waitUntil: 'domcontentloaded' });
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
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await page.locator('input[type="email"], input[name="email"]').first().fill(STUDENT_EMAIL);
    await page.locator('input[type="password"]').first().fill(STUDENT_PASSWORD);
    await page.locator('button[type="submit"]').first().click();
    // Wait for navigation away from /login
    await page.waitForURL(url => !url.pathname.includes('/login'), { timeout: 15000 });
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
    await page.goto(`${BASE}/learner/dashboard`, { waitUntil: 'domcontentloaded' });
    expect(page.url()).not.toContain('/unauthorized');
    expect(page.url()).not.toContain('/login');
  });

  test('/learner/dashboard renders student content', async ({ page }) => {
    await page.goto(`${BASE}/learner/dashboard`, { waitUntil: 'domcontentloaded' });
    // Should show some student-facing content — not an error page
    const body = await page.locator('body').textContent();
    const hasStudentContent =
      /dashboard|course|program|welcome|progress|enrollment/i.test(body ?? '');
    expect(hasStudentContent, 'Dashboard body has no student content').toBe(true);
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
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await page.locator('input[type="email"], input[name="email"]').first().fill(STUDENT_EMAIL);
    await page.locator('input[type="password"]').first().fill(STUDENT_PASSWORD);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL(url => !url.pathname.includes('/login'), { timeout: 15000 });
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

import { appOrigin, peerOrigin } from './helpers/app-origins';
import { waitForHydratedForm } from './helpers/form-hydration';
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
  /ERR_ABORTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|ECONNRESET|ERR_CONNECTION_REFUSED|ECONNREFUSED|socket hang up|(?:page\.goto|page\.waitForLoadState): Timeout \d+ms exceeded/i;

// Poll an app origin until it answers again (bounded). This is the
// condition a navigation retry actually needs after a dev-server
// restart — the server accepting requests again.
async function waitForAppReady(request: APIRequestContext, origin: string): Promise<boolean> {
  // Bounded by the per-test budget below (120s), not 120s on its own:
  // a poll that outlives the test timeout can never reach the retry.
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      // /api/version, not /: polling the root recompiles/renders the
      // homepage on the memory-pressured server we are waiting to recover.
      const response = await request.get(`${origin}/api/version`, { timeout: 5_000 });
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
  for (let attempt = 1; ; attempt += 1) {
    let response: Awaited<ReturnType<Page['goto']>>;
    try {
      // 30s navigation budget (not the 60s test budget) so a transient
      // failure still leaves room for the wait-and-retry below.
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 2 || !NAVIGATION_TRANSIENT_MESSAGE.test(message)) throw error;
      const ready = await waitForAppReady(page.request, new URL(url).origin);
      if (!ready) throw error;
      continue;
    }
    // Chromium can also COMMIT its own error page (chrome-error://) when a
    // dev-server restart drops the connection mid-navigation: goto resolves
    // instead of throwing, and the login form assertion then fails against
    // the browser's error document (shard 4/4, 2026-12-17, immediately after
    // a [next-lms] memory-threshold restart). That commit is the same
    // restart transient seen from the other side, so it earns the same
    // wait-for-ready + one re-navigation; a second error page is a real
    // failure and throws with the target named.
    if (!page.url().startsWith('chrome-error://')) return response;
    if (attempt >= 2) {
      throw new Error(`Navigation to ${url} landed on a browser error page after a retry`);
    }
    const ready = await waitForAppReady(page.request, new URL(url).origin);
    if (!ready) {
      throw new Error(`Navigation to ${url} landed on a browser error page and the server did not recover`);
    }
  }
}


// Shared student sign-in. Synchronization defects in the previous inline
// copies: (1) no hydration wait — a pre-hydration fill is wiped / the click
// submits natively; (2) waitForURL defaulted to the load event with a 15s
// budget — the dashboard streams cards and PARIS polling, so load can miss
// 15s on a loaded dev server after the URL contract is already met. Wait
// for commit (the URL contract) with the sibling 30s budget instead.
async function loginAsStudent(page: Page) {
  const submit = page.locator('button[type="submit"]').first();
  async function prepareForm() {
    await gotoWithRestartTolerance(page, `${BASE}/login`);
  // The hydration poll alone cannot distinguish "form rendered, JS never
  // hydrated" from "no form at all" (redirect/error page): evaluate on a
  // missing element just polls false for 60s. Assert the form exists
  // first so each failure names itself.
    await expect(submit, `Login submit not rendered at ${page.url()}`).toBeVisible({ timeout: 30_000 });
  // A dev-server restart during hydration kills the JS bundle load and
  // the server-rendered form never hydrates. Track same-origin failures
  // during the wait; only an observed outage (or an origin that no
  // longer answers) earns one reload + re-wait. Hydration failing with
  // no outage is a real JS failure and throws unchanged.
  let outage = false;
  const onRequestFailed = (request: import('@playwright/test').Request) => {
    try {
      if (new URL(request.url()).origin === new URL(BASE).origin) outage = true;
    } catch { /* non-URL request */ }
  };
    page.on('requestfailed', onRequestFailed);
    try {
      await waitForHydratedForm(submit);
    } catch (error) {
      if (!outage && (await waitForAppReady(page.request, BASE))) throw error;
      if (!(await waitForAppReady(page.request, BASE))) throw error;
      await gotoWithRestartTolerance(page, `${BASE}/login`);
      await expect(submit, `Login submit not rendered at ${page.url()}`).toBeVisible({ timeout: 30_000 });
      await waitForHydratedForm(submit);
    } finally {
      page.off('requestfailed', onRequestFailed);
    }
    await page.locator('input[type="email"], input[name="email"]').first().fill(STUDENT_EMAIL);
    await page.locator('input[type="password"]').first().fill(STUDENT_PASSWORD);
  }
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await prepareForm();
    await submit.click();
    try {
      await page.waitForURL(url => !url.pathname.includes('/login'), {
        timeout: 30_000,
        waitUntil: 'commit',
      });
      return;
    } catch (error) {
      // A memory-threshold dev-server restart can accept the click and
      // disappear before committing the redirect. Retry the whole hydrated
      // submission once, but only after the LMS health endpoint recovers.
      if (attempt === 2 || !(await waitForAppReady(page.request, BASE))) throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// Public route checks — always run
// ---------------------------------------------------------------------------

test.describe('Public routes', () => {
  // Restart tolerance (30s goto + ready poll + 30s retry) cannot fit the
  // 60s default test budget; same reason portal certify uses 240s.
  test.beforeEach(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
  });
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
    await gotoWithRestartTolerance(page, `${BASE}/lms/courses`);
    await expect(page).toHaveURL(/\/login/);
  });

  test('/unauthorized page renders without 5xx', async ({ page }) => {
    const res = await gotoWithRestartTolerance(page, `${BASE}/unauthorized`);
    expect(res?.status()).toBeLessThan(500);
  });

  test('/lms/onboarding redirects unauthenticated users to /login', async ({ page }) => {
    // Learner onboarding lives on the LMS origin as /lms/onboarding
    // (apps/lms/app/lms/(app)/onboarding). /onboarding/learner is a
    // Marketing route (apps/marketing/app/onboarding/learner) and 404s on
    // this origin, so it can never redirect to /login here.
    await gotoWithRestartTolerance(page, `${BASE}/lms/onboarding`);
    await expect(page).toHaveURL(/\/login/);
  });

  test('Marketing learner onboarding redirects unauthenticated users to /login', async ({ page }) => {
    // Marketing owns the checklist; its protected-route middleware uses the
    // canonical LMS login and preserves the absolute Marketing return URL.
    const marketing = peerOrigin('marketing');
    const response = await gotoWithRestartTolerance(page, `${marketing}/onboarding/learner`);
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

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.setTimeout(240_000);
    await loginAsStudent(page);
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
    // Should show some student-facing content — not an error page
    await expect
      .poll(
        async () =>
          /dashboard|course|program|welcome|progress|enrollment/i.test(
            (await page.locator('body').textContent()) ?? '',
          ),
        { message: 'Dashboard body has no student content', timeout: 30_000 },
      )
      .toBe(true);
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
      url => {
        if (url.origin !== new URL(MARKETING).origin) return false;
        if (url.pathname !== '/onboarding/learner') return false;
        if (url.searchParams.get('reason') !== 'profile_missing') return false;
        // The checklist may stamp its audience as profile=student; that
        // extra parameter is part of the contract, not a mismatch. Any
        // other parameter (or a different profile) still fails.
        const profile = url.searchParams.get('profile');
        if (profile !== null && profile !== 'student') return false;
        return [...url.searchParams.keys()].every(key => key === 'reason' || key === 'profile');
      },
      { waitUntil: 'commit', timeout: 30_000 },
    );
    await expect(page.getByRole('heading', { level: 1, name: /Welcome to/ })).toBeVisible({ timeout: 30_000 });
    expect(page.url()).not.toContain('/unauthorized');
    // Certify the rendered document, not the load event: the image-heavy
    // checklist can miss 'load' on a dev server (see above) long after
    // the heading contract is met, and an unbounded load wait consumed
    // the test budget. readyState past 'loading' proves parsing finished.
    await expect
      .poll(() => page.evaluate(() => document.readyState), { timeout: 30_000 })
      .not.toBe('loading');
  });
});

// ---------------------------------------------------------------------------
// Enrollment state gate — verify proxy redirects work correctly
// ---------------------------------------------------------------------------

test.describe('Enrollment gate redirects', () => {
  test.skip(!HAS_CREDENTIALS, 'Set TEST_STUDENT_EMAIL and TEST_STUDENT_PASSWORD to run');

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.setTimeout(240_000);
    await loginAsStudent(page);
  });

  test('/lms/courses does not return 5xx for authenticated student', async ({ page }) => {
    const res = await gotoWithRestartTolerance(page, `${BASE}/lms/courses`);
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
    // Not networkidle: it rarely fires in dev (HMR socket, PARIS polling),
    // so the goto itself timed out. Server redirects precede
    // domcontentloaded, so the redirect count is already final here; a
    // loop would fail the navigation with ERR_TOO_MANY_REDIRECTS.
    await gotoWithRestartTolerance(page, `${BASE}/lms/courses`);
    expect(redirectCount, 'Too many redirects — possible redirect loop').toBeLessThan(5);
  });
});


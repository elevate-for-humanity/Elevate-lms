import { appOrigin, peerOrigin } from './helpers/app-origins';
import { waitForHydratedForm } from './helpers/form-hydration';
import { navigateLoginWithRecovery } from './helpers/login-navigation';
import { test, expect, type APIRequestContext, type Page, type Request } from '@playwright/test';

const BASE = appOrigin('lms');
const ADMIN_BASE = peerOrigin('admin');
const MARKETING_BASE = peerOrigin('marketing');

const creds = {
  apprentice: [process.env.E2E_APPRENTICE_EMAIL || '', process.env.E2E_APPRENTICE_PASSWORD || ''],
  hostShop: [process.env.E2E_HOST_SHOP_EMAIL || '', process.env.E2E_HOST_SHOP_PASSWORD || ''],
  learner: [process.env.E2E_LEARNER_EMAIL || '', process.env.E2E_LEARNER_PASSWORD || ''],
  programHolder: [
    process.env.E2E_PROGRAM_HOLDER_EMAIL || '',
    process.env.E2E_PROGRAM_HOLDER_PASSWORD || '',
  ],
  employer: [process.env.E2E_EMPLOYER_EMAIL || '', process.env.E2E_EMPLOYER_PASSWORD || ''],
  instructor: [process.env.E2E_INSTRUCTOR_EMAIL || '', process.env.E2E_INSTRUCTOR_PASSWORD || ''],
  staff: [process.env.E2E_STAFF_EMAIL || '', process.env.E2E_STAFF_PASSWORD || ''],
  caseManager: [
    process.env.E2E_CASE_MANAGER_EMAIL || '',
    process.env.E2E_CASE_MANAGER_PASSWORD || '',
  ],
  admin: [process.env.E2E_ADMIN_EMAIL || '', process.env.E2E_ADMIN_PASSWORD || ''],
} as const;

async function login(page: Page, loginBase: string, email: string, password: string) {
  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  const submit = page.locator('button[type="submit"]').first();
  // A dev-server Fast Refresh full reload can remount the form after it was
  // filled, so the submit posts empty fields. Reload and retry the sign-in.
  for (let attempt = 1; ; attempt += 1) {
    const response = await navigateLoginWithRecovery(
      loginBase,
      () => page.goto(`${loginBase}/login`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      }),
      () => waitForAppReady(page.request, new URL(loginBase).origin),
    );
    expect(response?.status() ?? 200, `${loginBase}/login returned a server error`).toBeLessThan(500);
    // A slow earlier attempt may already have established the session.
    if (attempt > 1 && !/\/login(?:\/|$)/.test(new URL(page.url()).pathname)) break;
    await expect(emailInput).toBeVisible({ timeout: 15_000 });
    await expect(passwordInput).toBeVisible({ timeout: 15_000 });
    await expect(submit).toBeVisible({ timeout: 15_000 });
    await expect(emailInput).toBeEnabled({ timeout: 20_000 });
    await expect(passwordInput).toBeEnabled({ timeout: 20_000 });
    await expect(submit).toBeEnabled({ timeout: 20_000 });
    await waitForHydratedForm(submit);
    await emailInput.fill(email);
    await passwordInput.fill(password);
    await expect(emailInput).toHaveValue(email);
    // Never pass the password to a matcher: failure reports would print it.
    expect(
      (await passwordInput.inputValue()) === password,
      'Password field did not retain the filled value',
    ).toBe(true);
    // A dev server restart can interrupt the dashboard GET after login.
    // Track only the current top-level navigation. Never replay the sign-in POST.
    let interrupted = '';
    const onFailure = (request: Request) => {
      if (!request.isNavigationRequest() || request.method() !== 'GET' ||
          request.frame() !== page.mainFrame()) return;
      const url = new URL(request.url());
      if (url.origin === new URL(loginBase).origin && !/^\/(login|unauthorized)(\/|$)/.test(url.pathname) &&
          /ERR_CONNECTION_(RESET|REFUSED|CLOSED)|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED_ENCODING|ECONNRESET|ECONNREFUSED/i.test(request.failure()?.errorText ?? '')) {
        interrupted = url.href;
      }
    };
    page.on('requestfailed', onFailure);
    try {
      await submit.click();
      // A navigation handled by the installed PWA worker can reject waitForURL even
      // after the browser reaches the authenticated destination. Polling the actual
      // location verifies the user-visible result without coupling auth to the
      // navigation transport.
      await expect
        .poll(() => interrupted || new URL(page.url()).pathname, {
          message: `${loginBase} did not leave the login route`,
          timeout: attempt < 3 ? 30_000 : 60_000,
        })
        .not.toMatch(/\/login(?:\/|$)/);
      if (!interrupted) {
        await waitForWorkspace(page);
        return;
      }
    } catch (error) {
      // Only a remounted login form with cleared fields permits another submit.
      if (!interrupted) {
        if (attempt >= 3 || !/^\/login(?:\/|$)/.test(new URL(page.url()).pathname) ||
            !(await passwordInput.isVisible()) || (await passwordInput.inputValue()) !== '') throw error;
        continue;
      }
    } finally {
      page.off('requestfailed', onFailure);
    }
    const ready = await waitForAppReady(page.request, new URL(interrupted).origin);
    expect(ready, 'Dashboard server did not recover after the connection dropped').toBe(true);
    const recovered = await page.goto(interrupted, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    expect(recovered?.ok(), 'Dashboard navigation did not recover').toBe(true);
    break;
  }
  await waitForWorkspace(page);
}

async function assertWorkspace(page: Page) {
  await page.waitForLoadState('domcontentloaded', { timeout: 30_000 });
  expect(new URL(page.url()).pathname).not.toMatch(/^\/(login|unauthorized)(\/|$)/);
  await expect(page.locator('[data-elevate-dashboard-content]:visible')).toBeVisible({ timeout: 30_000 });
}

async function waitForWorkspace(page: Page) {
  try {
    await assertWorkspace(page);
  } catch (error) {
    // The post-login landing can be the LMS root error boundary instead of
    // the dashboard shell when a dev-server memory-threshold restart aborts
    // a Supabase query under post-restart load — the exact failure
    // isLmsErrorBoundary/navigateDashboard below already retries for direct
    // navigations (run 49354858769), and the Employer certification hit it
    // on the login path on 2026-12-17, where waitForWorkspace had no retry.
    // The sign-in POST already established the session, so the recovery is
    // a plain reload (GET) after the server answers again — never a replay
    // of the POST — and every assertion in assertWorkspace runs unchanged
    // on the reloaded page. Any other failure rethrows as before.
    if (!(await isLmsErrorBoundary(page))) throw error;
    const ready = await waitForAppReady(page.request, new URL(page.url()).origin);
    if (!ready) throw error;
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
    await assertWorkspace(page);
  }
}

// A navigation failure that a dev-server restart or a cold-route compile
// under load can produce: the connection drops, or the server does not
// commit/respond before the navigation timeout. Mirrors the transient
// classification in tests/e2e/public-site.spec.ts.
const NAVIGATION_TRANSIENT_MESSAGE =
  /ERR_ABORTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|ECONNRESET|ERR_CONNECTION_REFUSED|ECONNREFUSED|socket hang up|(?:page\.goto|page\.waitForLoadState): Timeout \d+ms exceeded/i;

// Poll an app origin until it answers again (bounded). This is the
// condition the navigation retry below actually needs — the server
// accepting requests — replacing the blind 1s sleep the retry used to
// take before re-navigating into the same unresponsive window (run
// 48935580049, Dec 12: /program-holder/students never committed within
// 30s on either attempt while the LMS dev server was saturated, and the
// Program Holder / Staff / Case Manager certifications all flaked).
async function waitForAppReady(request: APIRequestContext, origin: string): Promise<boolean> {
  // Bounded well inside the calling test's budget: a 120s poll after a
  // 45s navigation timeout and sign-in outlived the Studio test's 180s
  // budget, so the test timeout closed the page (page.goto: Target page,
  // context or browser has been closed) before the retry could run.
  // Mirrors the 45s bound in student-login-flow.spec.ts.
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

// The LMS root error boundary (apps/lms/app/error.tsx) is a content-level
// transient the transport classifier below cannot see: the navigation
// commits, the response is under 500, and no request fails at the
// transport layer, yet the page is the boundary instead of the dashboard
// shell. Run 49354858769 (Dec 14, PR #3333 head 8ca0714b, shard 4/4):
// after the LMS dev server's memory-threshold restart (19:35:22Z), a
// Supabase query was aborted under the post-restart load and requireRole
// threw ROLE_LOOKUP_UNAVAILABLE (lib/auth/require-role.ts:154); the
// browser held the boundary page — the shard artifact's error-context.md
// carries the same digest 4104426909 as the server-side throw — and the
// shell assertion timed out with no retry, because nothing transport-level
// had failed. Landing on the boundary once earns the same wait-and-retry
// as a dropped connection; landing on it twice fails exactly as before.
async function isLmsErrorBoundary(page: Page): Promise<boolean> {
  try {
    const heading = page
      .locator('section[role="alert"] h1')
      .filter({ hasText: 'We could not load this portal screen.' });
    return (await heading.count()) > 0;
  } catch {
    return false;
  }
}

// The Admin root error boundary (components/admin/AdminErrorBoundary.tsx)
// is the same content-level transient on the Admin app: the navigation
// commits, but a page-level throw renders the boundary instead of the
// dashboard shell, so the shell assertion fails with no transport error
// in the message and the retry above never engaged. Run 50302612861
// shard 4/4: under post-restart load the Admin server logged supabase
// circuit-breaker failures and requireRole threw ROLE_LOOKUP_UNAVAILABLE
// in PhonePage (apps/admin/app/phone/page.tsx), leaving /phone on this
// boundary with a shell count of 0 for the full assertion window.
// Landing on it earns the same wait-and-retry as the LMS boundary;
// landing on it twice fails exactly as before.
async function isAdminErrorBoundary(page: Page): Promise<boolean> {
  try {
    const heading = page
      .locator('div[role="alert"] h2')
      .filter({ hasText: 'Dashboard records could not load' });
    return (await heading.count()) > 0;
  } catch {
    return false;
  }
}

async function navigateDashboard(page: Page, target: string) {
  let response: Awaited<ReturnType<Page['goto']>> = null;
  let lastNavigationError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      // Installed service workers and slower mobile WebKit can delay the
      // DOMContentLoaded navigation signal after the destination has committed.
      // Certify the rendered document, not that transport-level timing detail.
      response = null;
      response = await page.goto(target, { waitUntil: 'commit', timeout: 30_000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 30_000 });
      // The router can commit a 200 shell before the server drops its streamed
      // response. Keep the single-shell assertion inside the transport check.
      expect(response?.status() ?? 200, `${target} returned server error`).toBeLessThan(500);
      expect(
import { Page, type APIRequestContext, type APIResponse, type Response } from '@playwright/test';
import { provisionedIdentity } from './e2e/helpers/qa-identity';

// A navigation failure a `next dev` memory-threshold restart can produce
// (playwright.config.ts, DEV_SERVER_HEAP_MB): Next exits with code 77 past
// 80% of its heap ceiling, the CLI relaunches it, and in-flight requests
// die with ECONNRESET / ERR_CONNECTION_REFUSED while every route goes
// cold. ("Target page...has been closed" is deliberately NOT on the
// list: that is the test's own teardown, and retrying it fabricates
// passes out of a dead context.) "Execution context was destroyed" is
// the same restart event seen from
// page.evaluate when the document is replaced mid-check. Mirrors the
// restart handling already proven in tests/e2e/public-site.spec.ts,
// course-builder.spec.ts and portal-responsive-design.spec.ts; specs
// without it (homepage-mobile-curation, admin-portal, student-portal
// login) failed shard 4 on the restart itself, before any assertion.
export const RESTART_TRANSIENT_MESSAGE =
  /ERR_ABORTED|ERR_FAILED|ERR_CONNECTION_(?:RESET|REFUSED|CLOSED)|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_TIMED_OUT|ECONNRESET|ECONNREFUSED|socket hang up|Execution context was destroyed|(?:page\.goto|page\.waitForLoadState): Timeout \d+ms exceeded/i;

export function isRestartTransient(error: unknown): boolean {
  return RESTART_TRANSIENT_MESSAGE.test(
    error instanceof Error ? error.message : String(error),
  );
}

// Poll the cheap build-identity route, not the target page: compiling /
// rendering a real route every 2s adds heap growth to a server that is
// already restarting under memory pressure. Any non-5xx answer proves
// the listener and Next are accepting requests again.
export async function waitForServerReady(
  page: Page,
  origin: string | null,
  timeoutMs = 60_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await page.request.get(
        origin ? `${origin}/api/version` : '/api/version',
        { maxRedirects: 5, timeout: 5_000 },
      );
      const ready = response.status() < 500;
      await response.dispose();
      if (ready) return true;
    } catch {
      // Server is down or still restarting; keep polling until deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

function originOf(page: Page, url: string): string | null {
  try {
    return new URL(url, page.url()).origin;
  } catch {
    return null;
  }
}

// Restart-tolerant navigation. Only a restart-transient failure earns a
// retry, and only after the server demonstrably answers again; a real
// navigation failure, or a server that never recovers, rethrows the
// original error unchanged. Callers keep every assertion on the final
// response/page, so nothing is weakened. (The previous version retried
// any error after a blind 2s sleep and then waited for networkidle,
// which both masked real failures and burned the test budget while the
// server was still down.)
export async function gotoWithRetry(
  page: Page,
  url: string,
  retries = 2,
): Promise<Response | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    } catch (error) {
      if (attempt >= retries || !isRestartTransient(error)) throw error;
      if (!(await waitForServerReady(page, originOf(page, url)))) throw error;
    }
  }
}

// Re-run a whole check (which must start by navigating) when a dev-server
// restart interrupts it mid-assertion — e.g. page.evaluate reporting
// "Execution context was destroyed" after the document was replaced.
// Assertions are identical on every attempt; a non-transient failure, or
// a failure on the last attempt, propagates unchanged.
export async function withRestartRetry<T>(
  page: Page,
  check: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await check();
    } catch (error) {
      if (attempt >= attempts || !isRestartTransient(error)) throw error;
      const origin = originOf(page, page.url());
      if (!(await waitForServerReady(page, origin))) throw error;
    }
  }
}

// Restart-tolerant API GET. Mirrors the getWithRestartTolerance proven
// in tests/e2e/public-site.spec.ts: only a restart-transient transport
// failure earns a retry, and only after the origin demonstrably answers
// /api/version again; a real failure, or a server that never recovers,
// rethrows the original error unchanged. GETs only — submissions are
// never replayed (see tests/e2e/helpers/login-navigation.ts).
export async function getWithRestartTolerance(
  request: APIRequestContext,
  url: string,
  options?: Parameters<APIRequestContext['get']>[1],
  attempts = 3,
): Promise<APIResponse> {
  let versionUrl = '/api/version';
  try {
    versionUrl = `${new URL(url).origin}/api/version`;
  } catch {
    // Relative URL: the request context's baseURL resolves the probe too.
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await request.get(url, options);
    } catch (error) {
      if (attempt >= attempts || !isRestartTransient(error)) throw error;
      const deadline = Date.now() + 60_000;
      let ready = false;
      while (Date.now() < deadline && !ready) {
        try {
          const probe = await request.get(versionUrl, {
            maxRedirects: 5,
            timeout: 5_000,
          });
          ready = probe.status() < 500;
          await probe.dispose();
        } catch {
          // Server is down or still restarting; keep polling until deadline.
        }
        if (!ready) await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
      if (!ready) throw error;
    }
  }
}

export async function waitForElement(page: Page, selector: string, timeout = 10000) {
  return page.locator(selector).first().waitFor({ state: 'visible', timeout });
}

export function hasTestCredentials(): boolean {
  return (
    provisionedIdentity(process.env.TEST_STUDENT_EMAIL, process.env.TEST_STUDENT_PASSWORD) !== null
  );
}

export async function loginAsStudent(page: Page): Promise<boolean> {
  const identity = provisionedIdentity(
    process.env.TEST_STUDENT_EMAIL,
    process.env.TEST_STUDENT_PASSWORD,
  );

  if (!identity) {
    return false;
  }
  const { email, password } = identity;

  // A restart landing on the login navigation (connection refused while
  // the LMS server relaunches) is a harness transient, not a login
  // failure; gotoWithRetry waits the restart out. The selector budget
  // covers the cold /login compile on the relaunched server.
  await gotoWithRetry(page, '/login');
  await page.waitForSelector('input[type="email"], input[name="email"]', { timeout: 30_000 });

  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"], input[name="password"]').first();
  const submitButton = page.locator('button[type="submit"]').first();

  await emailInput.fill(email);
  await passwordInput.fill(password);
  await submitButton.click();

  await page.waitForURL(/\/(lms|dashboard|home)/, { timeout: 30000 }).catch(() => {});

  return true;
}

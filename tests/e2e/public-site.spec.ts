import path from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Response,
  type ConsoleMessage,
  type Route,
} from '@playwright/test';

const CRITICAL_PUBLIC_ROUTES = [
  '/',
  '/about',
  '/contact',
  '/programs',
  '/apprenticeships',
  '/funding',
  '/for-students',
  '/for-employers',
  '/partners',
  '/testing',
  '/testing/workkeys',
  '/pricing',
  '/apply',
  '/apply/student',
  '/apply/status',
  '/support',
  '/login',
];

const CRITICAL_PROGRAM_ROUTES = [
  '/programs/barber-apprenticeship',
  '/programs/cdl-training',
  '/programs/bookkeeping',
  '/programs/business-management',
  '/programs/medical-assistant',
  '/programs/phlebotomy-technician',
  '/programs/hvac-technician',
];

const FORBIDDEN_PLACEHOLDERS = [
  '123 Main St',
  'Columbia, MD',
  '21044',
  'Lorem ipsum',
  'TODO:',
  '[object Object]',
];

function isInternalHref(href: string | null): href is string {
  return Boolean(
    href &&
    href.startsWith('/') &&
    !href.startsWith('//') &&
    !href.startsWith('/api/') &&
    !href.startsWith('/_next/') &&
    !href.includes('#'),
  );
}

// One slow route must not consume the whole test timeout while every later
// link waits behind it (run 45237452466: GET /funding/wrg was still in flight
// when the 60s test timeout expired, and the dev server was resetting
// connections under load). Fetch in parallel with a bounded pool and a
// per-request timeout so a single stalled route fails fast on its own.
//
// Run 45254389225 proved the bounded pool was not enough: the same link test
// failed again with 19 links down on Retry #2 (23 on the attempt before),
// mostly DIFFERENT routes each time, no 404/500 anywhere, and two links that
// returned 200 OK and then aborted mid-response. That is not a broken link
// list — it is the Next.js dev server restarting mid-test. In dev only, after
// every request Next checks `v8.getHeapStatistics().used_heap_size > 0.8 *
// heap_size_limit` and, once crossed, logs "Server is approaching the used
// memory threshold, restarting..." and exits with code 77; the `next dev`
// CLI restarts it, which drops every in-flight request (ECONNRESET) and
// leaves all routes cold. The heap grows monotonically here because the dev
// server compiles each visited route on demand and retains it, so the restart
// lands late in the shard — exactly when this test runs. A restart is
// therefore treated below as a transient, self-healing event, not a link
// failure: a pass that leaves failures behind waits until the server answers
// again and retries only the failed links once. A link that fails twice —
// once warm, once after a restart — is a real failure.
const LINK_REQUEST_TIMEOUT_MS = 30_000;
// After a restart every route is cold and must recompile, so the retry pass
// uses fewer concurrent compilations.
const LINK_CHECK_CONCURRENCY = 3;
const LINK_RETRY_CONCURRENCY = 2;
// A `next dev` restart cycle (exit 77, CLI relaunch, first route compile)
// takes tens of seconds; poll until the server answers again.
const SERVER_READY_TIMEOUT_MS = 120_000;
const SERVER_READY_POLL_MS = 2_000;

type LinkFailure = { href: string; message: string };

async function assertSuccessfulResponse(
  request: APIRequestContext,
  href: string,
  context: string,
  timeoutMs: number = LINK_REQUEST_TIMEOUT_MS,
) {
  const response = await request.get(href, { maxRedirects: 10, timeout: timeoutMs });
  try {
    expect(response.status(), `${context}: ${href} returned ${response.status()}`).toBeLessThan(
      400,
    );
  } finally {
    await response.dispose();
  }
}

type LinkCheckResult = { failures: LinkFailure[]; unattempted: string[] };

// A wedged or restarting server fails every request the same way. Once a
// few transient-class failures land in one pass, the server — not the
// links — is the problem: stop starting new requests and let the caller
// wait out the restart instead of burning the whole test budget on
// per-request timeouts (run 48062359762: the header/footer crawl consumed
// its full 300s test timeout in the first pass while the dev server was
// down, before the retry pass could ever run).
const STALL_FAILURE_THRESHOLD = 3;

async function checkLinks(
  request: APIRequestContext,
  hrefs: string[],
  context: string,
  options: { timeoutMs: number; concurrency: number },
): Promise<LinkCheckResult> {
  const failures: LinkFailure[] = [];
  let next = 0;
  let transientFailures = 0;
  let stalled = false;
  async function worker() {
    while (next < hrefs.length) {
      if (stalled) return;
      const href = hrefs[next++];
      try {
        await assertSuccessfulResponse(request, href, context, options.timeoutMs);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/Target page, context or browser has been closed/.test(message)) {
          // The test's own deadline (or another teardown) closed the
          // request context mid-pass. Every remaining request would fail
          // with this same message; recording them as link failures would
          // fabricate a broken-link list out of the teardown (observed in
          // the Dec 12 local re-verification: 26 phantom failures of
          // exactly this shape burying the 2 real ones). Stop starting
          // new requests and let the teardown error surface as the
          // check's error instead.
          stalled = true;
          throw error;
        }
        failures.push({ href, message });
        if (RESTART_TRANSIENT_MESSAGE.test(message)) {
          transientFailures += 1;
          if (transientFailures >= STALL_FAILURE_THRESHOLD) stalled = true;
        }
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, hrefs.length) }, () => worker()),
  );
  return { failures, unattempted: hrefs.slice(next) };
}

async function waitForServerReady(
  request: APIRequestContext,
  timeoutMs: number = SERVER_READY_TIMEOUT_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      // Poll the cheap build-identity route, not '/': compiling/rendering
      // the homepage every 2s adds heap growth and CPU load to a server
      // that is already restarting under memory pressure, and each such
      // request is another chance to cross the restart threshold. Any
      // non-5xx answer (including 404 on an older deployment) proves the
      // listener and Next are accepting requests again.
      const response = await request.get('/api/version', { maxRedirects: 5, timeout: 5_000 });
      const ready = response.status() < 500;
      await response.dispose();
      if (ready) return true;
    } catch {
      // Server is down or still restarting; keep polling until the deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, SERVER_READY_POLL_MS));
  }
  return false;
}

async function assertAllLinksResolve(request: APIRequestContext, hrefs: string[], context: string) {
  // A stalled pass leaves some URLs completely untested. Give each URL
  // its own retry budget so a restart on its first GET can still recover.
  const failures: LinkFailure[] = [];
  const attempted = new Set<string>();
  let pending = [...new Set(hrefs)];
  for (let pass = 0; pending.length && pass < 3; pass++) {
    if (pass && !(await waitForServerReady(request))) break;
    const result = await checkLinks(request, pending, context, {
      timeoutMs: LINK_REQUEST_TIMEOUT_MS,
      concurrency: pass ? LINK_RETRY_CONCURRENCY : LINK_CHECK_CONCURRENCY,
    });
    pending = [];
    for (const failure of result.failures) {
      if (attempted.has(failure.href) || !RESTART_TRANSIENT_MESSAGE.test(failure.message)) {
        failures.push(failure);
      } else {
        attempted.add(failure.href);
        pending.push(failure.href);
      }
    }
    pending.push(...result.unattempted);
  }
  for (const href of pending) {
    failures.push({ href, message: 'Server did not recover in time to verify this link' });
  }
  expect(
    failures,
    `${context}: ${failures.length} link(s) failed to resolve:\n${failures
      .map((failure) => `${failure.href}: ${failure.message}`)
      .join('\n')}`,
  ).toEqual([]);
}

async function collectInternalLinks(page: Page, selector: string): Promise<string[]> {
  const hrefs = (await page
    .locator(selector)
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')))) as (string | null)[];
  return [...new Set(hrefs.filter(isInternalHref))].sort();
}

// Section narration synthesizes speech through Google Cloud, which is not
// provisioned for CI dev servers. Serve a committed recording so the audit
// measures page runtime health rather than speech-provider availability.
const NARRATION_FIXTURE = path.resolve(
  process.cwd(),
  'public/audio/program-introductions/barber-apprenticeship.mp3',
);

async function assertNoRuntimeFailure(page: Page, route: string, expectedPath?: string) {
  // The failure looks like the dev server restarting under the check
  // (Next exits 77 past its heap threshold and drops in-flight requests:
  // 503 resources, an empty body, an aborted load). Wait until the server
  // answers again, then re-check. One retry was not enough when the
  // relaunched server re-compiled the route set and crossed the threshold
  // a second time inside the same check: that second transient failed the
  // test, and twelve consecutive route tests failing that way burned the
  // shard's 12-failure cap (51 tests did not run). Allow three attempts,
  // each gated on the server demonstrably answering; a non-transient
  // failure, or a server that never answers, still fails immediately /
  // with the original error. Waits are capped at 60s so three attempts
  // stay inside the 300s test timeout.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await checkPageOnce(page, route, expectedPath);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 3 || !RESTART_TRANSIENT_MESSAGE.test(message)) throw error;
      const ready = await waitForServerReady(page.request, 60_000);
      if (!ready) throw error;
    }
  }
}

// A failure that can be produced by a `next dev` restart mid-check: the
// document or a sub-resource 503s, the load aborts, a chunk fails to load,
// or the page briefly serves a loading shell / upstream-error body. A
// refused connection belongs on the same list: once the server process has
// exited and its listener is closed (restart under way, or the process gone
// until the CLI relaunches it), page.goto reports ERR_CONNECTION_REFUSED
// instead of an aborted load. Run 47761569933 attempts 2-3: the matcher
// missed it, so the page loop below rethrew instantly on every route while
// the marketing server was cycling and burned the shard's 12-failure cap in
// ~26 seconds; the link check in this file, which waits on any failure,
// rode out the same churn. waitForServerReady still bounds the wait, and a
// server that never answers rethrows the original error. "socket hang up"
// is on the list for the API-request paths guarded by the same matcher
// (checkPageOnce's same-document request.get and getWithRestartTolerance
// below): a server dropping mid-response surfaces there in Node's wording
// rather than the browser's — the crawl's first two attempt-3 failures
// carried exactly that string.
// A navigation or same-document request that times out belongs on the
// same list: a dev server compiling a cold route under load — or stalled
// mid-restart — lets Playwright's navigation timeout expire without any
// of the network errors above. Runs 47968913657 (Dec 8) and 48610590804
// (Dec 10) failed the /programs/bookkeeping check's first attempt with
// exactly "page.goto: Timeout 45000ms exceeded"; the matcher missed it,
// so the check rethrew instantly instead of waiting out the server and
// re-checking, and only Playwright's whole-test retry (route now warm)
// saved the run — the "flaky" classification in the audit. The handling
// stays fail-closed: after the ready-wait the route is re-checked once,
// and a route that genuinely hangs fails that second pass.
// NOTE: the apiRequestContext alternative previously carried a doubled
// backslash (apiRequestContext\\.get in a regex literal), so it could
// never match Playwright's actual "apiRequestContext.get: aborted"
// message and those failures rethrew without the wait-and-retry.
const RESTART_TRANSIENT_MESSAGE =
  /503|empty body|did not return a response|ERR_ABORTED|ERR_FAILED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_(?:RESET|CLOSED)|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_TIMED_OUT|apiRequestContext\.get: aborted|ECONNRESET|ERR_CONNECTION_REFUSED|ECONNREFUSED|socket hang up|ChunkLoadError|Loading chunk .* failed|no healthy upstream|returned 5\d\d|(?:page\.goto|apiRequestContext\.get): Timeout \d+ms exceeded/i;

async function checkPageOnce(page: Page, route: string, expectedPath?: string) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];

  const narrationRoute = (request: Route) =>
    request.fulfill({ path: NARRATION_FIXTURE, contentType: 'audio/mpeg' });
  await page.route('**/api/voice/natural', narrationRoute);

  // Capture the failing resource URL instead of reporting an untraceable 503.
  // Only store same-origin request paths; never log credential-bearing queries.
  const onResponse = (response: Response) => {
    if (response.status() < 500) return;
    try {
      const url = new URL(response.url());
      if (url.origin === new URL(page.url()).origin) {
        failedResponses.push(`${response.status()} ${url.pathname}`);
      }
    } catch {
      /* Browser errors remain available below. */
    }
  };
  const onPageError = (error: Error) => pageErrors.push(error.message);
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  };
  page.on('response', onResponse);
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    // The legacy WorkKeys route redirects to a URL with a fragment. When the
    // browser is already on that exact URL, Playwright's same-document goto can
    // return null despite the page being loaded. Check the actual canonical HTTP
    // response without dropping any visible content, console or runtime assertions.
    // All other navigations still require a non-null browser response.
    // A newly created Playwright page is about:blank, not an HTTP URL base.
    // Resolve same-document fragment navigation only after a real page loads.
    const currentUrl = page.url();
    const target = /^https?:\/\//.test(currentUrl) ? new URL(route, currentUrl) : null;
    const sameHashDocument = Boolean(target?.hash && target.href === currentUrl);
    const response = sameHashDocument
      ? await page.request.get(currentUrl, { maxRedirects: 10, timeout: 30_000 })
      : await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(response, `${route} did not return a response`).not.toBeNull();
    expect(response!.status(), `${route} returned ${response!.status()}`).toBeLessThan(400);

    if (expectedPath) {
      await expect(page).toHaveURL((url) => url.pathname === expectedPath);
    }

    const documentBody = page.locator('body');
    await expect
      .poll(async () => (await documentBody.innerText()).trim().length, {
        message: `${route} rendered an empty body`,
        timeout: 15_000,
      })
      .toBeGreaterThan(80);

    await page.waitForLoadState('networkidle').catch(() => undefined);

    // Re-poll after networkidle: hydration can swap the server-rendered body
    // for a transient client loading shell while it fetches data, so a single
    // immediate read can catch the shell (observed: 34 chars) on an otherwise
    // healthy page.
    await expect
      .poll(async () => (await documentBody.innerText()).trim().length, {
        message: `${route} rendered an empty body`,
        timeout: 15_000,
      })
      .toBeGreaterThan(80);

    // innerText excludes embedded scripts. The application shell intentionally
    // contains chunk-recovery source code whose text includes "ChunkLoadError";
    // that source is not a rendered failure and must not trip the visible-page check.
    const body = await documentBody.innerText();
    for (const placeholder of FORBIDDEN_PLACEHOLDERS) {
      expect(body, `${route} contains forbidden placeholder: ${placeholder}`).not.toContain(
        placeholder,
      );
    }
    expect(body, `${route} rendered an application exception`).not.toMatch(
      /Application error|client-side exception|server-side exception|ChunkLoadError|no healthy upstream/i,
    );

    expect(
      failedResponses,
      `${route} had failed same-origin resources: ${failedResponses.join(' | ')}`,
    ).toEqual([]);

    expect(pageErrors, `${route} emitted page errors: ${pageErrors.join(' | ')}`).toEqual([]);

    const actionableConsoleErrors = consoleErrors.filter(
      (error) => !/favicon|third-party cookie/i.test(error),
    );
    expect(
      actionableConsoleErrors,
      `${route} emitted console errors: ${actionableConsoleErrors.join(' | ')}`,
    ).toEqual([]);
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    page.off('response', onResponse);
    await page.unroute('**/api/voice/natural', narrationRoute);
  }
}

// The link crawls open with a plain goto to collect hrefs. If the dev
// server is mid-restart at that moment, the goto itself is refused before
// assertAllLinksResolve's wait-and-retry can run (run 47761569933 attempt 3:
// the directory crawl failed on its opening goto while the server cycled).
// Give the opening navigation the same one-time restart tolerance the page
// checks already have. The audit's remaining raw navigations use this too:
// the responsive-navigation tests and the application/pricing tests that
// follow the page loop open with plain gotos of their own, and attempts 2–3
// of the same run showed those gotos failing instantly on the dead port
// (the :366/:377 navigation tests were two of attempt 2's twelve failures).
async function gotoWithRestartTolerance(
  page: Page,
  request: APIRequestContext,
  route: string,
) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await page.goto(route, { waitUntil: 'domcontentloaded' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 3 || !RESTART_TRANSIENT_MESSAGE.test(message)) throw error;
      const ready = await waitForServerReady(request, 60_000);
      if (!ready) throw error;
    }
  }
  throw new Error(`unreachable: goto ${route}`);
}

// The WorkKeys integrity check below opens with a raw API request for the
// legacy route's redirect before any tolerant helper runs; a restart
// landing on that request is refused the same way, so it gets the same
// one-time wait-and-retry.
async function getWithRestartTolerance(
  request: APIRequestContext,
  route: string,
  options: { maxRedirects?: number } = {},
) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await request.get(route, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 3 || !RESTART_TRANSIENT_MESSAGE.test(message)) throw error;
      const ready = await waitForServerReady(request, 60_000);
      if (!ready) throw error;
    }
  }
  throw new Error(`unreachable: get ${route}`);
}

test.describe('page-by-page public production audit', () => {
  // The link checks run FIRST, while the dev server's heap is still low (only
  // `/` compiled). The 25 page renders below each compile a route on demand
  // and retain it, pushing the heap toward Next's 80%-of-limit dev restart
  // threshold; run 45254389225 showed the restart landing exactly on the link
  // test when it ran last. The page tests each have their own retries, so an
  // occasional restart there costs a retry, not the shard.
  test('every homepage header and footer internal link resolves', async ({ page, request }) => {
    // Headroom above the 60s global test timeout for a cold / under-load dev
    // server, plus a full restart cycle (see assertAllLinksResolve).
    test.setTimeout(300_000);
    await gotoWithRestartTolerance(page, request, '/');
    const links = await collectInternalLinks(page, 'header a[href], footer a[href]');
    expect(links.length, 'No internal header or footer links were discovered').toBeGreaterThan(5);
    await assertAllLinksResolve(request, links, 'navigation integrity');
  });

  test('program directory links resolve', async ({ page, request }) => {
    test.setTimeout(300_000);
    await gotoWithRestartTolerance(page, request, '/programs');
    const links = await collectInternalLinks(page, 'main a[href^="/programs/"]');
    expect(links.length, 'No program links were discovered').toBeGreaterThan(0);
    await assertAllLinksResolve(request, links, 'program route');
  });

  const destinationByAlias = new Map([
    ['/for-students', '/programs'],
    ['/for-employers', '/employers'],
  ]);
  for (const route of [...CRITICAL_PUBLIC_ROUTES, ...CRITICAL_PROGRAM_ROUTES]) {
    test(`${route} renders without runtime failure`, async ({ page }) => {
      // Headroom above the 60s global test timeout for a cold / under-load
      // dev server, plus a full restart cycle (see assertNoRuntimeFailure).
      test.setTimeout(300_000);
      await assertNoRuntimeFailure(page, route, destinationByAlias.get(route));
    });
  }
});

test.describe('responsive navigation acceptance', () => {
  test('desktop keeps the main navigation horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoWithRestartTolerance(page, page.request, '/');

    const desktopNav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(desktopNav).toBeVisible();
    const box = await desktopNav.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height, 'Desktop nav appears wrapped into multiple rows').toBeLessThan(90);
  });

  test('mobile exposes an operable menu without desktop nav collision', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoWithRestartTolerance(page, page.request, '/');

    const header = page.getByRole('banner');
    await expect(
      header.getByRole('navigation', { name: 'Main navigation', exact: true }),
    ).toBeHidden();
    const menuButton = header.getByRole('button', { name: 'Open menu', exact: true });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toBeEnabled();
    await menuButton.click();

    // Match the accessible name exposed by HeaderMobileMenu and the public navigation audit.
    const drawer = page.getByRole('dialog', { name: 'Menu', exact: true });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole('navigation', { name: 'Mobile navigation', exact: true }),
    ).toBeVisible();
  });
});

test.describe('application entry audit', () => {
  test('/apply offers intake and full enrollment as separate choices', async ({ page }) => {
    // 480s, not the usual 300s: the chrome-error recovery below adds a
    // burned 60s URL assertion + a 60s ready-gate + a re-run 60s URL
    // assertion on top of the composer recovery's own 60s + 90s, and the
    // stacked worst case does not fit in 300s. No assertion or assertion
    // timeout changes; only the overall test budget grows.
    test.setTimeout(480_000);
    // /apply is intentionally a choice page with links, not a form — it has
    // no form/input/select/textarea/submit control by design. The actionable
    // experience is the choice links, asserted with their hrefs and the
    // intake click-through (#2858).
    await assertNoRuntimeFailure(page, '/apply');
    await expect(page.getByRole('heading', { name: 'Choose your application' })).toBeVisible();
    const intake = page.getByRole('link', { name: /^Intake Application/i });
    const enrollment = page.getByRole('link', { name: /^Full Enrollment Application/i });
    await expect(intake).toBeVisible();
    await expect(intake).toHaveAttribute('href', '/apply/student?intent=inquiry');
    await expect(enrollment).toBeVisible();
    await expect(enrollment).toHaveAttribute('href', '/programs');
    await intake.click();
    // The redirect target compiles on first request in the dev server; the
    // navigation is already committed, so allow it time to finish.
    try {
      await expect(page).toHaveURL(/\/apply\/student\/interview(?:[?#]|$)/, { timeout: 60_000 });
    } catch (error) {
      // Run 50359877152 shard 3/4: the marketing dev server logged its
      // memory-threshold restart immediately before this failure, and the
      // restart killed the intake click's navigation outright — the
      // browser landed on its own error page (chrome-error://chromewebdata/)
      // instead of committing to the interview route. The URL assertion
      // then retried for its full 60s against a dead page that can never
      // navigate anywhere, and the composer recovery below never ran
      // because this assertion sits before it. A user whose browser shows
      // the error page waits for the site to come back and loads the
      // entry page again; do the same, once, after the server
      // demonstrably answers, then re-perform the identical click and
      // the identical URL assertion. A failure in any other state (the
      // page loaded but went somewhere else), or a server that never
      // answers, or the same failure after the re-navigation, stands.
      if (!page.url().startsWith('chrome-error://')) throw error;
      const ready = await waitForServerReady(page.request, 60_000);
      if (!ready) throw error;
      await assertNoRuntimeFailure(page, '/apply');
      await intake.click();
      await expect(page).toHaveURL(/\/apply\/student\/interview(?:[?#]|$)/, { timeout: 60_000 });
    }
    // The placeholder renders only after the workspace's two sequential
    // interview calls finish: resume GET (15s abort, retried once on a
    // transient failure) then start POST (30s abort). A 30s budget is
    // shorter than the sum of the app's own timeouts, so a slow first
    // compile of the interview route failed here even though the
    // interview then started normally. 90s covers both calls; the
    // assertion itself is unchanged.
    const composer = page.getByPlaceholder(/Type your answer|Escriba su respuesta/i);
    // A new interview opens on the bilingual language gate and starts the
    // session only in the chosen language, so choose English before
    // asserting the composer below.
    await page.getByRole('button', { name: 'Continue in English' }).click();
    try {
      await expect(composer).toBeVisible({ timeout: 90_000 });
    } catch (error) {
      // Run 50302612861 shard 3/4: the marketing dev server logged its
      // memory-threshold restart immediately before this test, and a
      // restart that spans the workspace's bounded retries (the resume
      // GET and the start POST each retry a transport failure only once)
      // leaves the interview on its error panel with no composer — the
      // workspace does not retry a second time on its own. A user
      // reloads; do the same, once, after the server demonstrably
      // answers again, and run the identical assertion on the fresh
      // page. If the server never answers, or the composer still does
      // not render after the reload, the original failure stands.
      const ready = await waitForServerReady(page.request, 60_000);
      if (!ready) throw error;
      await page.reload({ waitUntil: 'domcontentloaded' });
      // The reload returns to the bilingual language gate; choose English
      // again before re-running the identical composer assertion.
      await page.getByRole('button', { name: 'Continue in English' }).click();
      await expect(composer).toBeVisible({ timeout: 90_000 });
    }
  });

  // /programs/barber-apprenticeship/apply is intentionally a choice page
  // ("Choose the correct Barber application") with link cards, not a form
  // — it has no form/input/select/textarea/submit control by design. The
  // actionable experience is the three choice links (Free Inquiry,
  // Enrollment Application, Host Shop). It must not be in the form-control
  // loop below: that loop failed on every attempt in runs 45618248042,
  // 45623494284, 45623385379, 45623494305 and 45623487036.
  test('/programs/barber-apprenticeship/apply exposes an actionable application experience', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await assertNoRuntimeFailure(page, '/programs/barber-apprenticeship/apply');
    await expect(page.getByRole('link', { name: 'Submit Free Inquiry' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start Enrollment' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start Host Site Application' })).toBeVisible();
  });

  for (const route of ['/apply/student']) {
    test(`${route} exposes an actionable application experience`, async ({ page }) => {
      test.setTimeout(300_000);
      await assertNoRuntimeFailure(page, route);
      if (route === '/apply') {
        // /apply is the approved application chooser. Follow its real business
        // application path and require a working form at the destination.
        await expect(
          page.getByRole('heading', { name: 'Choose your application', exact: true }),
        ).toBeVisible();
        const holderApplication = page.getByRole('link', { name: /^Program Holder/ });
        await expect(holderApplication).toHaveAttribute('href', '/apply/program-holder');
        await expect(page.getByRole('link', { name: /^Employer/ })).toHaveAttribute(
          'href',
          '/apply/employer',
        );
        await expect(page.getByRole('link', { name: /^Intake Application/ })).toHaveAttribute(
          'href',
          '/apply/student?intent=inquiry',
        );
        await holderApplication.click();
        await expect(page).toHaveURL(/\/apply\/program-holder$/);
        await expect(page.getByLabel('Email *', { exact: true })).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Submit Program Holder Application', exact: true }),
        ).toBeEnabled();
      }
      if (route === '/programs/barber-apprenticeship/apply') {
        await expect(
          page.getByRole('heading', { name: 'Choose the correct Barber application', exact: true }),
        ).toBeVisible();
        const hostApplication = page.getByRole('link', {
          name: 'Start Host Site Application',
          exact: true,
        });
        await expect(hostApplication).toHaveAttribute(
          'href',
          '/partners/host-shop/apply?program=barber',
        );
        await expect(
          page.getByRole('link', { name: 'Submit Free Inquiry', exact: true }),
        ).toHaveAttribute('href', '/programs/barber-apprenticeship/request-info');
        await expect(
          page.getByRole('link', { name: 'Start Enrollment', exact: true }),
        ).toHaveAttribute(
          'href',
          '/apply/student/interview?program=barber-apprenticeship&intent=enrollment',
        );
        await hostApplication.click();
        await expect(page).toHaveURL(/\/partners\/host-shop\/apply\?program=barber$/);
        await expect(
          page.getByRole('textbox', { name: 'Legal business name *', exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Submit Host Site Application', exact: true }),
        ).toBeEnabled();
      }
      // The guided intake now requires a language choice before the composer
      // exists. Exercise that real entry point instead of assuming a form
      // is already mounted. Keep both language choices and the fallback visible.
      if (route === '/apply/student') {
        await expect(page).toHaveURL(/\/apply\/student\/interview(?:[?#].*)?$/);
        const english = page.getByRole('button', { name: 'Continue in English', exact: true });
        await expect(english).toBeEnabled();
        await expect(page.getByRole('button', { name: 'Continuar en español', exact: true })).toBeEnabled();
        await expect(page.getByRole('link', { name: 'Use standard form instead', exact: true })).toBeVisible();
        await english.click();
        await expect(page.getByPlaceholder(/Type your answer/i)).toBeEditable({ timeout: 90_000 });
        return;
      }
      const control = page.locator('form, input, select, textarea, button[type="submit"]').first();
      await expect(control, `${route} has no actionable application control`).toBeVisible();
    });
  }

  test('Barber enrollment retains the selected program and paid enrollment intent', async ({
    page,
  }) => {
    // 180s: a Marketing memory-threshold restart landed right as this test
    // started in run 50134192402 shard 3/4 (2026-12-17); the URL committed
    // but the enrollment heading did not render within the old 20s budget
    // while the server restarted and recompiled the route. 300s since run
    // 50347021920: the recovery below (ready-gate + reload + the identical
    // 60s heading assertion) needs the same budget the /apply interview
    // recovery above uses; no assertion timeout changes.
    test.setTimeout(300_000);
    await assertNoRuntimeFailure(page, '/programs/barber-apprenticeship/apply');
    const enrollment = page.getByRole('link', { name: 'Start Enrollment' });
    await expect(enrollment).toHaveAttribute(
      'href',
      '/apply/student/interview?program=barber-apprenticeship&intent=enrollment',
    );
    await enrollment.click();
    await expect(page).toHaveURL(/\/enroll\/barber-apprenticeship(?:\?|$)/, { timeout: 30_000 });
    const enrollmentHeading = page.getByRole('heading', {
      level: 1,
      name: /Full Enrollment Application.*Barber/i,
    });
    try {
      await expect(enrollmentHeading).toBeVisible({ timeout: 60_000 });
    } catch (error) {
      // Run 50347021920 shard 3/4: the marketing dev server logged its
      // memory-threshold restart immediately before this failure — the
      // URL assertion passed (/enroll/barber-apprenticeship committed)
      // but the restart hit mid-render, so the H1 never appeared inside
      // the 60s budget while the server was down and the route was cold
      // again. A user reloads once the server is back; do the same,
      // once, after the server demonstrably answers again, and run the
      // identical assertion on the fresh page. If the server never
      // answers, or the heading still does not render after the reload,
      // the original failure stands.
      const ready = await waitForServerReady(page.request, 60_000);
      if (!ready) throw error;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(enrollmentHeading).toBeVisible({ timeout: 60_000 });
    }
  });

  test('student application has a submission control', async ({ page }) => {
    // A Marketing dev-server memory-threshold restart mid-form (shard 3/4,
    // 2026-12-17) kills the hydrated page; recovering needs a reload plus
    // recompile, which cannot fit the default 60s test budget.
    test.setTimeout(180_000);
    await gotoWithRestartTolerance(page, page.request, '/apply/student');
    // The canonical entry opens PARIS; its accessible standard-form path is a
    // six-step intake. Verify the final control through the actual workflow,
    // without submitting a test record or starting paid enrollment.
    await page.getByRole('link', { name: 'Use standard form instead', exact: true }).click();
    await expect(page).toHaveURL(/\/apply\/student\/form\?intent=inquiry$/);
    const next = page.getByRole('button', { name: 'Continue', exact: true });
    const program = page.getByLabel(/Program of Interest/);
    // Fills typed into the server-rendered inputs before StudentApplicationForm
    // hydrates never reach React state; run 45982254686 reached Continue with
    // every controlled field reset. Re-enter step 1 until the form accepts it.
    await expect(async () => {
      await page.getByRole('textbox', { name: 'First Name', exact: true }).fill('Browser');
      await page.getByRole('textbox', { name: 'Last Name', exact: true }).fill('QA');
      await page.getByLabel('Date of Birth', { exact: true }).fill('1990-01-01');
      await page
        .getByRole('textbox', { name: 'Email', exact: true })
        .fill('browser-control-check@qa.invalid');
      await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('317-555-0100');
      await page
        .getByRole('textbox', { name: 'Street Address', exact: true })
        .fill('100 QA Test Way');
      await page.getByRole('textbox', { name: 'City', exact: true }).fill('Indianapolis');
      await page.getByRole('textbox', { name: 'State', exact: true }).fill('IN');
      await page.getByRole('textbox', { name: 'ZIP Code', exact: true }).fill('46201');
      await next.click();
      try {
        await expect(program).toBeVisible({ timeout: 2_000 });
      } catch (error) {
        // If the dev server restarted under the form, the click landed on
        // a dead page and no amount of re-filling revives it. Reload the
        // form (restart-tolerant) and let toPass re-enter step 1.
        await gotoWithRestartTolerance(page, page.request, '/apply/student/form?intent=inquiry');
        throw error;
      }
    }).toPass({ timeout: 90_000 });
    await program.selectOption('hvac-technician');
    await next.click();
    await page.getByLabel(/How do you plan to pay/).selectOption('not_sure');
    await next.click();
    await next.click();
    // Step 5 is identity verification: complete the packet to reach review.
    await expect(page.getByRole('heading', { name: 'Identity verification' })).toBeVisible();
    await page.getByLabel('Social Security Number').fill('123-45-6789');
    await page.getByLabel('Issuing State').fill('IN');
    await page.getByLabel('ID Expiration Date').fill('2030-01-01');
    const qaJpeg = Buffer.from(
      '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
      'base64',
    );
    const identityFiles = page.locator('input[type="file"]');
    await identityFiles.nth(0).setInputFiles({ name: 'id-front.jpg', mimeType: 'image/jpeg', buffer: qaJpeg });
    await identityFiles.nth(1).setInputFiles({ name: 'id-back.jpg', mimeType: 'image/jpeg', buffer: qaJpeg });
    await identityFiles.nth(2).setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: qaJpeg });
    await next.click();
    const submit = page.getByRole('button', { name: 'Submit Intake Application', exact: true });
    await expect(submit).toBeVisible();
    await expect(submit).toHaveAttribute('type', 'submit');
    await expect(submit).toBeEnabled();
  });

  test('application status page accepts tracking information', async ({ page }) => {
    await gotoWithRestartTolerance(page, page.request, '/apply/status');
    const trackingInput = page.locator(
      'input[name*="application" i], input[placeholder*="application" i], input[type="email"]',
    );
    await expect(trackingInput.first()).toBeVisible();
  });
});

test.describe('pricing and testing integrity', () => {
  test('pricing page has a useful populated or graceful empty state', async ({ page }) => {
    test.setTimeout(300_000);
    await assertNoRuntimeFailure(page, '/pricing');
    const body = (await page.locator('body').textContent()) ?? '';
    expect(body).not.toMatch(/0 programs available/i);
  });

  test('legacy WorkKeys URL redirects to canonical priced provider and retains purchase controls', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The legacy provider route is a permanent redirect, not its own content page.
    const legacy = await getWithRestartTolerance(page.request, '/testing/workkeys', {
      maxRedirects: 0,
    });
    expect(legacy.status()).toBe(308);
    expect(legacy.headers().location).toMatch(/\/testing#workkeys$/);
    const response = await gotoWithRestartTolerance(page, page.request, '/testing/workkeys');
    expect(response, 'WorkKeys legacy route did not respond').not.toBeNull();
    await expect(page).toHaveURL(new RegExp('/testing#workkeys$'));
    await assertNoRuntimeFailure(page, '/testing#workkeys');

    const workkeys = page.locator('article#workkeys');
    await expect(workkeys.getByRole('heading', { name: /ACT WorkKeys/i })).toBeVisible();
    // Verify approved pricing and actions without hardcoding outdated amounts.
    const bookLinks = workkeys.getByRole('link', { name: /Book —/ });
    await expect(bookLinks.first()).toBeVisible();
    const amountText = await bookLinks.first().innerText();
    const amount = amountText.match(new RegExp('[$]([0-9]+(?:[.][0-9]{2})?)'))?.[1];
    expect(Number(amount), 'WorkKeys must expose a positive approved exam price').toBeGreaterThan(
      0,
    );
    await expect(workkeys.getByRole('button', { name: /add to cart/i }).first()).toBeVisible();
    await expect(bookLinks.first()).toHaveAttribute('href', /provider=workkeys.*exam=/);
  });
});

// The native form must work while the React bundle is delayed or unavailable.
// This reproduces the lost pre-hydration invalid event without weakening the
// existing production browser assertion or posting any real inquiry.
//
// JavaScript stays ENABLED: the layout streams the real page in behind a
// Suspense fallback using inline scripts, so disabling JavaScript entirely
// would leave the "Loading page…" fallback on screen forever and the form
// would never render — a failure unrelated to the contact form. Instead the
// client chunks are held at the network layer, which is the true
// pre-hydration condition the fix addresses: the server-rendered form is in
// the document and interactive natively, but no React handler can run, so
// only the always-rendered alert plus the :user-invalid CSS can expose the
// feedback. Releasing the chunks then proves hydration restores the
// React-driven path (the form's data-invalid state) on the same page.
test.describe('contact validation before hydration', () => {
  test('empty submission exposes persistent native validation feedback', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/contact') posts.push(request.url());
    });

    let releaseBundle!: () => void;
    const bundleHeld = new Promise<void>((resolve) => {
      releaseBundle = resolve;
    });
    await page.route('**/_next/static/chunks/**/*.js', async (route) => {
      await bundleHeld;
      await route.continue();
    });

    await page.goto('/contact', { waitUntil: 'commit' });
    const form = page.locator('#contact-form');
    const feedback = form.locator('[role="alert"]');
    // The streamed content must replace the Suspense fallback even though the
    // bundle never arrived: the form on screen is the server-rendered one.
    await expect(form).toBeVisible();
    await expect(feedback).toBeHidden();
    await form.getByRole('button', { name: 'Send Message', exact: true }).click();
    await expect(feedback).toBeVisible();
    await expect(feedback).toContainText('Please complete each required field');
    await form.getByLabel('Your Name', { exact: true }).fill('QA Contact');
    await form.getByLabel('Email Address', { exact: true }).fill('audit@example.test');
    await form.getByLabel('I am a...', { exact: true }).selectOption('job-seeker');
    await form.getByLabel('How Can We Help?', { exact: true }).selectOption('enrollment');
    await form.getByLabel('Your Message', { exact: true }).fill('Native validation regression only.');
    await expect(form.getByRole('checkbox')).not.toBeChecked();
    await expect(feedback).toBeHidden();
    expect(posts).toEqual([]);
    await expect(page).toHaveURL(/\/contact$/);

    // Release the held chunks: React hydrates and the same feedback is now
    // driven by component state. Only React can move data-invalid, so its
    // transitions prove the hydrated path took over on this page.
    releaseBundle();
    await page.waitForLoadState('networkidle');
    await expect(form).toHaveAttribute('data-invalid', 'false');
    await form.getByLabel('Your Name', { exact: true }).fill('');
    await form.getByRole('button', { name: 'Send Message', exact: true }).click();
    await expect(form).toHaveAttribute('data-invalid', 'true');
    await expect(feedback).toBeVisible();
    await expect(feedback).toContainText('Please complete each required field');
    await form.getByLabel('Your Name', { exact: true }).fill('QA Contact');
    await expect(form).toHaveAttribute('data-invalid', 'false');
    await expect(feedback).toBeHidden();
    expect(posts).toEqual([]);
    await expect(page).toHaveURL(/\/contact$/);
  });
});

import { test, expect, type Page } from '@playwright/test';

// This fault injection is installed before any application script executes,
// including after the /apply/student redirect. WebKit's page-level route
// interception escaped to production in run 49292616141: a real GET and
// a real POST returned 200, ending the loading state during the assertion.
// Mock only this same-origin fetch boundary; keep every other request real.
// Acknowledgment from the shim, not a passive request event, proves the
// intended failure scenario was actually exercised.
type InterviewFault = {
  gets: number;
  writes: number;
  release: () => void;
};

async function installInterviewFault(page: Page, hold: boolean) {
  await page.addInitScript(({ hold }) => {
    const nativeFetch = window.fetch.bind(window);
    let released = !hold;
    const pending = new Set<() => void>();
    const state: InterviewFault = {
      gets: 0,
      writes: 0,
      release() {
        released = true;
        for (const finish of pending) finish();
      },
    };
    (window as Window & { __qaInterviewFault?: InterviewFault }).__qaInterviewFault = state;
    window.fetch = (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request ? request.url : String(input), location.href);
      if (url.origin !== location.origin || url.pathname !== '/api/paris/application-interview') {
        return nativeFetch(input, init);
      }
      const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
      if (method !== 'GET') {
        state.writes++;
        return Promise.reject(new Error('Unexpected write in interview failure fixture'));
      }
      state.gets++;
      const unavailable = () => new Response(JSON.stringify({ error: 'Temporarily unavailable' }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
      const signal = init?.signal ?? request?.signal;
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (released) return Promise.resolve(unavailable());
      return new Promise<Response>((resolve, reject) => {
        const finish = () => {
          pending.delete(finish);
          signal?.removeEventListener('abort', abort);
          resolve(unavailable());
        };
        const abort = () => {
          pending.delete(finish);
          reject(signal?.reason);
        };
        pending.add(finish);
        signal?.addEventListener('abort', abort, { once: true });
      });
    };
  }, { hold });
}

async function waitForInterviewFault(page: Page) {
  await page.waitForFunction(() =>
    ((window as Window & { __qaInterviewFault?: InterviewFault }).__qaInterviewFault?.gets ?? 0) > 0,
    undefined, { timeout: 45_000 });
}

async function releaseInterviewFault(page: Page) {
  await page.evaluate(() =>
    (window as Window & { __qaInterviewFault?: InterviewFault }).__qaInterviewFault?.release());
}

async function expectNoInterviewWrites(page: Page) {
  expect(await page.evaluate(() => {
    const state = (window as Window & { __qaInterviewFault?: InterviewFault }).__qaInterviewFault;
    return state ? { gets: state.gets, writes: state.writes } : null;
  })).toEqual({ gets: expect.any(Number), writes: 0 });
}
import { siteUrls } from '../../lib/utils/site-urls';
import { peerOrigin, usesLocalDevServer } from './helpers/app-origins';

// Playwright supplies the peer LMS URL to its own Marketing dev server. A
// separately started or deployed server uses its configured canonical LMS URL.
const lmsOrigin = usesLocalDevServer('marketing') || process.env.PLAYWRIGHT_LMS_URL?.trim()
  ? peerOrigin('lms')
  : siteUrls.lms;

// PR-only smoke tests point at the already deployed production release,
// not the proposed merge. Permit the old English-only contract solely on
// the attested pre-language-gate production SHA. Candidate/local tests
// and post-deployment acceptance must exercise the bilingual contract.
const preLanguageGateRelease = 'e985e580141a4308316aa955659315594314bca9';
async function isPreLanguageGateProduction(page: Page) {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request' ||
      !/^https:\/\//.test(process.env.PLAYWRIGHT_BASE_URL?.trim() ?? '')) return false;
  const response = await page.request.get('/api/ready', {
    headers: { 'Cache-Control': 'no-cache' },
  });
  expect(response.ok(), 'production smoke readiness must be available').toBe(true);
  const ready = await response.json();
  expect(ready.ready).toBe(true);
  expect(ready.commit).toMatch(/^[0-9a-f]{40}$/);
  return ready.commit === preLanguageGateRelease;
}

async function expectInteractiveInterview(page: Page, legacyProduction: boolean, timeout: number) {
  if (!legacyProduction) {
    const english = page.getByRole('button', { name: 'Continue in English', exact: true });
    await expect(english).toBeVisible({ timeout });
    await expect(page.getByRole('button', { name: 'Continuar en español', exact: true })).toBeVisible();
    await english.click();
  }
  const composer = page.getByPlaceholder(/Type your answer|Escriba su respuesta/i);
  await expect(composer).toBeVisible({ timeout });
  await expect(composer).toBeEditable();
}

test.describe('Canonical application flow', () => {
  test('homepage exposes a visible application path', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/Elevate/i);
    await expect(
      page.locator('main a[href*="/apply"], main a:has-text("Apply"), main button:has-text("Apply")').filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test('program discovery uses visible main-content links', async ({ page }) => {
    await page.goto('/programs', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main').first()).toBeVisible();
    expect(await page.locator('main a[href*="/programs/"]:visible').count()).toBeGreaterThan(0);
  });

  test('application chooser separates unpaid intake, paid enrollment and Host Shop access', async ({ page }) => {
    // Cold dev compile of the interview route + session start exceed the
    // 60s default test budget and the 5s default expect timeout; size
    // both to the waits this test already declares below.
    test.setTimeout(120_000);
    await page.goto('/apply', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Choose your application' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Host Shop/ })).toHaveAttribute('href', '/partners/host-shop/apply');
    // The school now has two intentional paths: unpaid inquiry and paid
    // enrollment. The retired "Student or apprentice" label must not keep
    // breaking unrelated media release acceptance after that approved change.
    const intake = page.getByRole('link', { name: /^Intake Application/ });
    await expect(intake).toHaveAttribute('href', '/apply/student?intent=inquiry');
    await expect(page.getByRole('link', { name: /^Full Enrollment Application/ }))
      .toHaveAttribute('href', '/programs');
    await intake.click();
    // The intent-preserving redirect is part of this change, so it can only
    // be asserted where the code under test is actually serving: local dev
    // shards and the locally built compliance server. The Public HVAC
    // playback job runs this same spec against the deployed site
    // (PLAYWRIGHT_BASE_URL=https://…) on pull requests, where the fix is
    // not deployed yet and the live redirect still drops intent — asserting
    // it there fails every device deterministically until after merge +
    // deploy. Against a deployed environment assert the interview landing
    // itself (heading/placeholder below still apply in full).
    const legacyProduction = await isPreLanguageGateProduction(page);
    await expect(page).toHaveURL(
      legacyProduction
        ? /\/apply\/student\/interview(\?|$)/
        : /\/apply\/student\/interview\?intent=inquiry/,
      { timeout: 45_000 },
    );
    await expect(page.getByRole('heading', { name: /Talk with PARIS/i })).toBeVisible({ timeout: 45_000 });
    // Inquiry remains non-activating until the separate paid enrollment flow.
    await expect(page.getByText(/No payment, enrollment, dashboard activation/i)).toBeVisible();
    await expectInteractiveInterview(page, legacyProduction, 45_000);
    await expect(page.getByRole('button', { name: /Speak answer|Escuchar/i })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Use standard form instead' })).toBeVisible();
  });

  test('Host Shop application provides resume access and stays usable after incomplete submit', async ({ page }) => {
    await page.goto('/apply', { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: /^Host Shop/ }).click();
    await expect(page).toHaveURL(/\/partners\/host-shop\/apply/);
    await expect(page.getByRole('heading', { name: 'Become an approved apprenticeship Host Site' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in to finish your Host Shop onboarding' })).toHaveAttribute('href', `${lmsOrigin}/host-shop/login`);
    await expect(page.getByRole('checkbox', { name: 'Cosmetology Apprenticeship', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save application and finish later' })).toBeEnabled();
    const submit = page.getByRole('button', { name: 'Submit Host Site Application', exact: true });
    await submit.click();
    const legalName = page.getByRole('textbox', { name: 'Legal business name *', exact: true });
    expect(await legalName.evaluate((element) => (element as HTMLInputElement).validity.valueMissing)).toBe(true);
    await expect(submit).toBeEnabled();
    await expect(page).toHaveURL(/\/partners\/host-shop\/apply/);
  });

  test('canonical applications API validates missing fields', async ({ request }) => {
    const response = await request.post('/api/applications', { data: {}, failOnStatusCode: false });
    expect(response.status()).not.toBe(404);
    expect(response.status()).toBeGreaterThanOrEqual(400);
    expect(response.status()).toBeLessThan(500);
  });

  test('retired compatibility apply API is not an active submit surface', async ({ request }) => {
    const response = await request.post('/api/apply', { data: {}, failOnStatusCode: false });
    expect([404, 405, 410]).toContain(response.status());
  });

  for (const route of [
    '/programs/barber-apprenticeship',
    '/programs/cosmetology-apprenticeship',
    '/programs/esthetician-apprenticeship',
    '/programs/nail-technician-apprenticeship',
  ]) {
    test(`${route} exposes an application path`, async ({ page }) => {
      // Settle on DOMContentLoaded, not the full load event: these program
      // pages carry hero video and other heavy subresources whose transfer
      // must not gate a DOM-content assertion. Waiting for 'load' in
      // particular killed the WebKit renderer on
      // /programs/barber-apprenticeship in CI (page crash / 45s goto
      // timeouts) while every Chromium project passed. The assertions below
      // only inspect rendered DOM, which DOMContentLoaded covers.
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('main').first()).toBeVisible();
      await expect(
        page.locator('main a[href*="/apply"]:visible, main a:has-text("Apply"):visible, main button:has-text("Apply"):visible').first(),
      ).toBeVisible();
    });
  }

  test('login, onboarding and tracking routes exist', async ({ page, request }) => {
    // This suite runs Marketing only. Verify its redirect without requiring the
    // separately deployed LMS to be online or changing canonical portal routing.
    const login = await request.get('/login?next=%2Flms&reason=session', {
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    // Next.js can send this redirect as HTTP 307 or as a streamed HTML
    // refresh after the shared layout has committed its response headers.
    expect([200, 307]).toContain(login.status());
    let destination = login.headers().location;
    if (login.status() === 200) {
      const html = await login.text();
      const refresh = html.match(/<meta[^>]*http-equiv="refresh"[^>]*content="[^"]*url=([^"]+)"/i);
      expect(refresh, 'streamed login response must contain a redirect').not.toBeNull();
      destination = refresh![1].replace(/&amp;/g, '&');
    }
    const target = new URL(destination);
    expect(target.origin).toBe(new URL(lmsOrigin).origin);
    expect(target.pathname).toBe('/login');
    expect(target.searchParams.get('next')).toBe('/lms');
    expect(target.searchParams.get('reason')).toBe('session');

    const onboarding = await request.get('/onboarding/learner', { failOnStatusCode: false });
    expect(onboarding.status()).not.toBe(404);
    const tracking = await request.get('/apply/track', { failOnStatusCode: false });
    expect(tracking.status()).not.toBe(404);
  });

  // Exercise the real entry routes, not just the links on the program pages.
  // No application is submitted and no checkout provider is called.
  // Cosmetology displays as "Cosmetology" (owner finding, Dec 17, 2026:
  // applicants did not recognize it under its registered-occupation title).
  // The enroll heading renders the DB `programs.title` via
  // /api/enroll/program/[id], so it carries the display name once that row
  // is corrected; the RAPIDS occupation title itself is unchanged.
  for (const [slug, title] of [
    ['barber-apprenticeship', /barber/i],
    ['cosmetology-apprenticeship', /cosmetology/i],
    ['esthetician-apprenticeship', /esthetician/i],
    ['nail-technician-apprenticeship', /nail/i],
  ] as const) {
    test(`${slug} intake becomes interactive`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto(`/apply/student?program=${slug}&intent=inquiry`, { waitUntil: 'domcontentloaded' });
      const legacyProduction = await isPreLanguageGateProduction(page);
      await expectInteractiveInterview(page, legacyProduction, 50_000);
      await expect(page.getByText(legacyProduction ? 'Preparing PARIS…' : 'Preparing PARIS… / Preparando a PARIS…', { exact: true })).toHaveCount(0);
    });

    test(`${slug} installment entry becomes interactive`, async ({ page }) => {
      await page.goto(`/enroll/${slug}?payment_plan=installments&funding=self_pay`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('radio', { name: /Deposit \+ payment plan/i })).toBeChecked();
      await expect(page.getByRole('button', { name: 'Continue to Secure Payment' })).toBeVisible();
      await expect(page.getByText('Loading program details...', { exact: true })).toHaveCount(0);
    });
  }

  test('enrollment metadata failure is recoverable without starting checkout', async ({ page }) => {
    const slug = 'nail-technician-apprenticeship';
    const pattern = '**/api/enroll/program/' + slug;
    await page.route(pattern, route => route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } }));
    await page.goto(`/enroll/${slug}?payment_plan=installments`, { waitUntil: 'domcontentloaded' });
    // The fallback renders only after the enroll page mounts and its
    // program fetch settles (the 503 is fulfilled immediately, but the
    // mount itself is client-side). The sibling tests on this same page
    // budget 20s for its heading for exactly that reason; the default 5s
    // budget expired first on iphone-webkit in the enrollment job
    // (158920593708) while laptop/tablet chrome passed in the same run.
    await expect(page.getByRole('heading', { name: 'Program details unavailable' })).toBeVisible({ timeout: 20_000 });
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /nail/i })).toBeVisible({ timeout: 20_000 });
  });

  test('standard intake remains available while PARIS is preparing', async ({ page }) => {
    await installInterviewFault(page, true);
    const query = 'program=barber-apprenticeship&intent=inquiry&payment=plan&funding=workone';
    const destination = `/apply/student/form?${query}`;
    const legacyProduction = await isPreLanguageGateProduction(page);
    const preparing = page.getByRole('status').filter({ hasText: legacyProduction ? /^\s*Preparing PARIS…\s*$/ : /^\s*Preparing PARIS… \/ Preparando a PARIS…\s*$/ });
    try {
      // A live request event alone cannot prove interception. Wait for
      // the injected fetch boundary to acknowledge the held resume.
      await page.goto(`/apply/student?${query}`, { waitUntil: 'domcontentloaded' });
      await waitForInterviewFault(page);
      await expect(preparing).toBeVisible();
      for (const name of ['Use standard form instead', legacyProduction ? 'Continue with the standard application' : 'Continue with the standard application / Continuar con la solicitud estándar']) {
        const link = page.getByRole('link', { name, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', destination);
      }
      await expect(preparing).toBeVisible();
    } finally {
      await releaseInterviewFault(page);
    }
    await expect(page.getByRole('alert').filter({ hasText: 'Unable to resume the application interview' })).toBeVisible();
    await expect(preparing).toHaveCount(0);
    await expectNoInterviewWrites(page);
  });

  test('unavailable PARIS session offers standard intake recovery', async ({ page }) => {
    await installInterviewFault(page, false);
    await page.goto('/apply/student?program=barber-apprenticeship&intent=inquiry', { waitUntil: 'domcontentloaded' });
    await waitForInterviewFault(page);
    await expect(page.getByRole('alert').filter({ hasText: 'Unable to resume the application interview' })).toBeVisible({ timeout: 20_000 });
    await expectNoInterviewWrites(page);
    const legacyProduction = await isPreLanguageGateProduction(page);
    const fallback = page.getByRole('link', { name: legacyProduction ? 'Continue with the standard application' : 'Continue with the standard application / Continuar con la solicitud estándar', exact: true });
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('href', '/apply/student/form?program=barber-apprenticeship&intent=inquiry');
    await fallback.click();
    await expect(page.getByRole('textbox', { name: 'First Name', exact: true })).toBeVisible();
  });
});

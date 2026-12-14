import { test, expect } from '@playwright/test';
import { siteUrls } from '../../lib/utils/site-urls';
import { peerOrigin, usesLocalDevServer } from './helpers/app-origins';

// Playwright supplies the peer LMS URL to its own Marketing dev server. A
// separately started or deployed server uses its configured canonical LMS URL.
const lmsOrigin = usesLocalDevServer('marketing') || process.env.PLAYWRIGHT_LMS_URL?.trim()
  ? peerOrigin('lms')
  : siteUrls.lms;

test.describe('Canonical application flow', () => {
  test('homepage exposes a visible application path', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Elevate/i);
    await expect(
      page.locator('main a[href*="/apply"], main a:has-text("Apply"), main button:has-text("Apply")').filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test('program discovery uses visible main-content links', async ({ page }) => {
    await page.goto('/programs');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main').first()).toBeVisible();
    expect(await page.locator('main a[href*="/programs/"]:visible').count()).toBeGreaterThan(0);
  });

  test('application chooser separates unpaid intake, paid enrollment and Host Shop access', async ({ page }) => {
    await page.goto('/apply');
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
    await expect(page).toHaveURL(/\/apply\/student\/interview/);
    await expect(page.getByRole('heading', { name: /Talk with PARIS/i })).toBeVisible();
    // Inquiry remains non-activating until the separate paid enrollment flow.
    await expect(page.getByText(/No payment, enrollment, dashboard activation/i)).toBeVisible();
    await expect(page.getByPlaceholder(/Type your answer|Escriba su respuesta/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Speak answer|Escuchar/i })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Use standard form instead' })).toBeVisible();
  });

  test('Host Shop application provides resume access and stays usable after incomplete submit', async ({ page }) => {
    await page.goto('/apply');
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
  // Cosmetology's canonical program name is the registered RAPIDS occupation
  // title, "Hair Stylist Apprenticeship" (lib/programs/canonical-data.ts), so
  // its enroll heading carries that name rather than the slug's wording.
  for (const [slug, title] of [
    ['barber-apprenticeship', /barber/i],
    ['cosmetology-apprenticeship', /hair stylist/i],
    ['esthetician-apprenticeship', /esthetician/i],
    ['nail-technician-apprenticeship', /nail/i],
  ] as const) {
    test(`${slug} intake becomes interactive`, async ({ page }) => {
      await page.goto(`/apply/student?program=${slug}&intent=inquiry`);
      await expect(page.getByPlaceholder(/Type your answer|Escriba su respuesta/i)).toBeVisible({ timeout: 50_000 });
      await expect(page.getByText('Preparing PARIS…', { exact: true })).toHaveCount(0);
    });

    test(`${slug} installment entry becomes interactive`, async ({ page }) => {
      await page.goto(`/enroll/${slug}?payment_plan=installments&funding=self_pay`);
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
    await page.goto(`/enroll/${slug}?payment_plan=installments`);
    await expect(page.getByRole('heading', { name: 'Program details unavailable' })).toBeVisible();
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /nail/i })).toBeVisible({ timeout: 20_000 });
  });

  test('standard intake remains available while PARIS is preparing', async ({ page }) => {
    let releaseResume!: () => void;
    const pendingResume = new Promise<void>(resolve => { releaseResume = resolve; });
    const interview = '**/api/paris/application-interview';
    await page.route(interview, async route => {
      if (route.request().method() !== 'GET') {
        await route.abort();
        return;
      }
      await pendingResume;
      await route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
    });
    const query = 'program=barber-apprenticeship&intent=inquiry&payment=plan&funding=workone';
    const destination = `/apply/student/form?${query}`;
    const preparing = page.getByRole('status').filter({ hasText: /^\s*Preparing PARIS…\s*$/ });
    try {
      // DOMContentLoaded can precede the streamed interview and hydration.
      // Observe the actual resume GET, then keep it pending through both checks.
      await Promise.all([
        page.waitForRequest(request =>
          request.method() === 'GET' && new URL(request.url()).pathname === '/api/paris/application-interview',
          { timeout: 45_000 },
        ),
        page.goto(`/apply/student?${query}`, { waitUntil: 'domcontentloaded' }),
      ]);
      await expect(preparing).toBeVisible();
      for (const name of ['Use standard form instead', 'Continue with the standard application']) {
        const link = page.getByRole('link', { name, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', destination);
      }
      await expect(preparing).toBeVisible();
    } finally {
      releaseResume();
    }
    await expect(page.getByRole('alert').filter({ hasText: 'Unable to resume the application interview' })).toBeVisible();
    await expect(preparing).toHaveCount(0);
  });

  test('unavailable PARIS session offers standard intake recovery', async ({ page }) => {
    let startRequests = 0;
    await page.route('**/api/paris/application-interview', route => {
      if (route.request().method() === 'POST') startRequests++;
      return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
    });
    await page.goto('/apply/student?program=barber-apprenticeship&intent=inquiry');
    await expect(page.getByRole('alert').filter({ hasText: 'Unable to resume the application interview' })).toBeVisible({ timeout: 20_000 });
    expect(startRequests).toBe(0);
    const fallback = page.getByRole('link', { name: 'Continue with the standard application', exact: true });
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('href', '/apply/student/form?program=barber-apprenticeship&intent=inquiry');
    await fallback.click();
    await expect(page.getByRole('textbox', { name: 'First Name', exact: true })).toBeVisible();
  });
});

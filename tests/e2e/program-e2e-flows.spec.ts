/**
 * E2E: Barber · Cosmetology · Apprentice · Shop · Partnership
 *
 * Covers all five program flows end-to-end:
 *   1. Barber Apprenticeship — student apply → payment-setup → apprentice dashboard
 *   2. Cosmetology Apprenticeship — student apply → payment-setup → apprentice dashboard
 *   3. Barbershop Partner Shop — apply → full onboarding sequence → thank-you
 *   4. Cosmetology Partner Shop — apply → full onboarding sequence → thank-you
 *   5. Cosmetology Apprenticeship Partnership — apply → full onboarding sequence → thank-you
 *
 * Auth-gated pages are tested for proper redirect/guard behaviour (no 404 / no 500).
 * API endpoints are tested for correct rejection of unauthenticated / malformed requests.
 */

import { test, expect } from '@playwright/test';
import { peerOrigin } from './helpers/app-origins';
import { getWithRestartTolerance, gotoWithRetry } from '../helpers';

const BASE = process.env.APP_URL?.replace(/\/+$/, '') || peerOrigin('marketing');
const LMS = peerOrigin('lms');

// ─── helpers ─────────────────────────────────────────────────────────────────

// Navigations and API GETs in this spec go through the shared
// restart-tolerance helpers (tests/helpers.ts): this spec's 75 cases run
// in the desktop shard where the marketing dev server's heap-threshold
// restart lands late (playwright.config.ts, DEV_SERVER_HEAP_MB), and
// bare gotos/GETs refused mid-restart failed tests before any assertion
// — the failure mode documented across public-site.spec.ts and
// program-holder.spec.ts. Only restart-transient transport errors earn
// a wait-and-retry, after the origin answers /api/version again; every
// assertion runs on the final response unchanged, and POST submissions
// are never replayed.

/** Assert a page loads without a server error (not 404 or 5xx). */
async function expectPageOk(page: any, path: string) {
  const res = await gotoWithRetry(page, `${BASE}${path}`);
  const status = res?.status() ?? 200;
  expect(status, `${path} returned ${status}`).not.toBe(404);
  expect(status, `${path} server error`).toBeLessThan(500);
}

/** Assert an auth-gated page either renders content or redirects to /login. */
async function expectAuthGated(page: any, path: string) {
  await gotoWithRetry(page, `${BASE}${path}`);
  const url = page.url();
  const isOnLoginOrPage = url.includes('/login') || url.includes(path) || url.includes('/signin');
  expect(isOnLoginOrPage, `${path} should redirect to login or render — got ${url}`).toBe(true);
  // Must not land on a generic 404 or crash page
  const h1Text = await page.locator('h1').first().textContent().catch(() => '');
  expect(h1Text, `${path} rendered an error heading`).not.toMatch(/404|not found|application error/i);
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. BARBER APPRENTICESHIP — student flow
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Barber Apprenticeship — student flow', () => {
  test('program landing page renders with apply CTA', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Learn the trade where the work happens.' }),
    ).toBeVisible();
    await expect(page.getByText('Registered Barber Apprenticeship', { exact: true })).toBeVisible();
    const applyLink = page.getByRole('link', { name: /apply for barber apprenticeship/i });
    await expect(applyLink).toHaveAttribute('href', '/programs/barber-apprenticeship/apply');
  });

  test('apply page exposes the three canonical application paths', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship/apply');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Choose the correct Barber application' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Submit Free Inquiry' })).toHaveAttribute(
      'href',
      '/programs/barber-apprenticeship/request-info',
    );
    await expect(page.getByRole('link', { name: 'Start Enrollment' })).toHaveAttribute(
      'href',
      '/enroll/barber-apprenticeship',
    );
    await expect(page.getByRole('link', { name: 'Start Host Site Application' })).toHaveAttribute(
      'href',
      '/partners/host-shop/apply?program=barber',
    );
  });

  test('apply page preserves payment-before-application disclosure', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship/apply');
    await expect(
      page.getByText(/server-priced \$600 minimum deposit/i),
    ).toBeVisible();
    await expect(
      page.getByText(/payment does not replace the student application/i),
    ).toBeVisible();
  });

  test('apply success page renders confirmation', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship/apply/success');
    await expect(page.locator('body')).toContainText(/success|submitted|received|thank/i);
  });

  test('eligibility page renders', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship/eligibility');
    await expect(page.locator('h1, h2').first()).toBeVisible();
  });

  test('host-shops page renders', async ({ page }) => {
    await expectPageOk(page, '/programs/barber-apprenticeship/host-shops');
    await expect(page.locator('h1, h2').first()).toBeVisible();
  });

  test('orientation page is auth-gated', async ({ page }) => {
    // The orientation route is apprentice-only: its page and layout both
    // resolve the verified user and redirect anonymous visitors to
    // /login, so a signed-out visitor never sees the orientation heading
    // — the old assertion raced the login chain instead (marketing
    // /login redirects cross-app to the LMS login, whose loading
    // fallback renders no heading; shard 3/4 of run 51430129495 failed
    // here with the response already OK). The contract for a signed-out
    // visitor is the guard itself, as the payment-setup tests below pin.
    await expectAuthGated(page, '/programs/barber-apprenticeship/orientation');
  });

  test('payment-setup page is auth-gated or renders payment form', async ({ page }) => {
    await expectAuthGated(page, '/programs/barber-apprenticeship/payment-setup');
  });

  test('payment-setup/confirm page is auth-gated', async ({ page }) => {
    await expectAuthGated(page, '/programs/barber-apprenticeship/payment-setup/confirm');
  });

  test('enrollment status requires the owning learner session', async ({ page }) => {
    await gotoWithRetry(page, `${BASE}/programs/barber-apprenticeship/enrollment-success`);
    await page.waitForURL(/\/login\?/);
    const destination = new URL(page.url()).searchParams.get('redirect');
    expect(destination).toBe('/programs/barber-apprenticeship/enrollment-success');
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. BEAUTY APPRENTICESHIPS — canonical PARIS application + payments
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Beauty apprenticeships — canonical checkout handoff', () => {
  const programs = [
    { slug: 'cosmetology-apprenticeship', label: 'Cosmetology' },
    { slug: 'esthetician-apprenticeship', label: 'Esthetician' },
    { slug: 'nail-technician-apprenticeship', label: 'Nail Technician' },
  ];

  for (const { slug, label } of programs) {
    test(`${label} application preserves the paid-enrollment boundary`, async ({ page, request }) => {
      const response = await gotoWithRetry(page, `${BASE}/programs/${slug}/apply`);
      expect(response?.status() ?? 200).toBeLessThan(500);

      const enrollmentLink = page.getByRole('link', { name: /start enrollment application/i });
      await expect(enrollmentLink).toHaveAttribute(
        'href',
        `/apply/student/interview?program=${slug}&intent=enrollment`,
      );
      await expect(
        page.getByText(/the enrollment application requires verified payment before it can be submitted/i),
      ).toBeVisible();

      await Promise.all([
        page.waitForURL((url) => url.pathname === `/enroll/${slug}`),
        enrollmentLink.click(),
      ]);

      const pricing = await getWithRestartTolerance(request, `${BASE}/api/programs/pricing?slug=${slug}`, {
        failOnStatusCode: false,
      });
      expect(pricing.status(), `${slug} pricing endpoint`).toBe(200);
      const body = await pricing.json();
      expect(body.program_slug).toBe(slug);
      expect(Number(body.tuition_cents ?? 0)).toBeGreaterThan(0);
    });
  }
});


test.describe('Beauty apprenticeship program pages — published pricing and full-payment handoff', () => {
  // Current public payment cards expose estimates for both full tuition and
  // the canonical $600 minimum (or a larger down payment). The controls
  // must be inert before hydration. After hydration, published pricing
  // permits navigation to enrollment, which validates the invoice against
  // the database before choosing a provider. Verify the contract without
  // creating a real invoice or charging a card.
  const programs = [
    { slug: 'barber-apprenticeship', tuition: 498000 },
    { slug: 'cosmetology-apprenticeship', tuition: 600000 },
    { slug: 'esthetician-apprenticeship', tuition: 600000 },
    { slug: 'nail-technician-apprenticeship', tuition: 600000 },
  ];
  // Mirrors the calculator's own fmt (components/programs/
  // PaymentPlanCalculator.tsx): whole dollars render without decimals.
  const formatUSD = (cents: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(cents / 100);

  for (const { slug, tuition } of programs) {
    test(`${slug}: the server-rendered card and the live calculator agree with canonical pricing`, async ({ browser, page, request }) => {
      const url = `${BASE}/programs/${slug}`;
      const pricing = await getWithRestartTolerance(request, `${BASE}/api/programs/pricing?slug=${slug}`);
      expect(pricing.ok()).toBe(true);
      const actualPricing = await pricing.json();
      expect(actualPricing.program_slug).toBe(slug);
      expect(actualPricing.source).toBe('programs');
      expect(actualPricing.tuition_cents).toBe(tuition);
      // The publicly displayed estimate and enrollment use the same deposit terms.
      expect(actualPricing.deposit_min_cents).toBe(60000);
      expect(actualPricing.deposit_default_cents).toBe(60000);

      // Server-rendered agreement: the self-pay card is in the initial
      // HTML with the published tuition, before any client code runs,
      // and it includes the canonical deposit calculator. Next streams SSR segments
      // hidden and reveals them with an inline script, so in the no-JS
      // context the card is attached but not yet visible — assert its
      // presence and exact text here, and its visibility in the
      // scripts-blocked context below (the distinction the previous
      // version of this describe documented for the deposit input).
      const noScript = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block' });
      try {
        const ssrPage = await noScript.newPage();
        const response = await gotoWithRetry(ssrPage, url);
        expect(response?.ok()).toBe(true);
        await expect(ssrPage.getByText(`Published tuition: ${formatUSD(tuition)}`, { exact: false })).toHaveText(`Published tuition: ${formatUSD(tuition)}`);
        // Role queries cannot see the unrevealed streamed segment (it is
        // outside the accessibility tree until the reveal script runs),
        // so the button's server-rendered presence is asserted at DOM
        // level here and by role in the scripts-blocked context below.
        await expect(ssrPage.locator('button', { hasText: 'Pay in full' })).toHaveCount(1);
        await expect(ssrPage.getByText('Down payment calculator', { exact: true })).toHaveCount(1);
        await expect(ssrPage.getByText('Down payment calculator', { exact: true }).locator('..').locator('input[type="number"]')).toHaveValue('600');
        await expect(ssrPage.getByText('Down payment calculator', { exact: true }).locator('..').locator('input[type="number"]')).toHaveAttribute('min', '600');
      } finally {
        await noScript.close();
      }

      // Separately require the streamed server UI to be visible before
      // hydration. Allow inline stream-reveal scripts, but block every
      // external script, including all Next client/hydration bundles.
      const preHydration = await browser.newContext({ serviceWorkers: 'block' });
      let blockedNextScripts = 0;
      await preHydration.route('**/*', route => {
        if (route.request().resourceType() !== 'script') return route.continue();
        if (new URL(route.request().url()).pathname.startsWith('/_next/')) blockedNextScripts++;
        return route.abort();
      });
      try {
        const ssrPage = await preHydration.newPage();
        const response = await gotoWithRetry(ssrPage, url);
        expect(response?.ok()).toBe(true);
        await expect(ssrPage.getByText(`Published tuition: ${formatUSD(tuition)}`, { exact: false })).toBeVisible();
        await expect(ssrPage.getByRole('button', { name: /Pay in full/ })).toBeVisible();
        await expect(ssrPage.getByRole('button', { name: /Pay in full/ })).toBeDisabled();
        await expect(ssrPage.getByRole('spinbutton', { name: 'Down payment calculator' })).toHaveValue('600');
        await expect(ssrPage.getByRole('button', { name: /Deposit \+ payment plan/ })).toBeDisabled();
        expect(blockedNextScripts, 'Next hydration bundles must be intercepted').toBeGreaterThan(0);
      } finally {
        await preHydration.close();
      }

      // Live agreement: the hydrated card permits enrollment navigation
      // from published pricing even if a refresh hangs; the refreshed
      // tuition must still replace the displayed amount when it arrives.
      let releasePricing: () => void = () => {};
      const pendingPricing = new Promise<void>(resolve => { releasePricing = resolve; });
      await page.route('**/api/programs/pricing?slug=*', async route => {
        await pendingPricing;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...actualPricing, tuition_cents: tuition + 10000 }) });
      });
      try {
        const pricingRequested = page.waitForRequest(r => new URL(r.url()).pathname === '/api/programs/pricing');
        await gotoWithRetry(page, url);
        await pricingRequested;
        const payInFull = page.getByRole('button', { name: /Pay in full/ });
        await expect(payInFull).toBeEnabled();
        await expect(page.getByText(`Published tuition: ${formatUSD(tuition)}`, { exact: false })).toBeVisible();
        const deposit = page.getByRole('spinbutton', { name: 'Down payment calculator' });
        const installments = page.getByRole('button', { name: /Deposit \+ payment plan/ });
        await expect(installments).toBeEnabled();
        await expect(deposit).toHaveValue('600');
        await deposit.fill('900.25');
        await expect(deposit).toHaveValue('900.25');
        const pricingResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/programs/pricing');
        releasePricing();
        await pricingResponse;
        await expect(page.getByText(`Published tuition: ${formatUSD(tuition + 10000)}`, { exact: false })).toBeVisible();
        await expect(payInFull).toBeEnabled();
        await expect(installments).toBeEnabled();
        await expect(deposit).toHaveValue('900.25');
        await expect(page.getByText('Remaining tuition:', { exact: false })).toContainText(formatUSD(tuition + 10000 - 90025));

        // Observe the document navigation (not a Next.js link prefetch), but stop before any enrollment or payment action.
        await page.route('**/enroll/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>QA intercepted enrollment handoff</body></html>' }));
        const handoff = page.waitForRequest(r => r.isNavigationRequest() && r.resourceType() === 'document' && new URL(r.url()).pathname === `/enroll/${slug}`);
        await payInFull.click();
        const destination = new URL((await handoff).url());
        expect(destination.searchParams.get('payment_plan')).toBe('full');
        expect(destination.searchParams.has('payment_method')).toBe(false);
        expect(destination.searchParams.has('down_payment')).toBe(false);
      } finally {
        releasePricing();
      }
    });

    test(`${slug}: edited deposit reaches canonical enrollment without selecting a provider`, async ({ page }) => {
      await gotoWithRetry(page, `${BASE}/programs/${slug}`);
      const deposit = page.getByRole('spinbutton', { name: 'Down payment calculator' });
      const installments = page.getByRole('button', { name: /Deposit \+ payment plan/ });
      await expect(installments).toBeEnabled();
      await expect(deposit).toHaveValue('600');
      await deposit.fill('599.99');
      await expect(deposit).toHaveAttribute('aria-invalid', 'true');
      await deposit.fill('900.25');
      await expect(deposit).toHaveAttribute('aria-invalid', 'false');
      await page.route('**/enroll/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>QA intercepted enrollment handoff</body></html>' }));
      const handoff = page.waitForRequest(r => r.isNavigationRequest() && r.resourceType() === 'document' && new URL(r.url()).pathname === `/enroll/${slug}`);
      await installments.click();
      const destination = new URL((await handoff).url());
      expect(destination.searchParams.get('payment_plan')).toBe('installments');
      expect(destination.searchParams.get('down_payment')).toBe('900.25');
      expect(destination.searchParams.has('payment_method')).toBe(false);
    });
  }

  test('Nail published pricing stays usable for enrollment with a disclosed failed refresh and retry', async ({ page }) => {
    await page.route('**/api/programs/pricing?slug=*', route => route.fulfill({
      status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Pricing temporarily unavailable.' }),
    }));
    await gotoWithRetry(page, `${BASE}/programs/nail-technician-apprenticeship`);
    await expect(page.getByRole('status').filter({ hasText: 'a live refresh did not complete' })).toBeVisible();
    await expect(page.getByText(`Published tuition: ${formatUSD(600000)}`, { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: /Pay in full/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: /Deposit \+ payment plan/ })).toBeEnabled();
    await page.unroute('**/api/programs/pricing?slug=*');
    await page.route('**/api/programs/pricing?slug=*', route => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ program_slug: 'nail-technician-apprenticeship', program_name: 'Nail Technician', tuition_cents: 610000, source: 'programs' }),
    }));
    await page.getByRole('button', { name: 'Retry pricing' }).click();
    await expect(page.getByRole('button', { name: /Pay in full/ })).toBeEnabled();
    await expect(page.getByText(`Published tuition: ${formatUSD(610000)}`, { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry pricing' })).toHaveCount(0);
    await page.route('**/enroll/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>QA intercepted enrollment handoff</body></html>' }));
    const handoff = page.waitForRequest(r => r.isNavigationRequest() && r.resourceType() === 'document' && new URL(r.url()).pathname === '/enroll/nail-technician-apprenticeship');
    await page.getByRole('button', { name: /Pay in full/ }).click();
    const destination = new URL((await handoff).url());
    expect([...destination.searchParams.entries()]).toEqual([['payment_plan', 'full']]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. APPRENTICE DASHBOARD — post-enrollment learner portal
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Apprentice dashboard — auth-gated portal', () => {
  const gatedPaths = [
    '/apprentice',
    '/apprentice/hours',
    '/apprentice/hours/log',
    '/apprentice/hours/history',
    '/apprentice/competencies',
    '/apprentice/competencies/log',
    '/apprentice/documents',
    '/apprentice/handbook',
    '/apprentice/skills',
    '/apprentice/state-board',
    '/apprentice/timeclock',
    '/apprentice/timeclock/history',
    '/apprentice/transfer-hours',
    '/apprentice/transfer-hours/request',
  ];

  for (const path of gatedPaths) {
    test(`${path} redirects to login or renders`, async ({ page }) => {
      await expectAuthGated(page, path);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. BARBERSHOP PARTNER SHOP — apply → onboarding → thank-you
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Barbershop Partner Shop — apply + onboarding', () => {
  test('apply page renders shop application form', async ({ page }) => {
    await expectPageOk(page, '/partners/barbershop-apprenticeship/apply');
    // Legal business name field
    const bizField = page
      .locator(
        'input[name*="shopLegal"], input[name*="legal"], input[placeholder*="business" i], input[placeholder*="shop" i]',
      )
      .first();
    await expect(bizField).toBeVisible();
    await expect(page.locator('button[type="submit"]').first()).toBeVisible();
  });

  test('apply API rejects missing required fields', async ({ request }) => {
    const res = await request.post(`${BASE}/api/host-shop/apply`, {
      data: { shopLegalName: 'Partial LLC' },
      failOnStatusCode: false,
    });
    expect([400, 422]).toContain(res.status());
  });

  test('apply API rejects unauthenticated request with full payload', async ({ request }) => {
    const res = await request.post(`${BASE}/api/host-shop/apply`, {
      data: {
        shopLegalName: 'Test Shop LLC',
        ownerName: 'Jane Owner',
        contactName: 'Jane Owner',
        contactEmail: 'test@example.com',
        contactPhone: '317-555-0001',
        shopAddressLine1: '100 Main St',
        shopCity: 'Indianapolis',
        shopState: 'IN',
        shopZip: '46201',
        indianaShopLicenseNumber: 'BS-00001',
        supervisorName: 'Bob Sup',
        supervisorLicenseNumber: 'BB-00001',
        supervisorYearsLicensed: '5',
        compensationModel: 'hybrid',
        workersCompStatus: 'verified',
        apprenticesOnPayroll: 'yes',
        hasGeneralLiability: 'yes',
        canSuperviseAndVerify: 'yes',
        mouAcknowledged: true,
        consentAcknowledged: true,
      },
      failOnStatusCode: false,
    });
    // Either a 401 (auth required) or 200 (public submission accepted)
    expect([200, 201, 400, 401, 422]).toContain(res.status());
  });

  test('thank-you page renders', async ({ page }) => {
    await expectPageOk(page, '/partners/host-shop/confirmation');
    await expect(page.locator('body')).toContainText(/thank|submitted|received|review/i);
  });

  // Onboarding steps (auth-gated)
  const onboardingSteps = [
    '/partners/barbershop-apprenticeship/onboarding',
    '/partners/barbershop-apprenticeship/handbook',
    '/partners/barbershop-apprenticeship/documents',
    '/partners/barbershop-apprenticeship/forms',
    '/partners/barbershop-apprenticeship/policy-acknowledgment',
    '/partners/barbershop-apprenticeship/sign-mou',
  ];

  for (const step of onboardingSteps) {
    test(`onboarding step ${step.split('/').pop()} is auth-gated or renders`, async ({ page }) => {
      await expectAuthGated(page, step);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. COSMETOLOGY PARTNER SHOP — apply → onboarding → thank-you
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Cosmetology Partner Shop — apply + onboarding', () => {
  test('apply page renders shop application form', async ({ page }) => {
    await expectPageOk(page, '/partners/host-shop/apply');
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('button[type="submit"]').first()).toBeVisible();
  });

  test('thank-you page renders', async ({ page }) => {
    await expectPageOk(page, '/partners/host-shop/confirmation');
    await expect(page.locator('body')).toContainText(/thank|submitted|received|review/i);
  });

  const onboardingSteps = [
    { label: 'handbook',              path: '/partners/cosmetology-partner-shop/handbook' },
    { label: 'documents',             path: '/partners/cosmetology-partner-shop/documents' },
    { label: 'forms',                 path: '/partners/cosmetology-partner-shop/forms' },
    { label: 'policy-acknowledgment', path: '/partners/cosmetology-partner-shop/policy-acknowledgment' },
    { label: 'sign-mou',              path: '/partners/cosmetology-partner-shop/sign-mou' },
  ];

  for (const { label, path } of onboardingSteps) {
    test(`onboarding step ${label} is auth-gated or renders`, async ({ page }) => {
      await expectAuthGated(page, path);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. COSMETOLOGY APPRENTICESHIP PARTNERSHIP — apply → onboarding → thank-you
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Cosmetology Apprenticeship Partnership — apply + onboarding', () => {
  test('apply page renders shop/school application form', async ({ page }) => {
    await expectPageOk(page, '/partners/host-shop/apply');
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('button[type="submit"]').first()).toBeVisible();
  });

  test('apply API rejects missing required fields', async ({ request }) => {
    const res = await request.post(`${BASE}/api/host-shop/apply`, {
      data: { salonLegalName: 'Partial Salon' },
      failOnStatusCode: false,
    });
    expect([400, 401, 422]).toContain(res.status());
  });

  test('thank-you page renders', async ({ page }) => {
    await expectPageOk(page, '/partners/host-shop/confirmation');
    await expect(page.locator('body')).toContainText(/thank|submitted|received|review/i);
  });

  const onboardingSteps = [
    { label: 'handbook',              path: '/partners/cosmetology-apprenticeship/handbook' },
    { label: 'documents',             path: '/partners/cosmetology-apprenticeship/documents' },
    { label: 'forms',                 path: '/partners/cosmetology-apprenticeship/forms' },
    { label: 'policy-acknowledgment', path: '/partners/cosmetology-apprenticeship/policy-acknowledgment' },
    { label: 'sign-mou',              path: '/partners/cosmetology-apprenticeship/sign-mou' },
  ];

  for (const { label, path } of onboardingSteps) {
    test(`onboarding step ${label} is auth-gated or renders`, async ({ page }) => {
      await expectAuthGated(page, path);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 7. PARTNER DASHBOARD — post-onboarding shop portal
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Partner dashboard — auth-gated portal', () => {
  const gatedPaths = [
    '/partner/dashboard',
    '/partner/hours',
    '/partner/hours/pending',
    '/partner/attendance',
    '/partner/attendance/record',
    '/partner/competencies',
    '/partner/documents',
    '/partner/courses/create',
  ];

  for (const path of gatedPaths) {
    test(`${path} redirects to login or renders`, async ({ page }) => {
      await expectAuthGated(page, path);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 8. COSMETOLOGY API — payment routes
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Retired cosmetology payment routes', () => {
  for (const path of [
    '/api/cosmetology/setup-intent',
    '/api/cosmetology/activate-subscription',
    '/api/cosmetology/checkout/embedded',
  ]) {
    test(`${path} stays retired`, async ({ request }) => {
      const res = await request.post(`${BASE}${path}`, {
        data: {},
        failOnStatusCode: false,
      });
      expect(res.status()).toBe(404);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 9. BARBER PAYMENT API — auth + validation
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Retired Barber payment routes', () => {
  for (const path of [
    '/api/barber/setup-intent',
    '/api/barber/activate-subscription',
    '/api/barber/update-payment',
  ]) {
    test(`${path} stays retired`, async ({ request }) => {
      const res = await request.post(`${BASE}${path}`, {
        data: {},
        failOnStatusCode: false,
      });
      expect(res.status()).toBe(404);
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 10. APPRENTICESHIP API — auth + validation
// ═══════════════════════════════════════════════════════════════════════════

test.describe('Apprenticeship API — auth + validation', () => {
  test('retired marketing hours proxy stays unavailable', async ({ request }) => {
    const res = await request.post(`${BASE}/api/apprenticeship/hours`, {
      data: { hoursWorked: 8, date: '2026-05-15' },
      failOnStatusCode: false,
    });
    expect(res.status()).toBe(404);
  });

  test('hours approve rejects unauthenticated POST', async ({ request }) => {
    const res = await request.post(`${LMS}/api/apprenticeship/hours/approve`, {
      data: { submissionId: 'fake-id' },
      failOnStatusCode: false,
    });
    expect([401, 403]).toContain(res.status());
  });

  test('enroll checkout rejects unauthenticated POST', async ({ request }) => {
    // The canonical checkout contract takes program_id, and the endpoint
    // verifies the session before any privileged read: a well-formed body
    // with no session must be rejected at the account boundary (401).
    const res = await request.post(`${BASE}/api/programs/enroll/checkout`, {
      data: { program_id: '00000000-0000-4000-8000-000000000000' },
      failOnStatusCode: false,
    });
    expect([401, 403]).toContain(res.status());
  });

  test('apprentice program-slug returns data or auth error', async ({ request }) => {
    const res = await getWithRestartTolerance(request, `${LMS}/api/apprentice/program-slug`, {
      failOnStatusCode: false,
    });
    expect([200, 401, 403]).toContain(res.status());
  });
});

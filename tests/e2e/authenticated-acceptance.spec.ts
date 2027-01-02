import { test, expect, type Page } from '@playwright/test';
import { appOrigin, peerOrigin } from './helpers/app-origins';
import { provisionedIdentity } from './helpers/qa-identity';
import { waitForHydratedForm } from './helpers/form-hydration';

/**
 * Authenticated acceptance — the three signed-in surfaces the P8
 * audit (Jan 2, 2027) found with no dedicated release-acceptance
 * coverage:
 *
 *   1. a learner signs in and reaches the LMS dashboard;
 *   2. an admin signs in and reaches the Admin dashboard;
 *   3. the SAME admin session opens the unified /studio root
 *      (the Invicta surface) without a login redirect.
 *
 * Fail-not-skip is the point of this spec: when the QA identities
 * are not provisioned, every test FAILS loudly instead of taking
 * the skip path the scattered shards use. The release train reads
 * this job's evidence (registered in
 * lib/ai/runtime/paris-release-acceptance.mjs as
 * `e2e-authenticated-acceptance`), and the workflow's evidence
 * check additionally requires skipped == 0, so a silently skipped
 * run can never read as acceptance.
 */

const LMS_BASE = appOrigin('lms');
const ADMIN_BASE = peerOrigin('admin');

const LEARNER = provisionedIdentity(
  process.env.E2E_LEARNER_EMAIL || process.env.TEST_STUDENT_EMAIL,
  process.env.E2E_LEARNER_PASSWORD || process.env.TEST_STUDENT_PASSWORD,
);
const ADMIN = provisionedIdentity(
  process.env.E2E_ADMIN_EMAIL,
  process.env.E2E_ADMIN_PASSWORD,
);

function requireIdentity(
  identity: { email: string; password: string } | null,
  role: string,
): { email: string; password: string } {
  if (!identity) {
    throw new Error(
      `Authenticated acceptance cannot run: the ${role} QA identity is not provisioned ` +
        'for this run (missing credentials, or the address does not embed QA_PORTAL_E2E_RUN_ID). ' +
        'Failing instead of skipping — an unprovisioned acceptance run must never read as a pass.',
    );
  }
  return identity;
}

async function login(page: Page, base: string, email: string, password: string) {
  const response = await page.goto(`${base}/login`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  expect(response?.status() ?? 200, 'Login route returned a server error').toBeLessThan(500);

  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  const submit = page.locator('button[type="submit"]').first();

  await expect(emailInput).toBeVisible({ timeout: 15_000 });
  await expect(passwordInput).toBeVisible({ timeout: 15_000 });
  await expect(submit).toBeVisible({ timeout: 15_000 });
  // The production login keeps controls disabled until React hydrates;
  // enabled controls are the authoritative user-ready signal.
  await expect(emailInput).toBeEnabled({ timeout: 20_000 });
  await expect(passwordInput).toBeEnabled({ timeout: 20_000 });
  await expect(submit).toBeEnabled({ timeout: 20_000 });

  await waitForHydratedForm(emailInput);
  await emailInput.fill(email);
  await passwordInput.fill(password);
  await submit.click();
  // Poll the committed location instead of waitForURL: waitForURL also
  // waits for the load event, which lags under load even after the
  // browser has left /login (the reasoning the apprenticeship spec's
  // login() documents).
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Login did not leave the login route',
      timeout: 30_000,
    })
    .not.toContain('/login');
}

async function expectSignedInSurface(page: Page, surface: string) {
  expect(
    new URL(page.url()).pathname,
    `${surface} redirected a signed-in session back to /login`,
  ).not.toContain('/login');
  const indicators = page.locator('h1, h2, [data-testid="dashboard"]');
  await expect(indicators.first(), `${surface} rendered no dashboard surface`).toBeVisible({
    timeout: 30_000,
  });
}

test.describe('authenticated acceptance (P8)', () => {
  test('learner signs in and reaches the LMS dashboard', async ({ page }) => {
    const learner = requireIdentity(LEARNER, 'learner');
    await login(page, LMS_BASE, learner.email, learner.password);
    await expectSignedInSurface(page, 'LMS dashboard');
  });

  test('admin signs in, reaches the Admin dashboard, and the same session opens the unified Studio root', async ({
    page,
  }) => {
    const admin = requireIdentity(ADMIN, 'admin');
    await login(page, ADMIN_BASE, admin.email, admin.password);

    const dashboardResponse = await page.goto(`${ADMIN_BASE}/dashboard`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    expect(
      dashboardResponse?.status() ?? 200,
      'Admin dashboard returned a server error',
    ).toBeLessThan(500);
    await expectSignedInSurface(page, 'Admin dashboard');

    // Same page, same session: the unified Studio root must open
    // without bouncing to a login wall — the exact surface the
    // signed-in Studio walk certifies by hand today.
    const studioResponse = await page.goto(`${ADMIN_BASE}/studio`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    expect(studioResponse?.status() ?? 200, 'Studio root returned a server error').toBeLessThan(
      500,
    );
    await expect
      .poll(() => new URL(page.url()).pathname, {
        message: 'Studio root redirected the signed-in admin session away from /studio',
        timeout: 30_000,
      })
      .toMatch(/^\/studio(\/|$)/);
    await expect(
      page.locator('h1, h2').first(),
      'Studio root rendered no workspace surface',
    ).toBeVisible({ timeout: 30_000 });
  });
});

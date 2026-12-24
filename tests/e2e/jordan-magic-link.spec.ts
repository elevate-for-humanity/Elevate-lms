import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { appOrigin } from './helpers/app-origins';

/**
 * Disposable-learner magic-link student portal access.
 *
 * Replaces the stale personal test that required a hand-generated
 * MAGIC_LINK_URL for a named student and therefore skipped every CI run.
 * The desktop-chrome workflow provisions a disposable QA learner and the
 * isolated QA Supabase project, so each test mints its own single-use
 * magic link for that learner and follows it through /auth/callback
 * (token_hash verification) exactly as an emailed link would.
 * Filename kept: playwright.config.ts lists this spec by name.
 */

const BASE = appOrigin('lms');

// A navigation the LMS dev server drops mid-flight (its memory-threshold
// restart exits the process and resets in-flight connections) surfaces
// as a transport error from page.goto, not as a page state. Mirror the
// portal specs: on a transport-shaped failure, poll the cheap
// /api/version route until the server answers again (bounded), then
// navigate once more. Any other error, or a server that never answers,
// fails exactly as before.
const NAVIGATION_TRANSIENT_MESSAGE =
  /ERR_ABORTED|ERR_CONNECTION_(?:RESET|CLOSED|REFUSED)|ERR_EMPTY_RESPONSE|ECONNRESET|ECONNREFUSED|socket hang up/i;

async function waitForLmsReady(page: Page): Promise<boolean> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const response = await page.request.get(`${BASE}/api/version`, { timeout: 5_000 });
      const ready = response.status() < 500;
      await response.dispose();
      if (ready) return true;
    } catch {
      // Server is down or still restarting; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

async function gotoWithRestartTolerance(
  page: Page,
  url: string,
  waitUntil: 'domcontentloaded' | 'networkidle' = 'domcontentloaded',
) {
  try {
    return await page.goto(url, { waitUntil });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!NAVIGATION_TRANSIENT_MESSAGE.test(message)) throw error;
    if (!(await waitForLmsReady(page))) throw error;
    return await page.goto(url, { waitUntil });
  }
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const LEARNER_EMAIL = process.env.TEST_STUDENT_EMAIL || process.env.E2E_LEARNER_EMAIL || '';

test.describe('Disposable learner — magic-link student portal access', () => {
  test.beforeEach(async ({ page }) => {
    if (SUPABASE_URL.includes('cuxzzpsyufcewtmicszk')) {
      throw new Error('Magic-link fixture must never mint links against production Supabase');
    }
    if (!SUPABASE_URL || !SERVICE_KEY || !LEARNER_EMAIL) {
      if (process.env.CI) {
        throw new Error(
          'Disposable QA learner / Supabase env not provisioned for magic-link spec',
        );
      }
      test.skip(true, 'Disposable QA Supabase env not provisioned locally');
    }
    const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase.auth.admin.generateLink({
      type: 'magiclink',
      email: LEARNER_EMAIL,
    });
    if (error) throw error;
    const tokenHash = data.properties?.hashed_token;
    expect(tokenHash, 'generateLink returned no hashed_token').toBeTruthy();
    await page.goto(
      `${BASE}/auth/callback?token_hash=${encodeURIComponent(tokenHash!)}&type=magiclink&redirect=${encodeURIComponent('/learner/dashboard')}`,
      { waitUntil: 'domcontentloaded', timeout: 30_000 },
    );
    await page.waitForURL(/\/(learner\/dashboard|lms|onboarding)/, { timeout: 30_000 });
  });

  test('1. login does not land on /unauthorized', async ({ page }) => {
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('2. login lands on /learner/dashboard or /lms', async ({ page }) => {
    const url = page.url();
    const isExpected =
      url.includes('/learner/dashboard') ||
      url.includes('/lms') ||
      url.includes('/onboarding');
    expect(isExpected, `Unexpected destination: ${url}`).toBe(true);
  });

  test('3. /learner/dashboard is accessible without redirect to /unauthorized', async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/learner/dashboard`);
    expect(page.url()).not.toContain('/unauthorized');
    expect(page.url()).not.toContain('/login');
  });

  test('4. /learner/dashboard renders student content', async ({ page }) => {
    await gotoWithRestartTolerance(page, `${BASE}/learner/dashboard`);
    const body = await page.locator('body').textContent();
    expect(/dashboard|course|program|welcome|progress|enrollment|barber/i.test(body ?? ''))
      .toBe(true);
  });

  test('5. /lms/courses is accessible (no 5xx, no /unauthorized)', async ({ page }) => {
    const res = await gotoWithRestartTolerance(page, `${BASE}/lms/courses`);
    expect(res?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('6. /lms/programs is accessible (no 5xx, no /unauthorized)', async ({ page }) => {
    const res = await gotoWithRestartTolerance(page, `${BASE}/lms/programs`);
    expect(res?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('7. no redirect loop on /lms/courses', async ({ page }) => {
    let redirectCount = 0;
    page.on('response', res => {
      if (res.status() === 307 || res.status() === 302) redirectCount++;
    });
    await gotoWithRestartTolerance(page, `${BASE}/lms/courses`, 'networkidle');
    expect(redirectCount, 'Redirect loop detected').toBeLessThan(5);
  });

  test('8. /onboarding/learner?reason=profile_missing renders (not /unauthorized)', async ({ page }) => {
    // Run 50302612861 shard 4/4: this goto died with net::ERR_ABORTED
    // while the LMS dev server logged repeated "[Error: aborted]
    // ECONNRESET" unhandled rejections — the server reset the
    // connection mid-navigation. One ready-gated retry (see
    // gotoWithRestartTolerance above); the URL assertion is unchanged.
    await gotoWithRestartTolerance(page, `${BASE}/onboarding/learner?reason=profile_missing`);
    expect(page.url()).not.toContain('/unauthorized');
  });
});

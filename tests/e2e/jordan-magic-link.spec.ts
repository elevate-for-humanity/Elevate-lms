import { test, expect } from '@playwright/test';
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
    await page.goto(`${BASE}/learner/dashboard`, { waitUntil: 'domcontentloaded' });
    expect(page.url()).not.toContain('/unauthorized');
    expect(page.url()).not.toContain('/login');
  });

  test('4. /learner/dashboard renders student content', async ({ page }) => {
    await page.goto(`${BASE}/learner/dashboard`, { waitUntil: 'domcontentloaded' });
    const body = await page.locator('body').textContent();
    expect(/dashboard|course|program|welcome|progress|enrollment|barber/i.test(body ?? ''))
      .toBe(true);
  });

  test('5. /lms/courses is accessible (no 5xx, no /unauthorized)', async ({ page }) => {
    const res = await page.goto(`${BASE}/lms/courses`, { waitUntil: 'domcontentloaded' });
    expect(res?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('6. /lms/programs is accessible (no 5xx, no /unauthorized)', async ({ page }) => {
    const res = await page.goto(`${BASE}/lms/programs`, { waitUntil: 'domcontentloaded' });
    expect(res?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');
  });

  test('7. no redirect loop on /lms/courses', async ({ page }) => {
    let redirectCount = 0;
    page.on('response', res => {
      if (res.status() === 307 || res.status() === 302) redirectCount++;
    });
    await page.goto(`${BASE}/lms/courses`, { waitUntil: 'networkidle' });
    expect(redirectCount, 'Redirect loop detected').toBeLessThan(5);
  });

  test('8. /onboarding/learner?reason=profile_missing renders (not /unauthorized)', async ({ page }) => {
    await page.goto(`${BASE}/onboarding/learner?reason=profile_missing`, {
      waitUntil: 'domcontentloaded',
    });
    expect(page.url()).not.toContain('/unauthorized');
  });
});

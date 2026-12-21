import { test, expect, type Page } from '@playwright/test';
import { gotoWithRetry, withRestartRetry } from '../helpers';
import { waitForHydratedForm } from './helpers/form-hydration';

/**
 * E2E Tests for Admin Portal
 *
 * Admin has the lowest dev heap ceiling (playwright.config.ts:
 * DEV_SERVER_HEAP_MB admin 4096) and the heaviest route graph, so its
 * memory-threshold restart lands in this shard if anywhere. A bare
 * page.goto('/login') refused/timed out mid-restart failed these tests
 * before any assertion; navigation and the whole login now use the
 * shared restart tolerance (tests/helpers.ts), with a test budget that
 * can actually contain a restart cycle. Assertions are unchanged.
 */

async function loginAsAdmin(page: Page) {
  await withRestartRetry(page, async () => {
    await gotoWithRetry(page, '/login');
    const submit = page.locator('button[type="submit"]');
    // A pre-hydration fill/click is wiped or submits natively (the
    // sibling login standard in course-builder / portal-responsive).
    await waitForHydratedForm(submit);
    await page.fill('input[type="email"]', process.env.TEST_ADMIN_EMAIL || 'admin@example.com');
    await page.fill('input[type="password"]', process.env.TEST_ADMIN_PASSWORD || 'password123');
    await submit.click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
      timeout: 30000,
      waitUntil: 'commit',
    });
  });
}

test.describe('Admin Portal', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // Login + a possible restart wait/retry cannot fit the 60s default.
    testInfo.setTimeout(240_000);
    await loginAsAdmin(page);
  });

  test('should display admin dashboard', async ({ page }) => {
    await gotoWithRetry(page, '/dashboard');

    await expect(page.getByRole('link', { name: /^Learner Dashboards/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Apprentice Dashboards/ })).toBeVisible();
  });

  test('should open the canonical student directory', async ({ page }) => {
    await gotoWithRetry(page, '/students');

    await expect(page.getByRole('heading', { name: 'Students', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Test & audit records/ })).toBeVisible();
  });

  test('should view analytics', async ({ page }) => {
    await gotoWithRetry(page, '/analytics');

    await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible();
  });

  test('should approve program holder applications', async ({ page }) => {
    await gotoWithRetry(page, '/program-holder-applications');

    await expect(
      page.getByRole('heading', { name: 'Program Holder Applications', exact: true }),
    ).toBeVisible();
  });
});

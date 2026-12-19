import { test, expect, type Page, type Request, type Response } from '@playwright/test';
import { gotoWithRetry, loginAsStudent, hasTestCredentials } from '../helpers';
import { peerOrigin } from './helpers/app-origins';

/**
 * E2E Tests for Student Portal
 */

// The LMS dev server restarts itself when its heap crosses the dev memory
// threshold (playwright.config.ts, DEV_SERVER_HEAP_MB): it logs "Server is
// approaching the used memory threshold, restarting...", exits with code
// 77, and the `next dev` CLI relaunches it, dropping in-flight requests.
// Run 47610241242 (Dec 6, job 145965571772): the restart landed at
// 05:51:17Z, seven seconds into the first attempt of 'should display
// student dashboard' (started 05:51:10Z). The /lms navigation resolved
// against the dying server, no heading ever rendered, and the 10s
// visibility assertion failed with "element(s) not found" at spec line
// 59; the whole-test retry, against the relaunched server, passed — the
// recorded flake. A bare goto + assertion cannot tell that outage from a
// genuinely broken dashboard, so openLms() below watches for an outage
// DURING the attempt (a same-origin request failing, a same-origin 5xx,
// or the navigation itself dying) and — only when one was observed —
// waits for the server to answer again and re-runs the navigation and
// check once. A failure with no observed outage, or a second failure
// after the wait, is real and propagates unchanged. This mirrors the
// restart handling in public-site.spec.ts (assertNoRuntimeFailure) and
// portal-responsive-design.spec.ts (waitForAppReady).
const LMS_READY_TIMEOUT_MS = 120_000;
const LMS_READY_POLL_MS = 2_000;

async function lmsServerReady(page: Page): Promise<boolean> {
  try {
    const response = await page.request.get('/lms', { timeout: 5_000, maxRedirects: 5 });
    return response.status() < 500;
  } catch {
    return false;
  }
}

async function waitForLmsServer(page: Page): Promise<boolean> {
  const deadline = Date.now() + LMS_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await lmsServerReady(page)) return true;
    await new Promise((resolve) => setTimeout(resolve, LMS_READY_POLL_MS));
  }
  return false;
}

async function openLms(page: Page, check: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let outage = false;
    const sameOrigin = (url: string): boolean => {
      try {
        const origin = new URL(page.url()).origin;
        return origin !== 'null' && new URL(url).origin === origin;
      } catch {
        return false;
      }
    };
    const onRequestFailed = (request: Request) => {
      if (sameOrigin(request.url())) outage = true;
    };
    const onResponse = (response: Response) => {
      if (response.status() >= 500 && sameOrigin(response.url())) outage = true;
    };
    page.on('requestfailed', onRequestFailed);
    page.on('response', onResponse);
    try {
      await page.goto('/lms');
      await page.waitForLoadState('domcontentloaded');
      await check();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const navigationDied =
        /page\.goto|net::ERR|ECONNRESET|ECONNREFUSED|Execution context was destroyed/.test(message);
      // No in-attempt signal: probe once. If the server is not answering
      // right now, the failure happened inside an outage whether or not a
      // tracked request happened to trip the listeners.
      if (!outage && !navigationDied && attempt === 0 && !(await lmsServerReady(page))) {
        outage = true;
      }
      if (attempt > 0 || (!outage && !navigationDied)) throw error;
      // An outage was observed during the attempt: the failure may be the
      // restart, not the dashboard. Wait for the server to answer again
      // and re-run once; if it never answers, the original error stands.
      if (!(await waitForLmsServer(page))) throw error;
    } finally {
      page.off('requestfailed', onRequestFailed);
      page.off('response', onResponse);
    }
  }
}

test.describe('Student Portal', () => {
  test.beforeEach(async ({}, testInfo) => {
    // loginAsStudent + openLms's restart wait (up to 120s) cannot fit
    // the 60s default test timeout: the harness killed the test before
    // its own restart retry could run.
    testInfo.setTimeout(240_000);
    test.skip(
      !hasTestCredentials(),
      'Test credentials not configured (TEST_STUDENT_EMAIL, TEST_STUDENT_PASSWORD)',
    );
  });

  test.describe('Enrollment', () => {
    test('should enroll in a course', async ({ page }) => {
      const loggedIn = await loginAsStudent(page);
      expect(loggedIn).toBeTruthy();

      // Program pages live on Marketing, not the LMS origin this spec runs
      // against. The healthcare page's enrollment CTA is the link
      // "Apply for Healthcare Training" (apps/marketing/app/programs/
      // healthcare/page.tsx) — /apply now|enroll|register/ never matches
      // it. Assert the real CTA, with its destination, and follow it.
      await gotoWithRetry(page, `${peerOrigin('marketing')}/programs/healthcare`);

      const applyButton = page.getByRole('link', {
        name: 'Apply for Healthcare Training',
        exact: true,
      });
      await expect(applyButton).toBeVisible({ timeout: 15_000 });
      await expect(applyButton).toHaveAttribute('href', '/apply/student?sector=healthcare');
      await applyButton.click();

      await page.waitForURL(/apply|application|enroll|checkout|payment|login/, {
        timeout: 15_000,
      });
      expect(page.url()).not.toContain('/programs/healthcare');
    });
  });

  test.describe('Dashboard', () => {
    test.beforeEach(async ({ page }) => {
      const loggedIn = await loginAsStudent(page);
      expect(loggedIn).toBeTruthy();
    });

    test('should display student dashboard', async ({ page }) => {
      await openLms(page, async () => {
        const dashboardIndicators = page.locator('h1, h2, [data-testid="dashboard"]');
        await expect(dashboardIndicators.first()).toBeVisible({ timeout: 10000 });

        const pageContent = await page.textContent('body');
        expect(pageContent).toMatch(/dashboard|courses|my learning|welcome/i);
      });
    });

    test('should show progress metrics', async ({ page }) => {
      await openLms(page, async () => {
        const progressIndicators = page.locator('text=/progress|completed|enrolled|courses/i');
        const count = await progressIndicators.count();

        expect(count).toBeGreaterThan(0);
      });
    });
  });

  test.describe('Course Access', () => {
    test.beforeEach(async ({ page }) => {
      const loggedIn = await loginAsStudent(page);
      expect(loggedIn).toBeTruthy();
    });

    test('should access enrolled course', async ({ page }) => {
      await openLms(page, async () => {
        const courseCard = page
          .locator(
            '[data-testid="course-card"], .course-card, a[href*="/lms/courses/"], a[href*="/courses/"]',
          )
          .first();

        if ((await courseCard.count()) > 0) {
          const initialUrl = page.url();
          await courseCard.click();
          await page.waitForLoadState('domcontentloaded');

          const newUrl = page.url();
          expect(newUrl).not.toBe(initialUrl);
          expect(newUrl).toMatch(/lms|course|learn/i);
        } else {
          const pageContent = await page.textContent('body');
          expect(pageContent).toMatch(/no courses|enroll|get started/i);
        }
      });
    });
  });
});

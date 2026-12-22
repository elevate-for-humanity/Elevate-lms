import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { appOrigin } from './helpers/app-origins';
import { waitForHydratedControl, waitForHydratedForm } from './helpers/form-hydration';

/**
 * Browser acceptance for the canonical Course Production Studio.
 *
 * The retired /admin/lms/courses/new surface no longer exists. These tests
 * exercise the current /studio/courses route and its saved course selection,
 * tab navigation, slug compatibility, fallback, and inventory refresh.
 */

const VALID_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const SECOND_UUID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';
const COURSE_BUILDER_PATH = '/studio/courses';
const ADMIN_BASE = appOrigin('admin');

// A navigation failure a dev-server memory-threshold restart can produce.
// Mirrors tests/e2e/student-login-flow.spec.ts / portal-responsive-design.
// Admin has the lowest dev heap ceiling (4096 MB) and /studio/courses is
// its heaviest compile, so the restart lands in this spec if anywhere;
// a bare goto refused mid-restart is a harness transient, not a product
// failure. Non-transient errors still throw immediately.
const NAVIGATION_TRANSIENT_MESSAGE =
  /ERR_ABORTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED_ENCODING|ECONNRESET|ERR_CONNECTION_REFUSED|ECONNREFUSED|socket hang up|(?:page\.goto|page\.waitForLoadState): Timeout \d+ms exceeded/i;

async function waitForAdminReady(request: APIRequestContext): Promise<boolean> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      // /api/version, not /: polling the root recompiles the dashboard
      // on the memory-pressured server we are waiting to recover.
      const response = await request.get(`${ADMIN_BASE}/api/version`, { timeout: 5_000 });
      if (response.status() < 400) return true;
    } catch {
      // Server is down or still restarting; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

async function gotoWithRestartTolerance(page: Page, url: string) {
  try {
    return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!NAVIGATION_TRANSIENT_MESSAGE.test(message)) throw error;
    if (!(await waitForAdminReady(page.request))) throw error;
    return page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }
}

async function loginAsAdmin(page: Page) {
  const email = process.env.TEST_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set');

  // domcontentloaded + commit, not the load event: the post-login dashboard
  // streams cards/PARIS polling and its load event can miss the window on a
  // loaded dev server even though the URL contract is already met. The
  // hydration wait is the sibling login standard (portal-responsive): a
  // pre-hydration fill/click is wiped or submits natively.
  await gotoWithRestartTolerance(page, `${ADMIN_BASE}/login`);
  const submit = page.locator('button[type="submit"]');
  await waitForHydratedForm(submit);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await submit.click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 30_000,
    waitUntil: 'commit',
  });
}

async function mockCourseInventory(page: Page, onRead?: () => void) {
  // The mocked inventory rows do not exist in the QA database, so the
  // learner-preview iframe and the integrity-check fetch would otherwise
  // cold-compile real Admin routes and query for fake UUIDs while the
  // selector assertion is polling. Neither surface is under test here;
  // isolate them like the inventory itself.
  await page.route('**/api/admin/ultimate-course-builder/learner-preview*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Preview</title>' }),
  );
  await page.route('**/api/admin/courses/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ checks: [] }),
    }),
  );
  await page.route('**/api/admin/courses', (route) => {
    onRead?.();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: VALID_UUID,
          title: 'HVAC Technician',
          slug: 'hvac-technician',
          description: 'Heating and cooling fundamentals',
          program_id: 'program-hvac',
          status: 'draft',
        },
        {
          id: SECOND_UUID,
          title: 'Barber Apprenticeship',
          slug: 'barber-apprenticeship',
          description: 'Barber theory and practical training',
          program_id: 'program-barber',
          status: 'published',
        },
      ]),
    });
  });
  await page.route('**/api/admin/dev-studio/programs', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'program-hvac', title: 'HVAC', slug: 'hvac-technician', status: 'active' },
          {
            id: 'program-barber',
            title: 'Barber Apprenticeship',
            slug: 'barber-apprenticeship',
            status: 'active',
          },
        ],
      }),
    }),
  );
}

test.describe('Course Production Studio — canonical route and selection', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // Login + cold Studio compile + 30s selector budget cannot fit the
    // 60s default test timeout on a shared dev server.
    testInfo.setTimeout(120_000);
    await loginAsAdmin(page);
  });

  test('loads the requested saved course by UUID', async ({ page }) => {
    await mockCourseInventory(page);
    await gotoWithRestartTolerance(page, `${ADMIN_BASE}${COURSE_BUILDER_PATH}?courseId=${VALID_UUID}&tab=courses`);

    await expect(page.getByRole('heading', { name: 'Course Production Studio' })).toBeVisible({ timeout: 30_000 });
    // Exactly one selector in the DOM: the Admin root layout previously
    // rendered {children} in its Suspense fallback as well as in the
    // chrome, streaming a duplicate copy of this page (duplicate
    // #ultimate-course-selector / heading) until the swap completed.
    await expect(page.locator('#ultimate-course-selector')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('#ultimate-course-selector')).toHaveValue(VALID_UUID, { timeout: 30_000 });
    await expect(page.locator('#ultimate-course-selector option:checked')).toContainText(
      'HVAC Technician',
      { timeout: 30_000 },
    );
  });

  test('resolves a saved course slug to its canonical UUID', async ({ page }) => {
    await mockCourseInventory(page);
    await gotoWithRestartTolerance(page, `${ADMIN_BASE}${COURSE_BUILDER_PATH}?courseId=barber-apprenticeship&tab=courses`);

    await expect(page.locator('#ultimate-course-selector')).toHaveValue(SECOND_UUID, { timeout: 30_000 });
    await expect(page.locator('#ultimate-course-selector option:checked')).toContainText(
      'Barber Apprenticeship',
      { timeout: 30_000 },
    );
  });

  test('falls back to the first saved course for an unknown selection', async ({ page }) => {
    await mockCourseInventory(page);
    await gotoWithRestartTolerance(page, `${ADMIN_BASE}${COURSE_BUILDER_PATH}?courseId=missing-course&tab=courses`);

    await expect(page.locator('#ultimate-course-selector')).toHaveValue(VALID_UUID, { timeout: 30_000 });
  });

  test('keeps canonical tab navigation in the Studio URL', async ({ page }) => {
    await mockCourseInventory(page);
    await gotoWithRestartTolerance(page, `${ADMIN_BASE}${COURSE_BUILDER_PATH}?courseId=${VALID_UUID}&tab=courses`);

    // This was the only test in the spec that clicked without first proving
    // the Studio had hydrated and loaded inventory (its siblings all wait
    // for the selector value). The SSR tab button is actionable before
    // React attaches selectTab, so the click was a no-op and the URL
    // assertion — 5s by default — expired on tab=courses.
    await expect(page.locator('#ultimate-course-selector')).toHaveValue(VALID_UUID, {
      timeout: 30_000,
    });
    const registryTab = page.getByRole('button', { name: 'Credential Registry', exact: true });
    await waitForHydratedControl(registryTab);
    await registryTab.click();
    await expect(page).toHaveURL(
      new RegExp(`^.+/studio/courses\\?.*courseId=${VALID_UUID}.*tab=registry`),
      { timeout: 30_000 },
    );
    // The panel itself, not just the URL sync, proves the tab switched.
    await expect(
      page.getByRole('heading', { name: 'Credential Registry record', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  });

  test('refreshes inventory without losing the selected course', async ({ page }) => {
    let inventoryReads = 0;
    await mockCourseInventory(page, () => {
      inventoryReads += 1;
    });
    await gotoWithRestartTolerance(page, `${ADMIN_BASE}${COURSE_BUILDER_PATH}?courseId=${SECOND_UUID}&tab=courses`);
    await expect(page.locator('#ultimate-course-selector')).toHaveValue(SECOND_UUID, { timeout: 30_000 });

    await page.getByRole('button', { name: 'Refresh', exact: true }).click();

    await expect.poll(() => inventoryReads).toBeGreaterThanOrEqual(2);
    await expect(page.locator('#ultimate-course-selector')).toHaveValue(SECOND_UUID, { timeout: 30_000 });
  });
});

import { test, expect } from '@playwright/test';
import { isWithdrawnProgramRequest } from '../../lib/programs/withdrawn-programs.mjs';
import { observeDocumentStability } from './helpers/document-stability';
import { getWithRestartTolerance, gotoWithRetry, isRestartTransient, waitForServerReady } from '../helpers';

test('startup monitor permits same-document history updates and detects real reloads', async ({
  page,
}) => {
  const documentState = observeDocumentStability(page);
  // Isolated fixture: no production records, network dependency or external actions.
  await page.route('https://startup-verification.invalid/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Startup fixture</title><h1>Ready</h1>',
    }),
  );
  await page.goto('https://startup-verification.invalid/');
  const baseline = await documentState();
  expect(baseline.documentRequests).toHaveLength(1);
  await page.evaluate(() => history.replaceState({ fixture: true }, '', location.href));
  expect(await documentState()).toEqual(baseline);
  await page.reload();
  const reloaded = await documentState();
  expect(reloaded.documentRequests).toHaveLength(2);
  expect(reloaded.timeOrigin).not.toBe(baseline.timeOrigin);
});

// Read-only rendering checks. Production application submission is intentionally
// excluded: it requires a controlled test account and database cleanup contract.
for (const route of [
  '/',
  '/programs',
  '/programs/bookkeeping',
  '/programs/hvac-technician',
  '/apply/student',
  '/partners/host-shop/apply',
  '/funding/workone-intake',
]) {
  test(`${route}: readable, responsive, working images`, async ({ page }, testInfo) => {
    // The canonical entry streams a server redirect to the PARIS workspace.
    // Wait for that destination, including its first development compilation.
    // The first route can include cold Next.js compilation before hydration enables navigation.
    test.setTimeout(90000);
    // A dev-server heap-threshold restart landing on this opening goto
    // (playwright.config.ts, DEV_SERVER_HEAP_MB) failed the check before
    // any assertion in the desktop shard. One wait-and-retry on a
    // restart-transient error only, after the server answers again —
    // the same handling public-site.spec.ts gives its opening gotos.
    // Assertions below run on the final response unchanged.
    let response;
    try {
      response = await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 90000 });
    } catch (error) {
      if (!isRestartTransient(error)) throw error;
      if (!(await waitForServerReady(page, null))) throw error;
      response = await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 90000 });
    }
    if (isWithdrawnProgramRequest(route, null)) {
      expect(response?.status()).toBe(410);
      expect(response?.headers()['x-robots-tag']).toContain('noindex');
      await expect(page.locator('body')).toContainText('This program is no longer available.');
      return;
    }
    expect(response?.status()).toBeLessThan(400);
    const destination = route === '/apply/student' ? '/apply/student/interview' : route;
    await page.waitForURL((url) => url.pathname === destination, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    expect(new URL(page.url()).pathname).toBe(destination);
    await expect(page.locator('main').first()).toBeVisible();
    await expect(page.locator('h1').first()).toBeVisible();
    if (route === '/programs/bookkeeping') {
      expect(response?.status()).toBe(200);
      const main = page.getByRole('main').first();
      await expect(main.getByRole('heading', { name: 'Bookkeeping / Financial Literacy', exact: true })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Program outline', exact: true })).toBeVisible();
      await expect(main.getByText('New enrollment for this offering is currently closed.', { exact: false })).toBeVisible();
    }
    if (route === '/apply/student') {
      await expect(
        page.getByRole('heading', {
          name: 'Intake Application — talk with PARIS',
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(/No payment, enrollment, dashboard activation, or Host Shop placement is completed by intake\./),
      ).toBeVisible();
    }
    if (route === '/') {
      const trigger = page.getByRole('button', { name: 'Open menu', exact: true });
      if (await trigger.isVisible()) {
        await trigger.click();
        const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
        await expect(menu).toBeVisible();
        await expect(
          menu.getByRole('link', { name: 'Testing Center', exact: true }),
        ).toHaveAttribute('href', '/testing');
        const bounds = await menu.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(testInfo.project.use.viewport!.width);
        await page.screenshot({ path: testInfo.outputPath('navigation-open.png') });
        if (testInfo.project.use.viewport!.width === 1439) {
          const originalViewport = page.viewportSize()!;
          await page.setViewportSize({ ...originalViewport, width: 1440 });
          await expect(menu).toBeHidden();
          await expect
            .poll(() => page.evaluate(() => document.body.style.overflow))
            .not.toBe('hidden');
          await page.setViewportSize(originalViewport);
          await trigger.click();
          await expect(menu).toBeVisible();
        }
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(trigger).toBeFocused();
      }
    }
    const geometry = await page.evaluate(() => {
      const root = document.documentElement;
      return {
        viewport: innerWidth,
        content: root.scrollWidth,
        heading: getComputedStyle(document.querySelector('h1')!).fontSize,
      };
    });
    expect(geometry.content).toBeLessThanOrEqual(geometry.viewport + 1);
    expect(parseFloat(geometry.heading)).toBeGreaterThanOrEqual(24);
    if (route === '/programs') {
      const choices = page.getByRole('group', { name: 'Featured programs' }).getByRole('button');
      for (const choice of await choices.all()) {
        const bounds = await choice.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(testInfo.project.use.viewport!.width);
        expect(bounds!.width).toBeGreaterThanOrEqual(44);
        expect(bounds!.height).toBeGreaterThanOrEqual(44);
      }
      await choices.last().click();
      await expect(
        page.getByRole('heading', { name: 'Certified Nursing Assistant', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: 'Program details' })).toHaveAttribute(
        'href',
        '/programs/cna',
      );
      await choices.first().click();
    }
    // Visit each visible image so lazy assets load before checking or capturing
    // the whole page. A still-pending request must not count as a passing image.
    for (const image of await page.locator('main img').all()) {
      if (!(await image.isVisible())) continue;
      await image.scrollIntoViewIfNeeded();
      const imageSource = await image.evaluate((element) => {
        const img = element as HTMLImageElement;
        return img.currentSrc || img.src;
      });
      await expect
        .poll(
          () =>
            image.evaluate((element) => {
              const img = element as HTMLImageElement;
              return img.complete ? img.naturalWidth : 0;
            }),
          { message: `Image failed to load: ${imageSource}`, timeout: 15000 },
        )
        .toBeGreaterThan(0);
    }
    await page.locator('h1').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('render.png'), fullPage: true });
  });
}

test('closed bookkeeping application and enrollment entry points return 410', async ({ request }) => {
  for (const path of [
    '/apply/student?program=bookkeeping',
    '/apply/student/form?program=bookkeeping&intent=enrollment',
    '/programs/bookkeeping/apply',
    '/enroll/bookkeeping',
    '/enroll/bd503ebf-d8e1-4c79-9efe-a72c001589b4',
    '/api/enroll/program/bookkeeping',
    '/api/enroll/program/bd503ebf-d8e1-4c79-9efe-a72c001589b4',
  ]) {
    const response = await getWithRestartTolerance(request, path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(410);
    expect(response.headers()['cache-control'], path).toBe('no-store');
  }
});


test('header controls remain unobscured across drawer and desktop transitions', async ({ page }) => {
  await gotoWithRetry(page, '/');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const header = page.locator('header[data-site-header]');
  const nav = header.getByRole('navigation', { name: 'Main navigation', exact: true });
  const drawer = header.getByRole('button', { name: 'Open menu', exact: true });
  const desktop = (page.viewportSize()?.width ?? 0) >= 1440;
  if (!desktop) {
    await expect(nav).toBeHidden();
    await expect(drawer).toBeVisible();
    await drawer.click({ trial: true });
    return;
  }
  await expect(nav).toBeVisible();
  await expect(drawer).toBeHidden();
  const signIn = header.getByRole('link', { name: 'Sign In', exact: true });
  const apply = header.getByRole('link', { name: 'Apply', exact: true });
  await expect(signIn).toBeVisible();
  await expect(apply).toBeVisible();
  const bounds = await signIn.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.width).toBeGreaterThanOrEqual(24);
  expect(bounds!.height).toBeGreaterThanOrEqual(24);
  for (const item of await nav.locator(':scope > *').all()) {
    const rect = await item.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(bounds!.x + 0.5);
  }
  await signIn.click({ trial: true });
  await apply.click({ trial: true });
});

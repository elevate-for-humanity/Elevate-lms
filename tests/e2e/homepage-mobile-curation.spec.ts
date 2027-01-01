import { expect, test, type Page } from '@playwright/test';
import { gotoWithRetry, withRestartRetry } from '../helpers';

// Geometry measured at domcontentloaded catches transient overflow while
// fonts/streamed cards settle. Poll the overflow condition (persistent
// overflow still fails) instead of sampling once. A marketing dev-server
// memory-threshold restart (playwright.config.ts, DEV_SERVER_HEAP_MB)
// landing on a goto — or mid-check, surfacing as ECONNRESET /
// "Execution context was destroyed" from page.evaluate, as on
// /programs/business in shard 4 — is a harness transient, not a layout
// failure: navigation uses gotoWithRetry and each check re-runs whole
// via withRestartRetry (tests/helpers.ts) only on a restart-transient
// error, after the server answers again. Assertions are identical on
// every attempt and the test budget can contain a restart cycle.
async function expectNoHorizontalOverflow(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      { message: 'page-level horizontal overflow', timeout: 10_000 },
    )
    .toBeLessThanOrEqual(1);
}

// Read-only public tests. Point PLAYWRIGHT_BASE_URL at the candidate deployment.
const SHOPS = ['Cal’s Kutz Studio', 'Kountry Kutz Barbershop', 'Salon Saloon'];
const SHOP_LINKS = ['/host-shops/cals-kutz-studio', '/host-shops/kountry-kutz-barbershop', '/host-shops/salon-saloon'];

for (const width of [320, 390, 768, 1440]) {
  test(`enrollment cards reserve readable copy at ${width}px`, async ({ page }) => {
    test.setTimeout(240_000);
    await withRestartRetry(page, async () => {
      await page.setViewportSize({ width, height: 844 });
      await gotoWithRetry(page, '/');
      const steps = page.locator('[data-home-enrollment-steps] li a');
      await expect(steps).toHaveCount(3);
      for (const step of await steps.all()) {
        await step.scrollIntoViewIfNeeded();
        const image = step.locator('img');
        await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
        const heading = await step.locator('h3').boundingBox();
        const photo = await image.boundingBox();
        const card = await step.boundingBox();
        expect(heading!.width).toBeGreaterThan(145);
        expect(photo!.width).toBeLessThanOrEqual(81);
        expect(heading!.x).toBeGreaterThanOrEqual(photo!.x + photo!.width);
        expect(heading!.x + heading!.width).toBeLessThanOrEqual(card!.x + card!.width);
      }
      await expect(page.locator('[data-hvac-program-video], #hvac-program-film')).toHaveCount(0);
    });
  });

  test(`curated homepage at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await withRestartRetry(page, async () => {
      await page.setViewportSize({ width, height: 900 });
      await gotoWithRetry(page, '/');
      const home = page.locator('main[data-homepage-curation="20261004"]');
      await expect(home).toBeVisible();
      const cards = home.locator('[data-featured-shop]');
      await expect(cards).toHaveCount(SHOPS.length);
      await expect(home.locator('aside[aria-labelledby="downtown-beauty-preview"]')).toHaveCount(0);
      for (const card of await cards.all()) {
        await expect(card.locator('img')).toHaveCount(1);
        await expect(card.locator('a')).toHaveCount(1);
      }
      expect(await cards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-featured-shop')))).toEqual(SHOPS);
      expect(await cards.locator('a').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).toEqual(SHOP_LINKS);
      for (const image of await cards.locator('img').all()) {
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      }
      const grid = home.locator('[data-featured-shops]');
      const columns = await grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(width < 640 ? 1 : width < 1024 ? 2 : 3);
      expect((await grid.boundingBox())!.width).toBeLessThanOrEqual(1152);
      const boxes = await cards.evaluateAll((nodes) => nodes.map((node) => {
        const box = node.querySelector('img')!.getBoundingClientRect();
        return { width: box.width, height: box.height, left: box.left, right: box.right };
      }));
      for (const box of boxes) {
        expect(Math.abs(box.width / box.height - 16 / 10)).toBeLessThan(0.03);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width + 1);
      }
      const details = page
        .locator('footer details[data-responsive-details]')
        .filter({ hasText: /^Apprenticeships/ });
      const button = details.locator('summary');
      const nav = details.getByRole('navigation', { name: 'Footer apprenticeships' });
      await expect(details).toHaveCount(1);
      if (width < 768) {
        await expect(details).not.toHaveAttribute('open');
        await expect(nav).toBeHidden();
        await button.click();
        await expect(details).toHaveAttribute('open', '');
        await expect(nav).toBeVisible();
        await button.click();
        await expect(details).not.toHaveAttribute('open');
        await expect(nav).toBeHidden();
      } else {
        await expect(details).toHaveAttribute('open', '');
        await expect(nav).toBeVisible();
      }
      await expectNoHorizontalOverflow(page);
      await home.scrollIntoViewIfNeeded();
      await testInfo.attach(`homepage-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });
  });
}

for (const route of ['/programs/hvac-technician', '/programs/cdl-training', '/programs/bookkeeping', '/programs/business', '/programs/barber-apprenticeship', '/programs/cosmetology-apprenticeship']) {
  test(`public mobile reading layout: ${route}`, async ({ page }) => {
    test.setTimeout(240_000);
    await withRestartRetry(page, async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const response = await gotoWithRetry(page, route);
      expect(response?.ok()).toBe(true);
      await expect(page.locator('#main-content.site-main')).toBeVisible();
      await expect(page.locator('footer[data-public-footer]')).toBeVisible();
      await expectNoHorizontalOverflow(page);
      const details = page
        .locator('details[data-responsive-details]')
        .filter({ hasText: 'Your 10 enrollment and completion steps' })
        .first();
      if (route.endsWith('apprenticeship')) {
        await expect(details).not.toHaveAttribute('open', '');
        const summary = details.locator('summary');
        await expect(summary).toBeVisible();
        await summary.click();
        await expect(details).toHaveAttribute('open', '');
        await expect(details.locator('.responsive-details-panel')).toBeVisible();
        await expect(page.getByText('Wages and tuition are separate.', { exact: true })).toBeVisible();
      }
    });
  });
}

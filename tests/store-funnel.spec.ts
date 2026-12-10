import { test, expect, type APIRequestContext } from '@playwright/test';
import { PlatformFeature } from '../lib/platform/features';
import { STORE_FEATURE_PROOFS, STORE_PRODUCT_PROOFS } from '../lib/store/offer-proof';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
test.use({ baseURL });

async function expectDeployedStore({ request }: { request: APIRequestContext }) {
  const sha = process.env.EXPECTED_STORE_SHA;
  if (!sha) return;
  expect(sha).toMatch(/^[a-f0-9]{40}$/);
  const response = await request.get('/api/version', { headers: { 'cache-control': 'no-cache' } });
  try {
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ service: 'store', commitSha: sha });
  } finally {
    await response.dispose();
  }
}
test.beforeAll(expectDeployedStore);
test.afterAll(expectDeployedStore);

async function expectRouteHealthy(request: APIRequestContext, path: string) {
  const response = await request.get(path, { maxRedirects: 5 });
  try {
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toContain('text/html');
  } finally {
    await response.dispose();
  }
}

async function expectRoutesHealthy(request: APIRequestContext, paths: string[]) {
  for (let start = 0; start < paths.length; start += 4) {
    await Promise.all(paths.slice(start, start + 4).map(path => expectRouteHealthy(request, path)));
  }
}

test.describe('Store funnel release contract', () => {
  test('core store routes and legacy demo compatibility routes resolve', async ({ request }) => {
    await expectRoutesHealthy(request, [
      '/store', '/store/plans', '/store/trial', '/store/proof',
      '/store/demo/admin', '/store/demo/student', '/store/demo/employer', '/store/demo/institutional',
      '/store/demo/crm', '/store/demo/lms', '/store/demo/website',
      '/store/demo/capability/crm', '/store/demo/capability/lms',
    ]);
  });

  test('all visible Store product links resolve and their evidence destinations exist', async ({ page, request }) => {
    await page.goto('/store');
    const all = page.getByRole('button', { name: 'View All', exact: true });
    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');

    const hrefs = await page.locator('a[href^="/store"]').evaluateAll((anchors) =>
      [...new Set(anchors.map(anchor => anchor.getAttribute('href')!))],
    );
    const paths = [...new Set(hrefs.map(href => href.split('#')[0]))];
    expect(paths).toContain('/store/apps/website-builder');
    await expectRoutesHealthy(request, paths);
    // The proof model (lib/store/offer-proof.ts) backs public offers with
    // evidence destinations — demos and product pages — not /store/proof#
    // anchor links from the cards (the retired design this test used to
    // assert). Every public-demo destination the proof data promises must
    // resolve, and the apprenticeship offer's demo must be linked from the
    // marketplace itself. Assertions are driven by the same data module
    // the proof page renders from, so they cannot drift from the model.
    const publicDemoPaths = [...new Set(
      [...Object.values(STORE_FEATURE_PROOFS), ...Object.values(STORE_PRODUCT_PROOFS)]
        .filter(proof => proof && 'access' in proof && proof.access === 'public-demo')
        .map(proof => proof.evidenceHref)
        .filter(href => href.startsWith('/'))
        .map(href => href.split('#')[0]),
    )];
    expect(publicDemoPaths.length).toBeGreaterThan(0);
    await expectRoutesHealthy(request, publicDemoPaths);
    const apprenticeship = STORE_FEATURE_PROOFS[PlatformFeature.APPRENTICESHIP];
    expect(apprenticeship?.access).toBe('public-demo');
    expect(paths).toContain(apprenticeship!.evidenceHref.split('#')[0]);
  });

  test('buyers can filter the marketplace and open the apprenticeship demo', async ({ page }) => {
    await page.goto('/store#marketplace');
    const marketplace = page.locator('#marketplace');
    await expect(marketplace.getByRole('button', { name: /^Business Platform/ })).toHaveAttribute('aria-pressed', 'true');
    const education = marketplace.getByRole('button', { name: /^Education & Workforce/ });
    await education.click();
    await expect(education).toHaveAttribute('aria-pressed', 'true');
    await expect(marketplace.getByRole('button', { name: 'View All' })).toHaveAttribute('aria-pressed', 'false');
    // The card's demo action is the offer-proof evidence destination for
    // Apprenticeship Management (lib/store/offer-proof.ts), rendered by
    // the marketplace as its "Open Live Demo" link.
    const apprenticeship = STORE_FEATURE_PROOFS[PlatformFeature.APPRENTICESHIP];
    expect(apprenticeship?.access).toBe('public-demo');
    const card = marketplace.locator('article').filter({ has: page.getByRole('heading', { name: 'Apprenticeship Management' }) });
    const demo = card.getByRole('link', { name: 'Open Live Demo' });
    await expect(demo).toHaveAttribute('href', apprenticeship!.evidenceHref);
    await demo.click();
    await expect(page).toHaveURL(new RegExp(apprenticeship!.evidenceHref.replace(/\//g, '\\/') + '$'));
    await expect(page.getByRole('heading', { name: 'Employer Portal', level: 1, exact: true })).toBeVisible();
  });

  test('guided setup carries the selected audience and recommendations into trial', async ({ page }) => {
    await page.goto('/store#guided-setup');
    await page.getByRole('button', { name: 'Start or grow a business' }).click();
    await page.getByRole('button', { name: 'Small business' }).click();
    await page.getByRole('link', { name: 'Start guided trial' }).click();
    await expect(page.getByText('Your guided recommendations will carry forward')).toBeVisible();
    const destination = new URL(page.url());
    expect(destination.pathname).toBe('/store/trial');
    expect(destination.searchParams.get('goal')).toBe('business');
    expect(destination.searchParams.get('org')).toBe('small-business');
    expect(destination.searchParams.get('recommended')?.split(',')).toEqual(expect.arrayContaining(['website_builder', 'crm']));
  });

  test('a buyer can add, update, reload and remove a workbook in a private browser cart', async ({ page }) => {
    await page.goto('/store/workbooks');
    await page.getByRole('link', { name: 'Add barbering workbook to cart' }).click();
    await expect(page).toHaveURL(/\/store\/cart$/);
    await expect(page.getByText('1 item', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Increase quantity' }).click();
    await expect(page.getByText('2 items', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('2 items', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Decrease quantity' }).click();
    await expect(page.getByText('1 item', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Remove .*barber/i }).click();
    await expect(page.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
  });

  test('mobile calculator labels fit and changing student count updates annual cost', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/store');
    const students = page.getByRole('slider', { name: 'Students per Year' });
    await students.scrollIntoViewIfNeeded();
    await expect(students).toHaveValue('50');
    const ticks = students.locator('..').locator('span');
    await expect(ticks).toHaveText(['10', '50', '500']);
    const [min, current, max] = await ticks.evaluateAll(labels =>
      labels.map(label => { const { x, right } = label.getBoundingClientRect(); return { x, right }; }),
    );
    expect(min.x).toBeGreaterThanOrEqual(0);
    expect(min.right).toBeLessThan(current.x);
    expect(current.right).toBeLessThan(max.x);
    expect(max.right).toBeLessThanOrEqual(390);
    await students.press('ArrowRight');
    await expect(students).toHaveValue('60');
    await expect(page.getByText('$60,000', { exact: true })).toBeVisible();
  });
});

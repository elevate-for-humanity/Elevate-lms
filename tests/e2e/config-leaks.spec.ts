import { test, expect } from '@playwright/test';

const PATHS = [
  '/',
  '/blog',
  '/skilled-trades-training-indiana',
  '/programs/skilled-trades',
  '/cna-training-indianapolis',
  '/hvac-training-indianapolis',
  '/cdl-training-indianapolis',
  '/programs/culinary-apprenticeship',
  '/programs/cdl-training',
  '/programs/hvac-technician',
  '/programs/cna',
  '/programs/bookkeeping',
  '/programs',
  '/employers',
];

test.describe('PLATFORM_DEFAULTS must not leak in public HTML', () => {
  for (const path of PATHS) {
    test(`no raw placeholders on ${path}`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBeLessThan(400);
      // Inspect the original HTML even if hydration immediately redirects.
      expect(res?.headers()['content-type']).toContain('text/html');
      if (!res) throw new Error('Missing document response for ' + path);
      const source = await res.text();
      let rendered = '';
      await expect(async () => {
        rendered = await page.content();
        expect(rendered).toContain('<body');
      }).toPass({ timeout: 10_000 });
      const html = source + '\n' + rendered;
      expect(html).not.toContain('{PLATFORM_DEFAULTS.orgName}');
      expect(html).not.toContain('${PLATFORM_DEFAULTS.orgName}');
      expect(html).not.toContain('alt={PLATFORM_DEFAULTS.orgName}');
    });
  }
});

import { expect, test } from '@playwright/test';

test('an empty submission while scripts load survives hydration without delivery', async ({ page }) => {
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { resume = resolve; });
  const requests: string[] = [];
  await page.route('**/api/contact', route => {
    requests.push(route.request().method());
    return route.abort();
  });
  await page.route('**/_next/static/**/*.js*', async route => {
    await ready;
    await route.continue();
  });
  try {
    await page.goto('/contact', { waitUntil: 'commit' });
    const form = page.locator('#contact-form');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await form.getByRole('button', { name: 'Send Message', exact: true }).click();
    await expect(form.locator(':user-invalid').first()).toBeAttached();
  } finally {
    resume();
  }
  const feedback = page.locator('#contact-form').getByRole('alert');
  await expect(feedback).toContainText('Please complete each required field');
  await page.locator('#contact-form input[type="email"]').fill('test@example.test');
  await expect(feedback).toHaveCount(0);
  expect(requests).toEqual([]);
});

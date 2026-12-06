import { expect, test } from '@playwright/test';

const store = 'https://store.elevateforhumanity.org';

test('the dedicated QA learner can sign in to Store and reload their purchases', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'store-account', 'Runs only in the Store account acceptance project');
  if (process.env.QA_STORE_ACCOUNT_ACCEPTANCE !== '1' || process.env.PORTAL_E2E_SECRET_SCOPE !== 'production') {
    throw new Error('The Store account test requires the managed production acceptance job');
  }
  const email = process.env.E2E_LEARNER_EMAIL;
  const password = process.env.E2E_LEARNER_PASSWORD;
  if (!email || !password) throw new Error('The dedicated QA learner credentials are required');

  await page.goto(store + '/store/orders');
  await expect(page).toHaveURL(store + '/login?redirect=%2Fstore%2Forders');
  await expect(page.getByRole('heading', { name: 'Sign in to your Store account' })).toBeVisible();

  // Authenticate through the same first-party endpoint as the Store sign-in form.
  // A read-only purchases visit needs no invoice, payment event or entitlement.
  const response = await page.request.post(store + '/api/auth/signin', {
    data: { email, password },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  await response.dispose();
  await page.goto(store + '/store/orders');
  await expect(page.getByRole('heading', { name: 'My purchases' })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(store + '/store/orders');
  await expect(page.getByRole('region', { name: 'Order history' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Purchased access' })).toBeVisible();
});

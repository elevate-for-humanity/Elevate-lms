import { test, expect } from '@playwright/test';
import { appOrigin } from './helpers/app-origins';

const marketing = appOrigin('marketing');

test('Supersonic advertises free simple returns and routes clients to the inquiry', async ({ page }) => {
  await page.goto(`${marketing}/tax`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/qualifying simple returns/i);
  await page.getByRole('link', { name: 'See free tax offers' }).click();
  const offers = page.getByRole('region', { name: 'Free tax preparation offers' });
  await expect(offers).toBeVisible();
  for (const title of ['First W-2 free', 'Seniors', 'Students', 'People with disabilities']) {
    await expect(offers.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
  await expect(offers.getByText('$0', { exact: true })).toHaveCount(4);
  await offers.getByRole('link', { name: 'Request free tax preparation' }).click();
  await expect(page).toHaveURL(/\/tax-software\/contact#free-preparation$/);
  await page.getByRole('region', { name: 'Free tax preparation offers' }).getByRole('link', { name: 'Request free tax preparation' }).click();
  await expect(page).toHaveURL(/#request-help$/);
  await page.getByLabel('What help do you need?').selectOption('free-preparation');
  await expect(page.getByLabel('What help do you need?')).toHaveValue('free-preparation');
  await page.goto(`${marketing}/tax-software/pricing`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('region', { name: 'Free tax preparation offers' })).toBeVisible();
  await expect(page.getByText(/owner to publish/i)).toHaveCount(0);
  await expect(page.getByText(/fee are confirmed in the bank agreement/i)).toBeVisible();
});

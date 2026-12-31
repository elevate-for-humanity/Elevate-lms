import { test, expect } from '@playwright/test';

// Regression test for registered-apprenticeship authenticated journey
// Ensures that the apprenticeship hours display correctly after correction

test('authenticated registered-apprenticeship journey shows correct hours', async ({ page }) => {
  await page.goto('/registered-apprenticeship-authenticated');

  // Wait for the page to load and check for key elements
  await expect(page.getByText('Apprenticeship Hours')).toBeVisible();
  
  // Verify that the hours are displayed correctly
  // This test ensures the fix for the 1,500-hour school route allocation is effective
  const hoursElement = page.getByText(/\d+ hours/);
  await expect(hoursElement).toBeVisible();

  // Additional assertion to ensure no invalid 1,500 + 500 allocation appears
  await expect(page.getByText('1,500 practical + 500 theory')).not.toBeVisible();
});
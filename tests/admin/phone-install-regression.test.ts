import { test, expect } from '@playwright/test';

// Regression test for admin Install Phone screen displaying correct contact info
// instead of non-working phone number (463) 240-1404

test('admin install phone screen shows working contact info', async ({ page }) => {
  await page.goto('/admin/phone/install');

  // Should not contain the non-working phone number
  await expect(page).not.toContainText('(463) 240-1404');

  // Should contain working contact information
  await expect(page).toContainText('contact@elevate.io');
  await expect(page).toContainText('support.elevate.io');
});
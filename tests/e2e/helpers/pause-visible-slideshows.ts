import { expect, type Page } from '@playwright/test';

export async function pauseVisibleSlideshows(page: Page) {
  // Responsive layouts retain hidden, unhydrated gallery markup. Only the
  // presented controls can be operated. Visible disabled controls still fail
  // normal click actionability; never force clicks or suppress failures.
  const playing = page.locator('main').getByRole('button', {
    name: 'Pause slideshow', exact: true,
  });
  const count = await playing.count();
  for (let index = 0; index < count; index++) {
    await playing.first().click();
    await expect(playing).toHaveCount(count - index - 1);
  }
}

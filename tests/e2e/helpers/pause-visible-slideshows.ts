import { expect, type Page } from '@playwright/test';

export async function pauseVisibleSlideshows(page: Page, timeoutMs = 15_000) {
  const main = page.locator('main');
  const playing = main.getByRole('button', { name: 'Pause slideshow', exact: true });
  const paused = main.getByRole('button', { name: 'Play slideshow', exact: true });
  const deadline = Date.now() + timeoutMs;
  function timeLeft() {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error('Slideshow controls did not settle before the deadline');
    return remaining;
  }

  while (await playing.count()) {
    // Pin the actual element being clicked. A different gallery may appear
    // anywhere in the DOM while the browser scrolls to this control.
    const control = await playing.first().elementHandle({ timeout: timeLeft() });
    try {
      await control.click({ timeout: timeLeft() });
      await expect.poll(
        () => paused.evaluateAll((buttons, clicked) => buttons.some(button => button === clicked), control),
        {
          timeout: Math.min(5_000, timeLeft()),
          message: 'Clicked slideshow control must change to Play slideshow',
        },
      ).toBe(true);
    } finally {
      await control.dispose();
    }
  }
}

import { expect, type Locator } from '@playwright/test';

/**
 * Wait until React has attached its handlers to the control's form. A click
 * before hydration submits the form natively (GET `/login?`), which reloads the
 * page with empty fields and never signs in.
 */
export async function waitForHydratedForm(control: Locator, timeout = 60_000) {
  await expect
    .poll(
      () =>
        control
          .evaluate((el) => {
            const form = el.closest('form');
            return !!form && Object.keys(form).some((key) => key.startsWith('__reactProps$'));
          })
          .catch(() => false),
      { message: 'Login form did not hydrate', timeout },
    )
    .toBe(true);
}

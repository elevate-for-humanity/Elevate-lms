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

/**
 * Wait until React has attached its props (including the click handler)
 * to a standalone control. A click that lands before hydration is a
 * no-op — the server-rendered button is visible and actionable, so
 * Playwright's click succeeds while nothing happens — and any wait for
 * the click's effect then burns its full timeout. Same hydration signal
 * as waitForHydratedForm, read from the control itself instead of its
 * form.
 */
export async function waitForHydratedControl(control: Locator, timeout = 60_000) {
  await expect
    .poll(
      () =>
        control
          .evaluate((el) =>
            Object.keys(el).some((key) => key.startsWith('__reactProps$')),
          )
          .catch(() => false),
      { message: 'Control did not hydrate', timeout },
    )
    .toBe(true);
}

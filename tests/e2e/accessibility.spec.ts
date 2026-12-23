import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PUBLIC_ROUTES = [
  '/',
  '/programs',
  '/apprenticeships',
  '/programs/business-administration',
  '/programs/hvac-technician',
  '/programs/cdl-training',
  '/programs/barber-apprenticeship',
  '/partners/host-shops',
  '/funding',
  '/check-eligibility',
  '/apply',
  '/apply/student',
  '/partners/host-shop/apply',
  '/contact',
] as const;

type DomSettleState = {
  __efhLastDomMutationAt: number;
  __efhDomMutationCount: number;
  __efhDomSettleObserver?: MutationObserver;
};

// The scan used to sleep a fixed 300ms after the heading appeared and
// then run axe. Late-mounting DOM (cookie banners, the chat widget) can
// land after any fixed sleep on a slow load, so the scan measured a
// different page from run to run. Wait for the actual condition instead:
// no DOM node has been added or removed for a full 300ms window, tracked
// by a MutationObserver — the same activity-quiescence shape
// employer-onboarding.spec.ts uses for client reads. If the page never
// settles, the poll fails the test loudly instead of scanning a moving
// page and flaking on whichever nodes happened to be present.
//
// The mutation clock lives IN the page: the observer stamps the
// wall-clock time of the last counted mutation plus a running count on
// window, and each poll check is a single lightweight evaluate that
// reads both stamps and computes the quiet age from those in-page
// timestamps. The earlier shape recomputed the age inside the very
// renderer being measured on every poll; under CI load that channel
// wedged (one evaluate stayed pending ~19.6s in run 49298391760), so
// the poll never observed the >=300ms quiet window even though the
// mutation-age readings (42ms -> 224ms) showed the DOM had already
// gone quiet. With in-page stamps, a slow or late evaluate can no
// longer fake a young mutation age: whenever it returns, its
// timestamps tell the truth about how long the DOM has been quiet.
async function waitForDomSettled(page: Page, scope: 'page' | 'images' = 'page') {
  await page.evaluate((scope) => {
    const state = window as unknown as DomSettleState;
    state.__efhDomSettleObserver?.disconnect();
    state.__efhLastDomMutationAt = Date.now();
    state.__efhDomMutationCount = 0;
    // A playing video or other live text can change continuously. For the
    // alt check, track every image across the document, including late
    // subtree mounts, removals and changes to the alt attribute itself.
    const containsImage = (node: Node) =>
      node instanceof Element && (node.matches('img') || !!node.querySelector('img'));
    state.__efhDomSettleObserver = new MutationObserver((records) => {
      if (scope === 'images' && !records.some(record =>
        record.type === 'attributes'
          ? record.target instanceof HTMLImageElement
          : Array.from(record.addedNodes).some(containsImage) ||
            Array.from(record.removedNodes).some(containsImage)
      )) return;
      state.__efhLastDomMutationAt = Date.now();
      state.__efhDomMutationCount += 1;
    });
    state.__efhDomSettleObserver.observe(document.documentElement, {
      childList: true, subtree: true,
      ...(scope === 'images' ? { attributeFilter: ['alt'] } : {}),
    });
  }, scope);
  let lastReading = { quietForMs: 0, mutationCount: 0 };
  try {
    // Keep the quiet-window clock in the page. A sequence of remote
    // evaluate polls can spend its entire timeout waiting for WebKit's
    // renderer under CI load even when no relevant mutation occurred.
    await page.waitForFunction(
      () => {
        const state = window as unknown as DomSettleState;
        return Date.now() - state.__efhLastDomMutationAt >= 300;
      },
      undefined,
      { polling: 50, timeout: 10_000 },
    );
  } catch {
    lastReading = await page.evaluate(() => {
      const state = window as unknown as DomSettleState;
      return {
        quietForMs: Date.now() - state.__efhLastDomMutationAt,
        mutationCount: state.__efhDomMutationCount,
      };
    }).catch(() => lastReading);
    throw new Error(
      'Page DOM did not settle before the accessibility scan: ' +
      `based on the last completed reading, the last counted mutation was ` +
      `${lastReading.quietForMs}ms old and ${lastReading.mutationCount} counted ` +
      'mutations occurred in the 10s window',
    );
  }
  await page.evaluate(() => {
    (window as unknown as DomSettleState).__efhDomSettleObserver?.disconnect();
  });
}

async function scan(page: Page, route: string) {
  const response = await page.goto(route);
  expect(response?.status()).toBeLessThan(400);
  if (route === '/apply/student') {
    await expect(page).toHaveURL(/\/apply\/student\/interview(?:[?#].*)?$/, { timeout: 90000 });
    await page.waitForLoadState('domcontentloaded');
  }
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main').first()).toBeVisible();
  await expect(page.locator('h1').first()).toBeVisible();
  await waitForDomSettled(page);

  return new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
}

test.describe('Accessibility - WCAG 2.2 AA public journeys', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`${route} has no serious or critical axe violations`, async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name === 'iphone-webkit',
        'Axe DOM injection is validated on Chromium profiles; WebKit remains covered by semantic and interaction checks.',
      );
      const results = await scan(page, route);
      const blocking = results.violations.filter(
        (violation) => violation.impact === 'critical' || violation.impact === 'serious',
      );
      expect(blocking).toEqual([]);
    });
  }

  test('desktop header keeps the store menu and account links unobstructed', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'Desktop navigation only');
    await page.goto('/');
    const header = page.locator('header[data-site-header]');
    const menu = header.getByRole('button', { name: 'Store & Businesses menu', exact: true });
    const signIn = header.getByRole('link', { name: 'Sign In', exact: true });
    const apply = header.getByRole('link', { name: 'Apply', exact: true });
    for (const width of [1440, 1679, 1680, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(menu).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      let previousRight = 0;
      for (const target of [menu, signIn, apply]) {
        await expect(target).toBeVisible();
        const box = await target.boundingBox();
        if (!box) throw new Error(`Missing desktop target at ${width}px`);
        expect(box.width).toBeGreaterThanOrEqual(24);
        expect(box.height).toBeGreaterThanOrEqual(24);
        expect(box.x).toBeGreaterThanOrEqual(previousRight);
        previousRight = box.x + box.width;
        expect(previousRight).toBeLessThanOrEqual(width);
        await expect(target.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ));
        })).resolves.toBe(true);
      }
    }
  });

  test('homepage supports keyboard navigation and skip navigation', async ({ page }, testInfo) => {
    await page.goto('/');
    // Wait for hydration to finish before focusing the client-rendered link.
    // Focusing during hydration can target the pre-hydration anchor, which is
    // immediately replaced and reports as inactive on touch emulation.
    await page.waitForLoadState('load');

    // Streaming Suspense temporarily retains the outgoing shell in a hidden
    // boundary. Require the committed shell before exercising its focus target.
    await expect(page.locator('#main-content')).toHaveCount(1);
    const skipLink = page.locator('.skip-to-main');
    await expect(skipLink).toHaveAttribute('data-interactive', 'true');
    const touchOnlyProfile = ['tablet-chrome', 'iphone-webkit', 'android-chrome'].includes(
      testInfo.project.name,
    );

    if (touchOnlyProfile) {
      // Touch-device emulation does not expose a hardware Tab sequence. Verify
      // the keyboard activation contract and explicit target focus instead.
      await skipLink.focus();
      await expect(skipLink).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#main-content')).toBeFocused();
      return;
    }

    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
  });

  test('mobile menu can open and close with keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');

    const menuButton = page.locator('header button[aria-label="Open menu"]').first();
    await expect(menuButton).toBeVisible();
    await menuButton.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeHidden();
  });

  // Each route owns its page/context lifetime. The previous shared-page loop
  // retained browser state across eight image-heavy routes and one WebKit crash
  // prevented all later routes from being checked.
  for (const route of PUBLIC_ROUTES.slice(0, 8)) {
    test(`${route} images expose alt attributes`, async ({ page }) => {
      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `navigation failed on ${route}`).toBeDefined();
      expect(response!.status(), `navigation failed on ${route}`).toBeLessThan(400);
      await expect(page.locator('main').first()).toBeVisible();
      await expect(page.locator('h1').first()).toBeVisible();
      await page.waitForLoadState('load');
      await waitForDomSettled(page, 'images');
      const imagesWithoutAlt = await page.locator('img:not([alt])').count();
      expect(imagesWithoutAlt, `missing alt attributes on ${route}`).toBe(0);
    });
  }

  test('visible buttons and links have accessible names', async ({ page }) => {
    await page.goto('/');

    const unnamedButtons = await page.locator('button').evaluateAll((buttons) =>
      buttons.filter((button) => {
        const style = window.getComputedStyle(button);
        const visible = button.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        if (!visible) return false;
        const text = button.textContent?.trim() ?? '';
        const aria = button.getAttribute('aria-label')?.trim() ?? '';
        const labelled = button.getAttribute('aria-labelledby')?.trim() ?? '';
        return !text && !aria && !labelled;
      }).length,
    );
    expect(unnamedButtons).toBe(0);

    const unnamedLinks = await page.locator('a').evaluateAll((links) =>
      links.filter((anchor) => {
        const style = window.getComputedStyle(anchor);
        const visible = anchor.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        if (!visible) return false;
        const text = anchor.textContent?.trim() ?? '';
        const aria = anchor.getAttribute('aria-label')?.trim() ?? '';
        const imageAlt = anchor.querySelector('img[alt]')?.getAttribute('alt')?.trim() ?? '';
        return !text && !aria && !imageAlt;
      }).length,
    );
    expect(unnamedLinks).toBe(0);
  });

  test('apply form controls have programmatic labels', async ({ page }) => {
    await page.goto('/apply/student');
    // The explicit student entry redirects to the PARIS interview after streaming.
    // Inspect the actual intake once its controls have mounted.
    await expect(page).toHaveURL(/\/apply\/student\/interview/);
    // A new interview opens on the bilingual language gate and starts the
    // session only in the chosen language, so choose English before
    // asserting the composer below.
    await page.getByRole('button', { name: 'Continue in English' }).click();
    // The composer renders only after the interview session starts; on the
    // deployed site that start can exceed 20s while the static redirect
    // already passed. Match the 45s budget canonical-application-flow.spec.ts
    // gives the same composer (job 154471086479).
    await expect(page.getByPlaceholder(/Type your answer|Escriba su respuesta/i)).toBeVisible({ timeout: 45_000 });

    const unlabeledControls = await page
      .locator('main input:not([type="hidden"]), main select, main textarea')
      .evaluateAll((controls) =>
        controls
          .filter((control) => {
            const style = window.getComputedStyle(control);
            return control.getClientRects().length > 0 && style.display !== 'none' && style.visibility !== 'hidden';
          })
          .filter((control) => {
            const element = control as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
            const ariaLabel = element.getAttribute('aria-label')?.trim();
            const ariaLabelledBy = element.getAttribute('aria-labelledby')?.trim();
            return !(ariaLabel || ariaLabelledBy || (element.labels && element.labels.length > 0));
          })
          .map((control) => ({ id: control.id, name: control.getAttribute('name'), tag: control.tagName })),
      );

    expect(unlabeledControls).toEqual([]);
  });

  test('homepage heading hierarchy starts with one H1 and does not skip levels', async ({ page }) => {
    await page.goto('/');

    const levels = await page.locator('h1, h2, h3, h4, h5, h6').evaluateAll((headings) =>
      headings.map((heading) => Number(heading.tagName.substring(1))),
    );

    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] - levels[index - 1]).toBeLessThanOrEqual(1);
    }
  });

  test('color contrast rule is enabled and reports no serious violations on homepage', async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name === 'iphone-webkit',
      'Axe contrast analysis is validated on Chromium; WebKit remains covered by browser-native interaction checks.',
    );
    const results = await scan(page, '/');
    const contrast = results.violations.filter((violation) => violation.id === 'color-contrast');
    expect(contrast).toEqual([]);
  });

  test('focus indicator is visually present', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');

    const focusAppearance = await page.locator(':focus').evaluate((element) => {
      const style = window.getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        boxShadow: style.boxShadow,
      };
    });

    const hasOutline = focusAppearance.outlineStyle !== 'none' && focusAppearance.outlineWidth !== '0px';
    const hasShadow = focusAppearance.boxShadow !== 'none';
    expect(hasOutline || hasShadow).toBeTruthy();
  });

  test('reduced motion preference suppresses long animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');

    const violations = await page.locator('body *').evaluateAll((elements) =>
      elements
        .filter((element) => {
          // Playwright pierces the Next.js dev toolbar's shadow DOM. Its
          // badge is absent from deployed pages and cannot inherit site CSS.
          // Keep every application element, including our own shadow roots.
          const root = element.getRootNode();
          if (root instanceof ShadowRoot && root.host.localName === 'nextjs-portal') return false;
          const style = window.getComputedStyle(element);
          const duration = style.animationDuration
            .split(',')
            .map((value) => Number.parseFloat(value) || 0)
            .some((value) => value > 0.1);
          const transition = style.transitionDuration
            .split(',')
            .map((value) => Number.parseFloat(value) || 0)
            .some((value) => value > 0.1);
          return duration || transition;
        })
        .slice(0, 10)
        .map((element) => element.tagName),
    );

    expect(violations).toEqual([]);
  });
});


import { HVAC_WORKBOOK_SLUG } from '../../lib/lms/hvac-workbook-contract';
import { verifyIsolatedWorkbookPersistence } from './helpers/isolated-workbook-persistence';
import { appOrigin } from './helpers/app-origins';
import { expect, test, type Page } from '@playwright/test';

// A real LMS lesson with a published, encoded video. Only the disposable QA
// learner can log in; no existing student's work is opened or changed.
const BASE = appOrigin('lms');
const COURSE_ID = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
const LESSON_ID = 'f1d32b7f-7cd4-44c4-9858-6b756ef21b89';
const email = process.env.E2E_LEARNER_EMAIL || '';
const password = process.env.E2E_LEARNER_PASSWORD || '';
const expectedLmsSha = process.env.EXPECTED_LMS_SHA || '';

async function signIn(page: Page) {
  expect(email, 'Provisioned QA learner email is mandatory').toBeTruthy();
  expect(password, 'Provisioned QA learner password is mandatory').toBeTruthy();
  const username = page.locator('input[type="email"], input[name="email"]').first();
  const secret = page.locator('input[type="password"]').first();
  await expect(username).toBeEnabled({ timeout: 25_000 });
  await expect(secret).toBeEnabled();
  await username.fill(email);
  await secret.fill(password);
  await page.locator('button[type="submit"]').first().click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 50_000 })
    .not.toMatch(/\/login(?:\/|$)/);
}

test.describe('Authenticated live HVAC lesson media', () => {
  test.describe.configure({ timeout: 150_000 });
  test.beforeEach(async ({ page }) => {
    // Fail rather than silently skipping when a disposable QA login is missing.
    expect(email, 'QA learner missing: do not skip this acceptance').toBeTruthy();
    expect(password, 'QA learner password missing: do not skip this acceptance').toBeTruthy();
    expect(expectedLmsSha, 'A trusted exact deployed LMS SHA is required').toMatch(
      /^[a-f0-9]{40}$/,
    );
    const healthResponse = await page.request.get(`${BASE}/api/health`, {
      failOnStatusCode: false,
    });
    expect(healthResponse.status()).toBe(200);
    const health = await healthResponse.json();
    expect(health.ready, 'Serving LMS must report ready').toBe(true);
    expect(health.commit, 'Test must target the verified serving release').toBe(expectedLmsSha);
  });

  test('opens the standalone workbook after sign-in and navigates its practice screens', async ({ page, browser }, info) => {
    const path = `/workbooks/${HVAC_WORKBOOK_SLUG}`;
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
    const login = new URL(page.url());
    expect(login.origin).toBe(new URL(BASE).origin);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('redirect')).toBe(path);

    await signIn(page);
    await expect(page).toHaveURL(BASE + path);
    await expect(page.getByRole('combobox', { name: 'Choose a workbook section' })).toBeVisible();
    await expect(page.getByText('Read-only preview.', { exact: false })).toHaveCount(0);

    // Use the first chapter's screen controls without editing answers or marking progress.
    const progress = page.getByRole('progressbar', { name: 'Section screens' });
    const navigation = page.getByRole('navigation', { name: 'Workbook screens' });
    await expect(progress).toHaveAttribute('value', '1');
    await navigation.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(progress).toHaveAttribute('value', '2');
    await navigation.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(progress).toHaveAttribute('value', '1');
    if (info.project.name === 'desktop-chrome' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) {
      await verifyIsolatedWorkbookPersistence(page, browser, info);
    }
    await info.attach('standalone-workbook-navigation', {
      contentType: 'application/json',
      body: JSON.stringify({ servingSha: expectedLmsSha, device: info.project.name, path, screens: [1, 2, 1] }),
    });
  });

  test('plays actual frames and uses the full screen without losing workbook controls', async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await signIn(page);
    const response = await page.goto(`${BASE}/lms/courses/${COURSE_ID}/lessons/${LESSON_ID}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    expect(response?.status(), 'Actual enrolled lesson navigation must succeed').toBe(200);
    expect(page.url()).not.toMatch(/\/(login|unauthorized)(?:\?|$)/);

    const equipment = page.getByRole('region', { name: 'Chapter equipment exploration' });
    await expect(equipment).toBeVisible({ timeout: 30_000 });
    await expect(equipment.locator('[data-hvac-scene="split"] canvas')).toBeVisible({ timeout: 30_000 });
    const part = equipment.locator('[data-part-id]').first();
    await expect(part).toBeVisible();
    await part.click();
    await expect(equipment.getByText(/Selected part:/)).toBeVisible();

    const workspace = page.locator('[data-learning-workspace]').first();
    await expect(workspace).toBeVisible({ timeout: 30_000 });
    const video = workspace.locator('video').first();
    await expect(video).toBeVisible({ timeout: 25_000 });
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 35_000 })
      .toBeGreaterThanOrEqual(2);

    const initial = await video.evaluate((v: HTMLVideoElement) => ({
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      duration: v.duration,
      readyState: v.readyState,
      source: Boolean(v.currentSrc),
    }));
    expect(initial.videoWidth, 'Encoded video must decode real frames').toBeGreaterThan(0);
    expect(initial.videoHeight).toBeGreaterThan(0);
    expect(initial.duration).toBeGreaterThan(1);
    expect(initial.source).toBe(true);

    const videoFirst = (await workspace.getAttribute('data-video-first')) === 'true';
    const surface = workspace.locator('[data-lesson-video-surface]');
    if (videoFirst) {
      await expect(workspace).toHaveAttribute('data-view', 'preview');
      await workspace.getByRole('button', { name: 'Open lesson video fullscreen', exact: true }).click();
      await expect.poll(() => surface.evaluate((element) =>
        document.fullscreenElement === element || element.getAttribute('data-expanded-player') === 'true',
      )).toBe(true);
    } else {
      // The acceptance workflow can also target the previously deployed LMS revision.
      await workspace.getByRole('button', { name: 'Full screen lesson', exact: true }).click();
      await expect(workspace).toHaveAttribute('data-expanded', 'true');
    }
    await expect(video).toBeVisible();
    const frame = await (videoFirst ? surface : workspace).boundingBox();
    const viewport = page.viewportSize();
    expect(
      frame && viewport && Math.abs(frame.width - viewport.width) <= 2,
      'Full screen course must span the entire device viewport',
    ).toBeTruthy();
    expect(frame && Math.abs(frame.x) <= 2).toBeTruthy();

    // Playback is genuine only when decoded media time advances without
    // seeking; a visible Play icon or HTTP 200 is insufficient acceptance.
    await workspace.getByRole('button', { name: 'Play lesson video', exact: true }).click();
    const firstTime = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
    await expect
      .poll(
        () =>
          video.evaluate((v: HTMLVideoElement) => {
            if (v.error) throw new Error('Native media error ' + v.error.code);
            return v.currentTime;
          }),
        { timeout: 20_000 },
      )
      .toBeGreaterThan(firstTime + 1);
    const pauseResume = [];
    for (let cycle = 0; cycle < 2; cycle++) {
      const pause = workspace.getByRole('button', { name: 'Pause lesson video', exact: true });
      await pause.scrollIntoViewIfNeeded();
      // Touch devices have no hover: their Pause control must remain reachable
      // even after the desktop auto-hide interval has elapsed.
      if (await page.evaluate(() => matchMedia('(hover: none)').matches)) {
        await page.waitForTimeout(3_500);
        const control = await pause.evaluate((button) => {
          const rect = button.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return {
            width: rect.width,
            height: rect.height,
            reachable: hit === button || button.contains(hit),
          };
        });
        expect(control.width).toBeGreaterThanOrEqual(44);
        expect(control.height).toBeGreaterThanOrEqual(44);
        expect(control.reachable, 'Touch Pause must not disappear or be covered').toBe(true);
      } else {
        await video.hover();
      }
      await pause.click();
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      const pausedAt = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      await page.waitForTimeout(1_000);
      const heldAt = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      expect(
        Math.abs(heldAt - pausedAt),
        'Pause must stop playback, not just change its icon',
      ).toBeLessThan(0.1);
      await workspace.getByRole('button', { name: 'Play lesson video', exact: true }).click();
      const resumedAt = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      expect(resumedAt, 'Resume must retain the playback position').toBeGreaterThanOrEqual(
        pausedAt - 0.1,
      );
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
        .toBeGreaterThan(pausedAt + 0.5);
      pauseResume.push({ pausedAt, heldAt, resumedAt });
    }
    const presentation = await video.evaluate((v: HTMLVideoElement) => ({
      fit: getComputedStyle(v).objectFit,
      inline: v.playsInline,
      width: v.getBoundingClientRect().width,
      viewportWidth: innerWidth,
    }));
    expect(presentation.fit, 'Phone and desktop must show the whole frame').toBe('contain');
    expect(presentation.inline).toBe(true);
    expect(presentation.width).toBeLessThanOrEqual(presentation.viewportWidth + 2);
    const media = await video.evaluate((v: HTMLVideoElement) => ({
      currentTime: v.currentTime,
      duration: v.duration,
      paused: v.paused,
      readyState: v.readyState,
      naturalWidth: v.videoWidth,
      error: v.error?.code ?? 0,
    }));
    expect(media.error).toBe(0);
    expect(media.naturalWidth).toBeGreaterThan(0);
    await info.attach('live-hvac-course-playback', {
      body: JSON.stringify({
        exactTestSha: process.env.GITHUB_SHA || null,
        url: page.url(),
        device: info.project.name,
        initial,
        media,
        pauseResume,
        presentation,
        viewport,
        frame,
        errors,
      }),
      contentType: 'application/json',
    });
    await info.attach('live-hvac-fullscreen', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    const panels = workspace.locator(':scope > div:last-child > section');
    await expect(panels).toHaveCount(2);
    if (videoFirst) {
      await workspace.getByRole('button', { name: 'Exit lesson video fullscreen', exact: true }).click();
      await expect.poll(() => surface.evaluate((element) =>
        document.fullscreenElement === element || element.getAttribute('data-expanded-player') === 'true',
      )).toBe(false);
      await workspace.getByRole('button', { name: 'Workbook & lesson activities', exact: true }).click();
      await expect(workspace).toHaveAttribute('data-view', 'instructions');
      await expect(panels.nth(0)).toBeVisible();
      await expect(panels.nth(1)).toBeHidden();
    } else {
      await workspace.getByRole('button', { name: 'Exit full screen', exact: true }).click();
      await expect(workspace).toHaveAttribute('data-expanded', 'false');
      await workspace.getByRole('button', { name: 'Split view', exact: true }).click();
      await expect(panels.nth(0)).toBeVisible();
      await expect(panels.nth(1)).toBeVisible();
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, 'Lesson must not overflow the device width').toBeLessThanOrEqual(2);
    expect(errors, 'No unhandled browser exceptions during playback').toEqual([]);
  });
});

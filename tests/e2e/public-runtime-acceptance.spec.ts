import { pauseVisibleSlideshows } from './helpers/pause-visible-slideshows';
import { registerPublicNavigationAudit } from './helpers/public-navigation-audit';
import { expect, test } from '@playwright/test';
import { observeDocumentStability } from './helpers/document-stability';
import {
  isConfirmedCrossOriginPrefetchAbort,
  trackFailedRequests,
  trackRedirectedRequests,
  type CapturedBrowserError,
} from './helpers/browser-runtime-errors';

const website = 'https://www.elevateforhumanity.org/';

test('legacy portal URLs redirect before streaming a dashboard document', async ({ request }, testInfo) => {
  const origin = 'https://app.elevateforhumanity.org';
  const evidence = [];
  for (const [source, destination] of [
    ['/program-holder/portal/students', '/program-holder/students'],
    ['/program-holder/portal/reports', '/program-holder/reports'],
    ['/program-holder/portal/page', '/program-holder/dashboard'],
    ['/apprentice/attendance', '/apprentice/hours'],
  ]) {
    const response = await request.get(origin + source + '?view=acceptance', { maxRedirects: 0 });
    expect(response.status(), source + ' must redirect before rendering').toBe(307);
    const location = new URL(response.headers().location, origin);
    expect(location.origin).toBe(origin);
    expect(location.pathname).toBe(destination);
    expect(location.searchParams.get('view')).toBe('acceptance');
    evidence.push({ source, destination: location.pathname, status: response.status(), queryPreserved: true });
  }
  await testInfo.attach('legacy-portal-http-redirects', { body: JSON.stringify(evidence), contentType: 'application/json' });
});

test('public startup stays visible without reloads, client exceptions or competing narration', async ({ page, browserName }, testInfo) => {
  test.setTimeout(60_000);
  const pageErrors: CapturedBrowserError[] = [];
  const redirects = trackRedirectedRequests(page);
  const failedRequests = trackFailedRequests(page);
  page.on('pageerror', error => pageErrors.push({ message: error.message, stack: error.stack, time: Date.now() }));
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations += 1; });
  const documentState = observeDocumentStability(page);
  await page.addInitScript(() => {
    // Observe real playback, including detached Audio objects. Do not replace
    // native play results or conceal autoplay/network failures.
    const seen = new Set<HTMLMediaElement>();
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      seen.add(this);
      return nativePlay.call(this);
    };
    Object.defineProperty(window, '__elevateAudibleCount', {
      value: () => [...seen].filter(media => !media.paused && !media.ended && !media.muted && media.volume > 0).length,
    });
  });
  const started = Date.now();
  const response = await page.goto(website, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);
  const hero = page.locator('main h1').first();
  await expect(hero).toBeVisible({ timeout: 15_000 });
  const headingVisibleMs = Date.now() - started;
  const baselineDocument = await documentState();
  const samples: Array<{ visible: boolean; audible: number; overflow: boolean }> = [];
  // A stability window is intentional: a single screenshot misses hydration
  // flashes, controller reload loops, and delayed competing audio requests.
  for (let sample = 0; sample < 12; sample += 1) {
    samples.push(await page.evaluate(() => {
      const heading = document.querySelector('main h1');
      const rect = heading?.getBoundingClientRect();
      const style = heading ? getComputedStyle(heading) : null;
      const monitor = window as typeof window & { __elevateAudibleCount: () => number };
      return {
        visible: Boolean(rect?.width && rect.height && style?.visibility !== 'hidden' && style?.display !== 'none' && style?.opacity !== '0'),
        audible: monitor.__elevateAudibleCount(),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    }));
    await page.waitForTimeout(500);
  }
  // Zero playing voices is not proof of working narration. The narrator
  // is enabled by default, so on an untouched page the toggle sits in its
  // 'Stop page narration' state; the 'Play narration for this section'
  // state exists only after the visitor turns narration off (or after a
  // narration attempt has raised the gesture notice). Start the guide the
  // way a visitor does — toggle off, then on; the clicks are the visitor
  // gesture that lets audible playback begin — then scroll while its
  // audio is active. (The blocked-storage test below drives the same
  // control through the same two states.)
  const stopNarration = page.getByRole('button', { name: 'Stop page narration', exact: true });
  await expect(stopNarration).toBeVisible({ timeout: 15_000 });
  await stopNarration.click();
  const playNarration = page.getByRole('button', { name: 'Play narration for this section', exact: true });
  await expect(playNarration).toBeVisible({ timeout: 15_000 });
  await playNarration.click();
  const audibleCount = () => page.evaluate(() => (window as typeof window & { __elevateAudibleCount: () => number }).__elevateAudibleCount());
  await expect.poll(audibleCount, { timeout: 15_000, message: 'Real page narration must become audible after the visitor starts it' }).toBe(1);
  await page.locator('main [data-scroll-narration]').nth(1).scrollIntoViewIfNeeded();
  const scrollingAudioCounts: number[] = [];
  for (let sample = 0; sample < 8; sample += 1) {
    scrollingAudioCounts.push(await audibleCount());
    await page.waitForTimeout(500);
  }
  const finalDocument = await documentState();
  // WebKit reports Next.js prefetches that the portal router redirects
  // across subdomains as "due to access control checks" page errors (the
  // homepage showcase links at a path that 307s to the LMS login). Excuse
  // only an error paired with the observed cross-origin redirect of a
  // prefetch/RSC request for the exact URL; anything else stays a failure.
  const unexcusedErrors = pageErrors.filter(
    error => !isConfirmedCrossOriginPrefetchAbort(error, redirects, browserName, failedRequests),
  );
  await testInfo.attach('public-startup-evidence', { body: JSON.stringify({ headingVisibleMs, navigations, baselineDocument, finalDocument, samples, scrollingAudioCounts, errors: pageErrors, redirects, failedRequests, unexcusedErrors }), contentType: 'application/json' });
  expect(unexcusedErrors.map(error => error.message)).toEqual([]);
  // framenavigated also fires for history.replaceState (including Next's
  // initial history reconciliation). A reload must preserve neither the
  // document-request history nor the document's performance time origin.
  expect(finalDocument, 'No spontaneous document navigation or reload during startup').toEqual(baselineDocument);
  expect(samples.every(sample => sample.visible && !sample.overflow && sample.audible <= 1)).toBe(true);
  expect(scrollingAudioCounts.every(count => count <= 1)).toBe(true);
});

test('public narration survives blocked browser storage and remains controllable', async ({ page, browserName }) => {
  const pageErrors: CapturedBrowserError[] = [];
  const redirects = trackRedirectedRequests(page);
  const failedRequests = trackFailedRequests(page);
  page.on('pageerror', error => pageErrors.push({ message: error.message, stack: error.stack, time: Date.now() }));
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem'] as const) {
      Object.defineProperty(Storage.prototype, name, { configurable: true, value: () => { throw new DOMException('Storage blocked', 'SecurityError'); } });
    }
  });
  await page.goto(website, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main h1').first()).toBeVisible();
  const stop = page.getByRole('button', { name: 'Stop page narration', exact: true });
  await expect(stop).toBeVisible();
  await stop.click();
  const replay = page.getByRole('button', { name: 'Play narration for this section', exact: true });
  await expect(replay).toHaveAttribute('aria-pressed', 'false');
  await replay.click();
  await expect(stop).toBeVisible();
  expect(
    pageErrors
      .filter(error => !isConfirmedCrossOriginPrefetchAbort(error, redirects, browserName, failedRequests))
      .map(error => error.message),
  ).toEqual([]);
});

test('password recovery confirmation preserves its origin and reports an invalid link safely', async ({ page }, testInfo) => {
  const origin = 'https://app.elevateforhumanity.org';
  const callback = origin + '/api/auth/recovery-callback';
  const next = '/reset-password?portal=employer&mode=recovery';
  const landing = await page.goto(
    callback + '?token_hash=deployment-acceptance-invalid-token&next=' + encodeURIComponent(next),
    { waitUntil: 'domcontentloaded' },
  );
  expect(landing?.status()).toBe(200);
  expect(landing?.headers()['referrer-policy']).toBe('same-origin');
  expect(landing?.headers()['content-security-policy']).toContain("form-action 'self'");
  const confirmationPromise = page.waitForResponse(
    response => response.url() === callback && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Continue to Password Setup', exact: true }).click();
  const confirmation = await confirmationPromise;
  const headers = await confirmation.request().allHeaders();
  expect(headers.origin).toBe(origin);
  expect(confirmation.status()).toBe(303);
  await expect(page).toHaveURL(/\/reset-password\?/);
  const destination = new URL(page.url());
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get('portal')).toBe('employer');
  expect(destination.searchParams.get('error')).toBe('recovery_failed');
  await expect(page.getByText('This password link is missing, expired, or already used. Request a fresh secure link below.', { exact: true })).toBeVisible();
  await testInfo.attach('recovery-origin-evidence', {
    body: JSON.stringify({ origin: headers.origin, status: confirmation.status(), error: destination.searchParams.get('error') }),
    contentType: 'application/json',
  });
});

// The public navigation audit certifies the marketing site
// (www.elevateforhumanity.org): every nav destination, its images and its
// client errors. The shared release-acceptance workflow runs this spec
// for every deployed component, so without a gate a marketing-site
// failure failed the Admin, Store and LMS gates too, and the ~240-test
// battery ran once per service. The workflow passes ACCEPTANCE_COMPONENT
// from its component input; the audit registers only for the marketing
// component. Direct and local runs (no component set) keep the audit on,
// so the marketing gate and manual certification are unchanged.
const acceptanceComponent = process.env.ACCEPTANCE_COMPONENT;
if (!acceptanceComponent || acceptanceComponent === 'marketing') {
  registerPublicNavigationAudit();
}


test('slideshow audit pauses presented controls while preserving hidden responsive markup', async ({ page }) => {
  await page.setContent(`<main>
    <div style="display:none"><button disabled aria-label="Pause slideshow">Hidden desktop gallery</button></div>
    <button aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow')">Visible gallery one</button>
    <button aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow')">Visible gallery two</button>
  </main>`);
  await pauseVisibleSlideshows(page);
  await expect(page.getByRole('button', { name: 'Play slideshow', exact: true })).toHaveCount(2);
  await expect(page.locator('button[disabled][aria-label="Pause slideshow"]')).toHaveCount(1);
});


test('slideshow audit confirms each pause when another gallery becomes visible during the click', async ({ page }) => {
  await page.setContent(`<main>
    <button aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow'); document.querySelector('#later').hidden = false">Gallery one</button>
    <button aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow')">Gallery two</button>
    <button id="later" hidden aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow')">Later gallery</button>
  </main>`);
  await pauseVisibleSlideshows(page);
  await expect(page.getByRole('button', { name: 'Play slideshow', exact: true })).toHaveCount(3);
});

test('slideshow audit keeps the clicked gallery when an earlier hidden control becomes visible', async ({ page }) => {
  await page.setContent(`<main>
    <button id="early" hidden aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow')">Earlier gallery</button>
    <button aria-label="Pause slideshow" onclick="this.setAttribute('aria-label', 'Play slideshow'); document.querySelector('#early').hidden = false">Visible gallery</button>
  </main>`);
  await pauseVisibleSlideshows(page);
  await expect(page.getByRole('button', { name: 'Play slideshow', exact: true })).toHaveCount(2);
});

test('slideshow audit rejects an enabled toggle that pauses a different gallery', async ({ page }) => {
  await page.setContent(`<main>
    <button aria-label="Pause slideshow" onclick="document.querySelector('#other').setAttribute('aria-label', 'Play slideshow')">Broken gallery</button>
    <button id="other" aria-label="Pause slideshow">Other gallery</button>
  </main>`);
  await expect(pauseVisibleSlideshows(page, 1_000)).rejects.toThrow(/Clicked slideshow control/);
});

test('slideshow audit rejects a presented disabled control', async ({ page }) => {
  await page.setContent('<main><button disabled aria-label="Pause slideshow">Visible broken gallery</button></main>');
  await expect(pauseVisibleSlideshows(page, 300)).rejects.toThrow(/Timeout/);
});

test('slideshow audit has one deadline even when every click introduces a new gallery', async ({ page }) => {
  await page.setContent(`<main><button aria-label="Pause slideshow">Gallery</button></main>
    <script>
      document.querySelector('main').onclick = event => {
        const next = event.target.cloneNode(true);
        event.target.setAttribute('aria-label', 'Play slideshow');
        event.target.after(next);
      };
    </script>`);
  await expect(pauseVisibleSlideshows(page, 500)).rejects.toThrow(/deadline|Timeout|Clicked slideshow control/);
  expect(await page.getByRole('button', { name: 'Play slideshow' }).count()).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Pause slideshow' })).toHaveCount(1);
});

test('slideshow audit waits for motion preferences and never starts a paused gallery', async ({ page }) => {
  await page.setContent(`<main>
    <button disabled aria-label="Loading slideshow" onclick="this.dataset.clicked='yes'; this.setAttribute('aria-label','Play slideshow')">Autoplay</button>
    <button disabled aria-label="Loading slideshow" onclick="this.dataset.clicked='yes'; this.setAttribute('aria-label','Pause slideshow')">Reduced motion</button>
    </main><script>
    setTimeout(() => {
      const buttons = document.querySelectorAll('button');
      buttons[0].setAttribute('aria-label', 'Pause slideshow');
      buttons[1].setAttribute('aria-label', 'Play slideshow');
      buttons.forEach(button => { button.disabled = false; });
    }, 200);
    </script>`);
  await pauseVisibleSlideshows(page);
  const controls = page.getByRole('button', { name: 'Play slideshow', exact: true });
  await expect(controls).toHaveCount(2);
  await expect(controls.first()).toHaveAttribute('data-clicked', 'yes');
  await expect(controls.last()).not.toHaveAttribute('data-clicked', 'yes');
});

import { appOrigin } from './helpers/app-origins';
import { waitForHydratedForm } from './helpers/form-hydration';
import { provisionedIdentity } from './helpers/qa-identity';
import { test, expect } from '@playwright/test';

const BASE = appOrigin('lms');

// The LMS root error boundary (apps/lms/app/error.tsx): a content-level
// transient the transport layer cannot show — the navigation commits,
// but a server-side throw renders the boundary instead of the page.
async function isLmsErrorBoundary(page: import('@playwright/test').Page): Promise<boolean> {
  try {
    const heading = page
      .locator('section[role="alert"] h1')
      .filter({ hasText: 'We could not load this portal screen.' });
    return (await heading.count()) > 0;
  } catch {
    return false;
  }
}

// Poll the cheap /api/version route until the LMS dev server answers
// again after a memory-threshold restart (bounded, mirroring the portal
// specs); polling the root would add compile/render load to the server
// being waited on.
async function waitForLmsReady(page: import('@playwright/test').Page): Promise<boolean> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const response = await page.request.get(`${BASE}/api/version`, { timeout: 5_000 });
      const ready = response.status() < 500;
      await response.dispose();
      if (ready) return true;
    } catch {
      // Server is down or still restarting; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}
const learnerIdentity = provisionedIdentity(process.env.E2E_LEARNER_EMAIL, process.env.E2E_LEARNER_PASSWORD);
const EMAIL = learnerIdentity?.email || '';
const PASSWORD = learnerIdentity?.password || '';

test('student can access Career Services, save, reopen, preview and download resume', async ({ page }) => {
  // Include cold login, editor hydration, persistence, reload and PDF download.
  test.setTimeout(180_000);
  expect(EMAIL, 'Disposable learner account must be provisioned').toBeTruthy();
  expect(PASSWORD, 'Disposable learner password must be provisioned').toBeTruthy();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  const email = page.locator('input[type="email"], input[name="email"]').first();
  const password = page.locator('input[type="password"]').first();
  const submit = page.locator('button[type="submit"]').first();
  await waitForHydratedForm(submit, 30_000);
  await expect(email).toBeEnabled();
  await expect(password).toBeEnabled();
  await email.fill(EMAIL);
  await password.fill(PASSWORD);
  await expect(submit).toBeEnabled();
  await submit.click();
  // Poll the committed location instead of waitForURL: waitForURL also
  // waits for the load event, which lagged past 30s under load on Dec 12
  // (run 48935580049) even though the browser had already navigated to
  // /lms/dashboard — the same trap login() in
  // portal-responsive-design.spec.ts documents for PWA-worker navigation.
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Learner login did not leave the login route',
      timeout: 30_000,
    })
    .not.toContain('/login');
  await page.goto(BASE + '/lms/career', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Career Services' })).toBeVisible();
  const resumeLink = page.getByRole('link', { name: 'Open Resume Builder' });
  await expect(resumeLink).toBeVisible();
  await resumeLink.click();
  // The real link starts a cold server-rendered route. Verify that navigation
  // commits before checking its content; the global five-second assertion
  // budget expired with this request still pending in run 50820193422.
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Resume Builder navigation did not reach its canonical route',
      timeout: 30_000,
    })
    .toBe('/lms/resume-builder');
  await expect(page.getByRole('heading', { name: 'Build your professional resume' })).toBeVisible({ timeout: 30_000 });
  const editor = page.getByRole('group', { name: 'Resume editor', exact: true });
  await expect(editor).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
  const name = page.getByPlaceholder('Full Name');
  await expect(name).toBeEnabled();
  await name.fill('QA Career Resume');
  await page.getByPlaceholder('Email').fill('qa-career@example.invalid');
  await page.getByPlaceholder('Write a brief summary of your professional background and career goals...').fill('Verified student resume persistence test.');
  await page.getByRole('button', { name: 'Add training', exact: true }).click();
  // Scope to the newly added (last) entry: on a retry the builder already
  // shows the training saved by the previous attempt, so an unscoped
  // getByLabel resolves to 2 elements and Playwright strict mode fails.
  // Run 45623494305 failed the retry on exactly this.
  await page.getByRole('group', { name: /^Training \d+$/ }).last().getByLabel('Program or qualification').fill('QA Workforce Training');
  await page.getByRole('group', { name: /^Training \d+$/ }).last().getByLabel('School or training provider').fill('QA Training Provider');
  await page.getByLabel('Skill to add').fill('Customer service');
  await page.getByRole('button', { name: 'Add skill', exact: true }).click();
  await page.getByRole('button', { name: 'Add credential', exact: true }).click();
  await page.getByRole('group', { name: /^Credential \d+$/ }).last().getByLabel('Credential name', { exact: true }).fill('QA Earned Credential');
  await page.getByRole('group', { name: /^Credential \d+$/ }).last().getByLabel('Issued by', { exact: true }).fill('QA Credential Provider');
  await expect(name).toHaveValue('QA Career Resume');
  await expect(page.getByPlaceholder('Email')).toHaveValue('qa-career@example.invalid');
  await expect(page.getByPlaceholder('Write a brief summary of your professional background and career goals...')).toHaveValue('Verified student resume persistence test.');
  await page.getByRole('button', { name: 'Save Resume' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Resume saved.' })).toBeVisible();
  await page.reload({waitUntil:'domcontentloaded'});
  // Confirm the real editor has hydrated and loaded, then verify the saved
  // personal fields as well as training/credentials through a full page reload.
  await expect(page.getByRole('heading', { name: 'Build your professional resume' })).toBeVisible({ timeout: 30000 });
  await expect(editor).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
  await expect(page.getByPlaceholder('Full Name')).toHaveValue('QA Career Resume', { timeout: 30000 });
  await expect(page.getByPlaceholder('Email')).toHaveValue('qa-career@example.invalid');
  await expect(page.getByPlaceholder('Write a brief summary of your professional background and career goals...')).toHaveValue('Verified student resume persistence test.');
  await expect(page.getByLabel('Program or qualification').first()).toHaveValue('QA Workforce Training', { timeout: 30000 });
  await expect(page.getByLabel('Credential name', { exact: true }).first()).toHaveValue('QA Earned Credential', { timeout: 30000 });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('region', { name: 'Resume preview' })).toContainText('QA Workforce Training');
  await expect(page.getByRole('region', { name: 'Resume preview' })).toContainText('QA Earned Credential');
  await expect(page.getByRole('region', { name: 'Resume preview' })).toContainText('Customer service');
  await expect(page.getByRole('region', {name:'Resume preview'})).toContainText('Verified student resume persistence test.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/-resume\.pdf$/);
  expect((await file.path())).toBeTruthy();
});


test('learner can launch Job Ready and reopen saved SCORM state', async ({ page }) => {
  // 180s, not 120s: the launch recovery below is bounded to two cycles,
  // and the second cycle's worst case (45s ready-gate + list navigation
  // and route warm + the identical 5s assertion) does not fit in 120s
  // alongside the login, dashboard and SCORM flows. No assertion or
  // assertion timeout changes; only the overall test budget grows.
  test.setTimeout(180_000);
  expect(EMAIL, 'Disposable learner account must be provisioned').toBeTruthy();
  expect(PASSWORD, 'Disposable learner password must be provisioned').toBeTruthy();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="email"], input[name="email"]').first().fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  // Same waitForURL load-event trap as the resume test above: poll the
  // committed location instead of waiting on the load event.
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Learner login did not leave the login route',
      timeout: 30_000,
    })
    .not.toContain('/login');
  await page.goto(BASE + '/lms/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Your Career Plan', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open Job Ready', exact: true }).click();
  try {
    await expect(page.getByRole('heading', { name: 'Job Ready Indy', exact: true })).toBeVisible({ timeout: 15_000 });
  } catch {
    // The click's navigation crossed an LMS restart: shard 4/4 of run
    // 51430129495 logged an ECONNRESET cluster immediately before this
    // step and the heading never rendered, while the module launch
    // below — which has a bounded recovery — survived the same window.
    // Recover the same way: wait for the server, navigate directly to
    // the canonical route, and re-assert the heading.
    await waitForLmsReady(page);
    await page.goto(BASE + '/lms/career/job-ready', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Job Ready Indy', exact: true })).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByRole('link', { name: 'Start module', exact: true })).toHaveCount(7);
  await expect(page.getByText('Facilitation Resources', { exact: true })).toHaveCount(0);
  const providerFailures: number[] = [];
  page.on('response', response => {
    if (response.request().resourceType() === 'document' && new URL(response.url()).hostname.endsWith('contentcontroller.com') && response.status() >= 400) providerFailures.push(response.status());
  });
  const moduleHeading = page.getByRole('heading', {
    name: 'Introduction to Job Ready Indy',
    exact: true,
  });
  await page.getByRole('link', { name: 'Start module', exact: true }).first().click();
  try {
    await expect(moduleHeading).toBeVisible();
  } catch (error) {
    // Run 50302612861 shard 4/4: the launch click crossed the LMS dev
    // server's memory-threshold restart window — the same restart and
    // Supabase-abort churn that failed the program-holder and Admin
    // surfaces in this run — so either the navigation never left the
    // module list or the module page landed on the LMS error boundary,
    // and the heading never rendered.
    //
    // Run 50347021920 shard 4/4 proved a third state the two checks
    // below both miss: the navigation committed to the module route,
    // but the module page was still loading when the 5s assertion
    // expired — the module page is a server component whose H1 renders
    // only after requireRole and its Supabase reads return, so under
    // load (cold route compile plus timed-fetch aborts) the browser
    // sits on the module URL with neither the list heading nor the
    // error boundary present, and the old recovery rethrew without
    // trying.
    //
    // Run 50372075496 shard 4/4 proved a fourth state, and the failure
    // line is the proof of the mechanism: the error was reported at the
    // FIRST assertion above, not at the recovery's re-assertion — so
    // the recovery never re-asserted at all; it exited through its
    // unrecognized-state rethrow. The restart warning sits immediately
    // at this test in the log: the restart killed the launch click's
    // navigation outright and the browser landed on its own error page
    // (chrome-error://chromewebdata/) — the exact dead-page state
    // round 4 proved for the /apply click in public-site.spec.ts (run
    // 50359877152). On a dead page none of the three states above
    // match: no list heading, no LMS boundary, and the pathname of a
    // chrome-error URL is '/', not the module route.
    //
    // The recovery is therefore bounded to two cycles over four
    // recognized states. Each cycle classifies from scratch, waits for
    // the server to demonstrably answer again, then reloads off the
    // boundary or re-performs the launch — back to the module list,
    // warm the module route with a plain document fetch of the Start
    // module href through this test's own request context (a state
    // check, not an assertion: it forces the route's cold compile and
    // server render to happen before the click, not inside the strict
    // 5s assertion), click Start module again — and re-runs the
    // identical assertion. A second restart landing inside the first
    // cycle's re-launch puts the browser right back in one of the four
    // states, which the second cycle then handles the same way. An
    // unrecognized state, a server that never answers, or a failed
    // assertion on the final cycle stands as the failure.
    let recovered = false;
    let assertionError: unknown = error;
    for (let cycle = 0; cycle < 2 && !recovered; cycle += 1) {
      const onListPage = await page
        .getByRole('heading', { name: 'Job Ready Indy', exact: true })
        .isVisible()
        .catch(() => false);
      const onBoundary = await isLmsErrorBoundary(page);
      const onDeadPage = page.url().startsWith('chrome-error://');
      const onModulePage =
        !onDeadPage && new URL(page.url()).pathname.startsWith('/lms/career/job-ready/');
      if (!onListPage && !onBoundary && !onDeadPage && !onModulePage) throw error;
      if (!(await waitForLmsReady(page))) throw error;
      if (onBoundary) {
        await page.reload({ waitUntil: 'domcontentloaded' });
      } else {
        await page.goto(BASE + '/lms/career/job-ready', { waitUntil: 'domcontentloaded' });
        const startModule = page
          .getByRole('link', { name: 'Start module', exact: true })
          .first();
        const moduleHref = await startModule.getAttribute('href').catch(() => null);
        if (moduleHref) {
          await page.request
            .get(new URL(moduleHref, BASE).toString(), { timeout: 30_000 })
            .then(async (response) => {
              await response.dispose();
            })
            .catch(() => undefined);
        }
        await startModule.click();
      }
      try {
        await expect(moduleHeading).toBeVisible();
        recovered = true;
      } catch (cycleError) {
        assertionError = cycleError;
      }
    }
    if (!recovered) throw assertionError;
  }
  await expect(page.locator('iframe[title="Introduction to Job Ready Indy"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).API_1484_11?.GetValue('cmi.learner_id') || ''), { timeout: 45000 }).not.toBe('');
  // The hosted course must actually open, not only the local dispatch shell.
  await expect.poll(() => page.frames().filter(frame => {
    try { return new URL(frame.url()).hostname.endsWith('contentcontroller.com'); } catch { return false; }
  }).length, { timeout: 45000 }).toBeGreaterThan(0);
  expect(providerFailures, 'Provider document requests must succeed').toEqual([]);
  const marker = 'Disposable QA state persistence check';
  const savedResponse = page.waitForResponse(response => response.url().includes('/api/learner/job-ready/introduction') && (response.request().postData() || '').includes(marker));
  expect(await page.evaluate(value => {
    const api = (window as any).API_1484_11;
    if (api.SetValue('cmi.comments_from_learner.0.comment', value) !== 'true') return 'false';
    return api.Commit('');
  }, marker)).toBe('true');
  const saved = await savedResponse;
  expect(saved.status(), await saved.text()).toBe(200);
  await expect(page.getByText('Progress saved. You can return to this module later.', { exact: true })).toBeVisible({ timeout: 30000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => (window as any).API_1484_11?.GetValue('cmi.comments_from_learner.0.comment') || ''), { timeout: 45000 }).toBe(marker);
});

test('learner dashboard destinations stay in the authenticated workspace', async ({ page }) => {
  test.setTimeout(240_000);
  expect(EMAIL, 'Disposable learner account must be provisioned').toBeTruthy();
  expect(PASSWORD, 'Disposable learner password must be provisioned').toBeTruthy();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  const submit = page.locator('button[type="submit"]').first();
  await waitForHydratedForm(submit, 30_000);
  await page.locator('input[type="email"]').first().fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await submit.click();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).not.toContain('/login');
  const paths = ['/lms/dashboard', '/lms/courses', '/lms/assignments', '/lms/calendar',
    '/lms/support', '/learner/instructor', '/lms/career/job-ready', '/lms/progress',
    '/lms/certificates', '/lms/certification/upload', '/lms/onboarding', '/lms/documents',
    '/lms/agreements', '/lms/handbook', '/lms/profile', '/lms/messages',
    '/communications/email', '/lms/community', '/lms/career', '/lms/resume-builder', '/lms/jobs'];
  for (const path of paths) {
    await test.step(path, async () => {
      const response = await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `${path}: HTTP response`).toBeLessThan(400);
      // Record only route classifications, never query strings or learner identifiers.
      const serverPath = new URL(response!.url()).pathname;
      const destination = serverPath === path ? 'requested route' :
        serverPath === '/login' ? 'login' : serverPath === '/' ? 'home' : 'other';
      const redirected = Boolean(response!.request().redirectedFrom());
      await expect.poll(() => new URL(page.url()).pathname, {
        message: `${path}: HTTP ${response!.status()}, final response ${destination}, HTTP redirect ${redirected}`,
      }).toBe(path);
      await expect(page.locator('main').first()).toBeVisible();
      await expect(page.getByRole('heading', { name: 'We could not load this portal screen.' })).toHaveCount(0);
    });
  }
  await page.goto(BASE + '/lms/career?location=Indianapolis%2C+IN&query=HVAC&experience=entry-level&minPay=20&maxPay=40&payPeriod=hour');
  const filters = page.getByRole('form', { name: 'Filter job opportunities' });
  await expect(filters.getByLabel('Work location')).toHaveValue('Indianapolis, IN');
  await expect(filters.getByLabel('Job or keywords')).toHaveValue('HVAC');
  await expect(filters.getByLabel('Experience')).toHaveValue('entry-level');
  await expect(filters.getByLabel('Minimum pay ($)')).toHaveValue('20');
  await expect(filters.getByLabel('Maximum pay ($)')).toHaveValue('40');
});

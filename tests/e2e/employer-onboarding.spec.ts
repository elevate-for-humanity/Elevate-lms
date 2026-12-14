import { appOrigin as e2eAppOrigin } from './helpers/app-origins';
import { provisionedIdentity } from './helpers/qa-identity';
import { test, expect, type Locator, type Request as BrowserRequest } from '@playwright/test';
import { isConfirmedWebKitCancellation, isTrackedClientRead, isSettlingClientRead, type CapturedBrowserError, type CancelledBrowserRequest, type CompletedBrowserRequest } from './helpers/browser-runtime-errors';
const base = e2eAppOrigin('lms');
const employerIdentity = provisionedIdentity(process.env.E2E_EMPLOYER_EMAIL, process.env.E2E_EMPLOYER_PASSWORD);
const email = employerIdentity?.email || '';
const password = employerIdentity?.password || '';
test('Employer setup saves company and hiring needs, opens private files and acknowledges orientation', async ({
  page,
  browserName,
}) => {
  // This journey spans setup, two saves and reloads, a PDF and orientation.
  // Give the full flow its own budget while retaining each action deadline.
  test.setTimeout(180_000);
  test.skip(!email || !password, 'Provision the isolated QA employer identity first');
  const runtimeErrors: CapturedBrowserError[] = [];
  const cancelledRequests: CancelledBrowserRequest[] = [];
  const completedRequests: CompletedBrowserRequest[] = [];
  const pendingClientReads = new Set<BrowserRequest>();
  let lastClientReadActivity = Date.now();
  const authOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://unused.invalid').origin;
  const appOrigin = new URL(base).origin;
  const finishClientRead = (request: BrowserRequest) => {
    if (pendingClientReads.delete(request)) lastClientReadActivity = Date.now();
  };
  page.on('request', request => {
    // Only one-shot reads are waited on. /api/notifications/preferences is a
    // recurring poller (timer + window focus) that never settles; waiting on it
    // would deadlock. It is still recorded as a completed read below.
    if (isSettlingClientRead(request.url(), request.method(), authOrigin, appOrigin)) {
      pendingClientReads.add(request);
      lastClientReadActivity = Date.now();
    }
  });
  page.on('requestfinished', finishClientRead);
  page.on('pageerror', (error) => runtimeErrors.push({ message: error.message, stack: error.stack, time: Date.now() }));
  page.on('response', (response) => {
    // Playwright's production trace proved successful notification-preferences GETs
    // despite WebKit page-error reports. Capture only these exact trusted reads.
    if (isTrackedClientRead(response.url(), response.request().method(), authOrigin, appOrigin)) {
      completedRequests.push({ url: response.url(), status: response.status(), time: Date.now() });
    }
  });
  page.on('requestfailed', (request) => {
    cancelledRequests.push({ url: request.url(), errorText: request.failure()?.errorText || '', time: Date.now() });
    finishClientRead(request);
  });
  // Let mounted notification/auth requests settle before deliberately leaving
  // a document. This exercises the UI without generating unload-only errors.
  // The wait exists ONLY for document-leaving actions (link navigations,
  // the login submit, and the explicit pre-reload waits below): the hazard
  // is an in-flight read abandoned by an unload. Same-document actions —
  // fills and the save buttons' server actions — cannot abandon a read, so
  // they do not pay for a settle wait. Until this pass, every fill and save
  // also waited (21 waits in the flow); run 47610241242 (Dec 6) shows the
  // cost: both attempts burned the whole 60s test budget and died inside
  // this wait at the final save (spec line 122 at that revision), with the
  // flow otherwise complete. The poll also gets an explicit short cadence:
  // expect.poll's default backoff reaches 1s intervals, so the 300ms
  // silence window was routinely detected up to ~1s late per wait.
  const waitForClientReads = async () => {
    await expect.poll(() => pendingClientReads.size === 0 && Date.now() - lastClientReadActivity >= 300, {
      timeout: 10000,
      intervals: [100, 200, 300],
      message: 'Account and notification requests should settle before leaving the document',
    }).toBe(true);
  };
  const clickReady = async (locator: Locator) => {
    await waitForClientReads();
    await locator.click();
  };
  const replaceReadyValue = async (locator: Locator, value: string) => {
    await expect(locator).toBeEditable();
    // Playwright's fill atomically replaces the existing value. A separate
    // empty-value assertion can race WebKit hydration before the final edit.
    await locator.fill(value);
    await expect(locator).toHaveValue(value);
  };
  await page.goto(`${base}/login`);
  const emailInput = page.locator('input[type=email]').first();
  await expect(emailInput).toBeEnabled({ timeout: 20000 });
  await emailInput.fill(email);
  await page.locator('input[type=password]').first().fill(password);
  await clickReady(page.locator('button[type=submit]').first());
  // Poll the committed location instead of waitForURL: waitForURL also
  // waits for the load event, which lags under load even after the
  // browser has left /login (the trap documented in
  // portal-responsive-design.spec.ts login() and proven in
  // student-career-resume.spec.ts, run 48935580049).
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Employer login did not leave the login route',
      timeout: 30000,
    })
    .not.toContain('/login');
  await expect(page).toHaveURL(/\/employer\/dashboard/);
  await expect(page.getByRole('link', { name: 'Continue employer setup' })).toBeVisible();
  await clickReady(page.getByRole('link', { name: 'Continue employer setup' }));
  await expect(page.getByRole('heading', { name: 'Complete employer setup' })).toBeVisible();
  await clickReady(page.getByRole('link', { name: /Company profile Confirm/ }));
  await replaceReadyValue(page.getByLabel('Company name', { exact: true }), '[QA E2E] Employer workflow');
  await replaceReadyValue(page.getByLabel('City', { exact: true }), 'QA worksite');
  await replaceReadyValue(page.getByLabel('State', { exact: true }), 'TN');
  await page.getByRole('button', { name: 'Save company profile' }).click();
  await expect(page.getByText('Company profile saved.', { exact: true })).toBeVisible();
  await waitForClientReads();
  await page.reload();
  await expect(page.getByLabel('Company name', { exact: true })).toHaveValue(
    '[QA E2E] Employer workflow',
  );
  await clickReady(page.getByRole('link', { name: 'Back to employer setup' }));
  await clickReady(page.getByRole('link', { name: /Hiring and training needs Tell/ }));
  await replaceReadyValue(page.getByLabel('Positions or staff training needed'), 'QA staff training only');
  await replaceReadyValue(page.getByLabel('Worksite locations'), 'QA Tennessee worksite');
  await page.getByRole('button', { name: 'Save hiring and training needs' }).click();
  await expect(
    page.getByText('Your hiring and training needs are saved.', { exact: true }),
  ).toBeVisible();
  await waitForClientReads();
  await page.reload();
  await expect(page.getByLabel('Positions or staff training needed')).toHaveValue(
    'QA staff training only',
  );
  // Regression: replacing a persisted textarea value must survive a mobile
  // client rerender, server action, and a fresh server-rendered document.
  await replaceReadyValue(page.getByLabel('Positions or staff training needed'), 'QA updated staff training');
  await page.getByRole('button', { name: 'Save hiring and training needs' }).click();
  await expect(page.getByText('Your hiring and training needs are saved.', { exact: true })).toBeVisible();
  await waitForClientReads();
  await page.reload();
  await expect(page.getByLabel('Positions or staff training needed')).toHaveValue('QA updated staff training');
  await clickReady(page.getByRole('link', { name: 'Back to employer setup' }));
  await clickReady(page.getByRole('link', { name: /Documents and agreements Review/ }));
  await expect(page.getByText('QA-employer-onboarding.pdf', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Employer documents must fit the device viewport').toBe(true);
  const view = page.getByRole('link', { name: 'View', exact: true }).first();
  const url = await view.getAttribute('href');
  expect(url).toMatch(/^\/employer\/documents\/[^/]+\/view$/);
  const file = await page.request.get(`${base}${url}`);
  expect(file.ok()).toBeTruthy();
  expect(file.headers()['content-type']).toContain('application/pdf');
  await clickReady(page.getByRole('link', { name: 'Back to employer setup' }));
  await clickReady(page.getByRole('link', { name: /Employer orientation Review/ }));
  await page.getByRole('checkbox', { name: /I have reviewed the employer orientation/ }).check();
  await clickReady(page.getByRole('button', { name: 'Save orientation acknowledgment' }));
  await expect(page).toHaveURL(/\/employer\/setup\?orientation=saved/);
  await expect
    .poll(
      () =>
        page
          .locator('img')
          .evaluateAll((images) =>
            images.every(
              (img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0,
            ),
          ),
      { message: 'Employer setup images must load', timeout: 15000 },
    )
    .toBe(true);
  const unhandledErrors = runtimeErrors.filter(error => !isConfirmedWebKitCancellation(error, cancelledRequests, browserName, completedRequests));
  if (unhandledErrors.length) {
    await test.info().attach('browser-runtime-errors.json', {
      body: Buffer.from(JSON.stringify({ runtimeErrors, cancelledRequests, completedRequests })),
      contentType: 'application/json',
    });
  }
  expect(unhandledErrors.map(error => error.message), 'Employer workflow must not produce unhandled browser errors').toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('employer-setup-complete.png'),
    fullPage: true,
  });
});

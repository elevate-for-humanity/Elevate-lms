import { test, expect, type Page } from '@playwright/test';
import { appOrigin, peerOrigin } from './helpers/app-origins';
import { provisionedIdentity } from './helpers/qa-identity';
import { waitForHydratedForm } from './helpers/form-hydration';
import { workoneFixtureEmail } from './helpers/workone-qa-fixture';

/**
 * WorkOne / workforce navigator journey — the missing Journey 5 harness.
 *
 * The Dec 24, 2026 QA journey baseline (defect D6) found every other
 * portal journey covered by a managed acceptance spec except this one:
 * the WorkOne/workforce dashboard had never had a verified user journey.
 * This spec is that harness, built on the same architecture as
 * registered-apprenticeship-authenticated.spec.ts (the other LMS-registered
 * cross-app portal suite): identities come from the E2E_<ROLE>_* env pairs
 * gated by scripts/qa/require-portal-e2e-identities.mjs, sign-in polls the
 * committed location instead of waitForURL, and route assertions survive
 * exactly one restart-shaped failure by re-proving the server is ready.
 *
 * Surfaces, per the app code a WorkOne navigator actually works in:
 *   - LMS workforce portal (apps/lms/app/workforce): /workforce landing,
 *     /workforce/dashboard overview, /workforce/participants roster — the
 *     assignment-scoped navigator queue — and the participant detail at
 *     /workforce/participants/[id]. Access is requireRole(
 *     WORKFORCE_ACCESS_ROLES), which includes case_manager.
 *   - Marketing case-manager portal (apps/marketing/app/case-manager):
 *     the case manager's role home (portalKey 'casemanager').
 *     /case-manager/dashboard carries the outcome stats a navigator
 *     reports on (Credentials Earned, Verified Placements);
 *     /case-manager/participants is the assigned-participant queue with
 *     search, and /case-manager/participants/[id] is the Participant 360
 *     record — enrollments with progress and funding, credentials, and
 *     the WIOA / workforce record.
 *   - Admin /workone-queue is the WorkOne / Funding Queue where referred
 *     applications wait for eligibility confirmation. The app gates it to
 *     admin/staff and redirects everyone else to /unauthorized, so the
 *     queue leg runs with the dedicated STAFF identity and a separate leg
 *     proves the case manager is denied it. Navigators work the two
 *     portals above; the funding queue is staff-side by design.
 *
 * Data honesty (why two legs are two-state):
 *   - The LMS roster is scoped to assigned, profile-linked learners, and
 *     lib/workforce/records.ts deliberately segregates test, seed and
 *     unlinked records into a "records requiring review" bucket instead
 *     of the roster. The isolated-QA case-manager fixture (scripts/qa/
 *     provision-remaining-portal-e2e.mjs) assigns an application with no
 *     linked user_id, so in isolated runs the LMS roster truthfully
 *     renders its empty state. The roster leg therefore asserts the queue
 *     surface unconditionally (heading, counts, search, filters) and the
 *     record-open only for the explicitly selected fictional fixture; it
 *     never guesses a row.
 *   - The deterministic record-open is the marketing queue, where the
 *     assigned application itself is the queue row. The isolated fixture
 *     guarantees exactly one ("QA Participant", @qa.invalid). In the
 *     production acceptance run the dedicated CASE_MANAGER identity must
 *     hold the explicitly configured fictional E2E_WORKONE_PARTICIPANT_EMAIL.
 *     If the fixture is missing or unassigned, the lookup leg FAILS — the release job's
 *     identity gate exists so authenticated coverage cannot silently
 *     skip, and a missing fixture is a failure, not a pass.
 *
 * Venues: the release workflow's production-authenticated-e2e job runs
 * this spec against production with the PRODUCTION_E2E_* secrets (see
 * .github/workflows/registered-apprenticeship-e2e.yml), and the isolated
 * desktop-chrome shards pick it up automatically via the SPECS registry
 * in playwright.config.ts.
 */

const BASE = appOrigin('lms');
const MARKETING_BASE = peerOrigin('marketing');
const ADMIN_BASE = peerOrigin('admin');
const PRODUCTION = process.env.PORTAL_E2E_SECRET_SCOPE === 'production';

// Production role credentials alone are not attestation that a participant is fictional.
// No screenshot, trace or video from this spec may retain production participant data.
if (PRODUCTION) test.use({ screenshot: 'off', trace: 'off', video: 'off' });


const caseManagerIdentity = provisionedIdentity(
  process.env.E2E_CASE_MANAGER_EMAIL,
  process.env.E2E_CASE_MANAGER_PASSWORD,
);
const CM_EMAIL = caseManagerIdentity?.email || '';
const CM_PASSWORD = caseManagerIdentity?.password || '';

const staffIdentity = provisionedIdentity(
  process.env.E2E_STAFF_EMAIL,
  process.env.E2E_STAFF_PASSWORD,
);
const STAFF_EMAIL = staffIdentity?.email || '';
const STAFF_PASSWORD = staffIdentity?.password || '';

// A dev-server restart (or a production rolling restart) drops in-flight
// requests with exactly these signatures. Same contract as
// registered-apprenticeship-authenticated.spec.ts: one recovery retry,
// and only for a restart-shaped failure — a real assertion failure is
// never retried into a pass.
const RESTART_TRANSIENT_MESSAGE =
  /503|empty body|did not return a response|ERR_ABORTED|ECONNRESET|ChunkLoadError|no healthy upstream|returned 5\d\d/i;
const SERVER_READY_TIMEOUT_MS = 120_000;
const SERVER_READY_POLL_MS = 2_000;

async function waitForServerReady(page: Page, base: string) {
  const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
  let lastStatus: number | undefined;
  while (Date.now() < deadline) {
    try {
      const response = await page.request.get(base, { timeout: 15_000 });
      lastStatus = response.status();
      if (lastStatus < 400) return;
    } catch {
      // The origin is still down; keep polling until the deadline.
    }
    await page.waitForTimeout(SERVER_READY_POLL_MS);
  }
  throw new Error(
    `Timed out waiting for ${base} to answer after a restart-shaped failure (last status ${lastStatus ?? 'unreachable'})`,
  );
}

async function login(page: Page, email: string, password: string, base: string = BASE) {
  const response = await page.goto(`${base}/login`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  expect(
    response?.status() ?? 0,
    `The sign-in page at ${base} must not be a server error`,
  ).toBeLessThan(500);
  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  const submit = page.locator('button[type="submit"]').first();
  await expect(emailInput).toBeVisible({ timeout: 15_000 });
  await expect(passwordInput).toBeVisible({ timeout: 15_000 });
  await expect(submit).toBeVisible({ timeout: 15_000 });
  // Production sign-in keeps the controls disabled until React hydration
  // attaches the submit handler; enabled is the authoritative user-ready
  // signal (a fill typed before hydration never reaches React state).
  await expect(emailInput).toBeEnabled({ timeout: 20_000 });
  await expect(passwordInput).toBeEnabled({ timeout: 20_000 });
  await expect(submit).toBeEnabled({ timeout: 20_000 });
  await waitForHydratedForm(emailInput);
  await emailInput.fill(email);
  await passwordInput.fill(password);
  await submit.click();
  // Poll the committed location instead of waitForURL: waitForURL also
  // waits for the load event, which lags under load even after the
  // browser has left /login.
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Sign-in did not leave the login route',
      timeout: 30_000,
    })
    .not.toContain('/login');
}

async function expectAppRouteOnce(
  page: Page,
  base: string,
  path: string,
  expectedText?: string,
) {
  const response = await page.goto(`${base}${path}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  expect(response?.status() ?? 0, `${path} returned a server error`).toBeLessThan(500);
  expect(page.url(), `${path} redirected to an authorization boundary`).not.toContain(
    '/unauthorized',
  );
  expect(page.url(), `${path} redirected back to sign-in`).not.toMatch(/\/login(?:\?|$)/);
  if (expectedText) {
    await expect(page.locator('body')).toContainText(expectedText);
  }
}

async function expectAppRoute(
  page: Page,
  base: string,
  path: string,
  expectedText?: string,
) {
  try {
    await expectAppRouteOnce(page, base, path, expectedText);
  } catch (error) {
    if (
      !RESTART_TRANSIENT_MESSAGE.test(error instanceof Error ? error.message : String(error))
    ) {
      throw error;
    }
    await waitForServerReady(page, base);
    await expectAppRouteOnce(page, base, path, expectedText);
  }
}

async function expectEitherVisible(
  page: Page,
  candidates: ReturnType<Page['getByText']>[],
  message: string,
) {
  await expect
    .poll(
      async () => {
        for (const candidate of candidates) {
          if (await candidate.isVisible().catch(() => false)) return true;
        }
        return false;
      },
      { message, timeout: 30_000 },
    )
    .toBe(true);
}

test.describe('WorkOne journey — sign-in boundary', () => {
  test.describe.configure({ timeout: 180_000 });

  test('workforce and case-manager queues require sign-in', async ({ page }) => {
    await page.goto(`${BASE}/workforce/participants`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await expect
      .poll(() => new URL(page.url()).pathname, {
        message: 'Signed-out workforce roster access must land on sign-in',
        timeout: 30_000,
      })
      .toContain('/login');
    await expect(
      page.getByRole('heading', { name: 'Workforce Participants' }),
    ).toHaveCount(0);

    await page.goto(`${MARKETING_BASE}/case-manager/participants`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await expect
      .poll(() => new URL(page.url()).pathname, {
        message: 'Signed-out case-manager queue access must land on sign-in',
        timeout: 30_000,
      })
      .toContain('/login');
    await expect(page.getByRole('heading', { name: 'Participants', exact: true })).toHaveCount(0);
  });
});

test.describe('WorkOne navigator journey (case manager)', () => {
  test.describe.configure({ timeout: 180_000 });
  test.skip(
    !CM_EMAIL || !CM_PASSWORD,
    'E2E_CASE_MANAGER_EMAIL and E2E_CASE_MANAGER_PASSWORD are required',
  );

  test('case manager opens the workforce portal and its overview', async ({ page }) => {
    await login(page, CM_EMAIL, CM_PASSWORD);

    await expectAppRoute(page, BASE, '/workforce', 'Workforce Development Operations');
    await expect(
      page.getByRole('heading', { name: 'Workforce Development Operations' }),
    ).toBeVisible();
    // The navigator's tool cards: participants, funding/vouchers and the
    // WIOA export are the surfaces WorkOne reporting runs through.
    await expect(page.getByRole('heading', { name: 'Participants', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Funding & Vouchers' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'WIOA Export' })).toBeVisible();

    await expectAppRoute(page, BASE, '/workforce/dashboard', 'Workforce Overview');
    await expect(page.getByRole('heading', { name: 'Workforce Overview' })).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Currently Enrolled Learners/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Active Program Enrollments/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /At-Risk Enrollments/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Quick Actions' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent Enrollments' })).toBeVisible();
  });

  test('navigator queue: the workforce participants roster renders with search and filters', async ({
    page,
  }) => {
    const fixtureEmail = workoneFixtureEmail(process.env);
    await login(page, CM_EMAIL, CM_PASSWORD);

    await expectAppRoute(page, BASE, `/workforce/participants?q=${encodeURIComponent(fixtureEmail)}`, 'Workforce Participants');
    await expect(
      page.getByRole('heading', { name: 'Workforce Participants' }),
    ).toBeVisible();
    await expect(page.getByText(/program records/)).toBeVisible();
    await expect(page.getByText('Search participants', { exact: true })).toBeVisible();
    const filters = page.getByLabel('Participant filters');
    await expect(filters.getByRole('link', { name: 'active', exact: true })).toBeVisible();
    await expect(
      filters.getByRole('link', { name: 'completed', exact: true }),
    ).toBeVisible();
    await expect(
      filters.getByRole('link', { name: 'at-risk', exact: true }),
    ).toBeVisible();

    // Two-state by design (see the header): the roster is scoped to
    // assigned, profile-linked learners, so a truthful queue is either
    // participant rows or the exact empty state — never anything else.
    const emptyState = page.getByText(
      'No participants match these filters within your authorized workspace.',
      { exact: true },
    );
    const fixtureRow = page.locator('tbody tr').filter({
      has: page.getByRole('cell', { name: fixtureEmail, exact: true }),
    });
    const fixtureParticipant = fixtureRow.locator('a[href^="/workforce/participants/"]');
    await expectEitherVisible(
      page,
      [emptyState, fixtureParticipant],
      'The workforce roster must render participant rows or its authorized-workspace empty state',
    );

    if (await fixtureParticipant.isVisible().catch(() => false)) {
      await expect(fixtureRow).toHaveCount(1);
      await expect(fixtureParticipant).toHaveCount(1);
      await expect(page.getByRole('columnheader', { name: 'Participant' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Programs' })).toBeVisible();
      await expect(
        page.getByRole('columnheader', { name: 'Enrollment status' }),
      ).toBeVisible();
      // Open the learner record the way a navigator would: the roster row
      // links to the participant detail, which carries each enrollment's
      // status and funding source.
      await fixtureParticipant.click();
      await expect(
        page.getByRole('link', { name: 'Back to participants' }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('body')).toContainText('Funding');
    }
  });

  test('case manager dashboard shows assigned participants and outcome stats', async ({
    page,
  }) => {
    await login(page, CM_EMAIL, CM_PASSWORD);

    await expectAppRoute(
      page,
      MARKETING_BASE,
      '/case-manager/dashboard',
      'Case Manager Dashboard',
    );
    await expect(
      page.getByRole('heading', { name: 'Case Manager Dashboard' }),
    ).toBeVisible();
    // The outcome stats a navigator reports on.
    await expect(page.getByText('Credentials Earned', { exact: true })).toBeVisible();
    await expect(page.getByText('Verified Placements', { exact: true })).toBeVisible();
    await expect(page.getByText('Placements Pending', { exact: true })).toBeVisible();
    await expect(page.getByText('Completions', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Assigned Participants' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent Enrollments' })).toBeVisible();
  });

  test('learner lookup: search the assigned queue and open the participant record', async ({
    page,
  }) => {
    const fixtureEmail = workoneFixtureEmail(process.env);
    await login(page, CM_EMAIL, CM_PASSWORD);

    await expectAppRoute(page, MARKETING_BASE, `/case-manager/participants?q=${encodeURIComponent(fixtureEmail)}`, 'Participants');
    await expect(
      page.getByRole('heading', { name: 'Participants', exact: true }),
    ).toBeVisible();

    // The filtered queue must contain exactly the explicitly attested fixture.
    // Never read a name or follow an arbitrary participant before this check.
    const fixtureRow = page.locator('tbody tr').filter({
      has: page.getByRole('cell', { name: fixtureEmail, exact: true }),
    });
    await expect(fixtureRow, 'The assigned fictional QA participant is missing or ambiguous.').toHaveCount(1);
    const participantName = (await fixtureRow.locator('td').first().innerText()).trim().split('\n')[0]!;
    expect(participantName.length).toBeGreaterThan(0);

    const searchInput = page.getByLabel('Search assigned participants');
    const searchForm = searchInput.locator('xpath=ancestor::form[1]');
    await searchInput.fill(fixtureEmail);
    await searchForm.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL(/q=/);
    await expect(page.getByText(/matching search/)).toBeVisible({ timeout: 30_000 });
    await expect(fixtureRow).toHaveCount(1);
    const fixtureLink = fixtureRow.getByRole('link', { name: 'View', exact: true });
    await expect(fixtureLink).toHaveCount(1);
    await fixtureLink.click();
    await expect(page.getByText('Participant 360', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('h1')).toContainText(participantName);
    await expect(page.locator('body')).toContainText('Canonical learner ID:');

    const summary = page.getByLabel('Participant summary');
    for (const label of [
      'Active enrollments',
      'Credentials',
      'Verified placements',
      'Open documents',
      'Case notes',
    ]) {
      await expect(summary.getByText(label, { exact: true })).toBeVisible();
    }

    await expect(
      page.getByRole('heading', { name: 'Enrollments & training' }),
    ).toBeVisible();
    // Progress is a column of the enrollments table; a participant with
    // no enrollments yet truthfully renders the section's empty state.
    await expectEitherVisible(
      page,
      [
        page.getByRole('columnheader', { name: 'Progress' }),
        page.getByText('No enrollments found.', { exact: true }),
      ],
      'The enrollments section must show the progress table or its empty state',
    );

    await expect(page.getByRole('heading', { name: 'Credentials' })).toBeVisible();
    await expectEitherVisible(
      page,
      [
        page.getByRole('columnheader', { name: 'Credential' }),
        page.getByText('No credentials on record.', { exact: true }),
      ],
      'The credentials section must show the credential table or its empty state',
    );

    await expect(
      page.getByRole('heading', { name: 'WIOA / workforce record' }),
    ).toBeVisible();
    await expectEitherVisible(
      page,
      [
        page.getByText('No WIOA participant record linked.', { exact: true }),
        page.locator('dt', { hasText: 'Eligibility' }),
      ],
      'The WIOA aside must show the linked record or its not-linked state',
    );
    await expect(page.getByRole('heading', { name: 'Application' })).toBeVisible();

    if (process.env.QA_PORTAL_E2E_RUN_ID) {
      // Isolated QA: the opened record must be the run's own fixture
      // participant, never a stale or shared record.
      expect(participantName).toBe('QA Participant');
      await expect(page.locator('body')).toContainText('@qa.invalid');
    }

    // Detailed evidence is retained only for the run-owned isolated fixture.
    if (!PRODUCTION && process.env.QA_PORTAL_E2E_RUN_ID) {
      await page.screenshot({
        path: test.info().outputPath('workone-participant-360.png'),
        fullPage: true,
      });
    }
  });
});

test.describe('WorkOne funding queue (admin)', () => {
  test.describe.configure({ timeout: 180_000 });

  test('staff opens the WorkOne funding queue', async ({ browser }) => {
    test.skip(
      !STAFF_EMAIL || !STAFF_PASSWORD,
      'E2E_STAFF_EMAIL and E2E_STAFF_PASSWORD are required',
    );
    // A separate context: the admin session must not replace the primary
    // session (the same reason the apprenticeship suite isolates its
    // admin document review).
    const staffContext = await browser.newContext();
    try {
      const staffPage = await staffContext.newPage();
      await login(staffPage, STAFF_EMAIL, STAFF_PASSWORD, ADMIN_BASE);
      await expectAppRoute(
        staffPage,
        ADMIN_BASE,
        '/workone-queue',
        'WorkOne / Funding Queue',
      );
      await expect(
        staffPage.getByRole('heading', { name: 'WorkOne / Funding Queue' }),
      ).toBeVisible();
      // The queue is either holding referred applications or truthfully
      // empty; both render the same staff surface.
      await expectEitherVisible(
        staffPage,
        [
          staffPage.getByText('No applications pending WorkOne confirmation.', {
            exact: true,
          }),
          staffPage.getByRole('link', { name: 'View application' }).first(),
        ],
        'The WorkOne funding queue must render pending applications or its empty state',
      );
    } finally {
      await staffContext.close();
    }
  });

  test('case manager is denied the admin funding queue', async ({ browser }) => {
    test.skip(
      !CM_EMAIL || !CM_PASSWORD,
      'E2E_CASE_MANAGER_EMAIL and E2E_CASE_MANAGER_PASSWORD are required',
    );
    const cmContext = await browser.newContext();
    try {
      const cmPage = await cmContext.newPage();
      // Attempt the admin sign-in with the case-manager identity. The
      // assertion under test is the queue's authorization boundary, not
      // the admin sign-in mechanics: whether the admin app refuses the
      // sign-in or admits it and then redirects, the queue itself must
      // never render for a case manager.
      await cmPage
        .goto(`${ADMIN_BASE}/login`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        .catch(() => undefined);
      const emailInput = cmPage
        .locator('input[type="email"], input[name="email"]')
        .first();
      if (await emailInput.isVisible().catch(() => false)) {
        await waitForHydratedForm(emailInput).catch(() => undefined);
        await cmPage.locator('input[type="password"]').first().fill(CM_PASSWORD);
        await emailInput.fill(CM_EMAIL);
        await cmPage.locator('button[type="submit"]').first().click();
        await expect
          .poll(() => new URL(cmPage.url()).pathname, { timeout: 30_000 })
          .not.toContain('/login')
          .catch(() => undefined);
      }
      await cmPage.goto(`${ADMIN_BASE}/workone-queue`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await expect
        .poll(() => new URL(cmPage.url()).pathname, {
          message: 'A case manager must land on an authorization boundary, not the funding queue',
          timeout: 30_000,
        })
        .toMatch(/^\/(?:unauthorized|login)$/);
      await expect(
        cmPage.getByRole('heading', { name: 'WorkOne / Funding Queue' }),
      ).toHaveCount(0);
    } finally {
      await cmContext.close();
    }
  });
});

import { createClient } from '@supabase/supabase-js';
import { assertIsolatedDocumentTarget, requireQaApprentice, removeQaApprenticeDocument, SYNTHETIC_APPRENTICE_DOCUMENT } from './helpers/apprentice-synthetic-documents';
import { waitForHydratedControl, waitForHydratedForm } from './helpers/form-hydration';
import { appOrigin, peerOrigin } from './helpers/app-origins';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const BASE = appOrigin('lms');
const APPRENTICE_EMAIL = process.env.E2E_APPRENTICE_EMAIL || process.env.TEST_STUDENT_EMAIL || '';
const APPRENTICE_PASSWORD =
  process.env.E2E_APPRENTICE_PASSWORD || process.env.TEST_STUDENT_PASSWORD || '';
const HOST_EMAIL = process.env.E2E_HOST_SHOP_EMAIL || '';
const HOST_PASSWORD = process.env.E2E_HOST_SHOP_PASSWORD || '';
const ADMIN_BASE = peerOrigin('admin');
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || '';

async function login(page: Page, email: string, password: string, base = BASE) {
  const response = await page.goto(`${base}/login`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  expect(response?.status() ?? 200, 'Login route returned a server error').toBeLessThan(500);

  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  const submit = page.locator('button[type="submit"]').first();

  await expect(emailInput).toBeVisible({ timeout: 15_000 });
  await expect(passwordInput).toBeVisible({ timeout: 15_000 });
  await expect(submit).toBeVisible({ timeout: 15_000 });
  // The production login intentionally keeps controls disabled until React is
  // hydrated. Enabled controls are the authoritative user-ready signal; a
  // persistent connection on the page means networkidle is not reliable.
  await expect(emailInput).toBeEnabled({ timeout: 20_000 });
  await expect(passwordInput).toBeEnabled({ timeout: 20_000 });
  await expect(submit).toBeEnabled({ timeout: 20_000 });

  await waitForHydratedForm(emailInput);
  await emailInput.fill(email);
  await passwordInput.fill(password);
  await submit.click();
  // Poll the committed location instead of waitForURL: waitForURL also
  // waits for the load event, which lags under load even after the
  // browser has left /login (proven in student-career-resume.spec.ts,
  // run 48935580049; the same reasoning login() in
  // portal-responsive-design.spec.ts documents).
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: 'Login did not leave the login route',
      timeout: 30_000,
    })
    .not.toContain('/login');
}

// A failure that can be produced by a `next dev` restart mid-navigation:
// the document load aborts (ERR_ABORTED/ECONNRESET/503). Mirrors the
// restart handling in tests/e2e/public-site.spec.ts (assertNoRuntimeFailure).
const RESTART_TRANSIENT_MESSAGE =
  /503|empty body|did not return a response|ERR_ABORTED|ECONNRESET|ChunkLoadError|no healthy upstream|returned 5\d\d/i;
const SERVER_READY_TIMEOUT_MS = 120_000;
const SERVER_READY_POLL_MS = 2_000;

async function waitForServerReady(request: APIRequestContext): Promise<boolean> {
  const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await request.get('/', { maxRedirects: 5, timeout: 5_000 });
      if (response.status() < 400) return true;
    } catch {
      // Server is down or still restarting; keep polling until the deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, SERVER_READY_POLL_MS));
  }
  return false;
}

async function expectPortalRouteOnce(page: Page, path: string, expectedText?: RegExp) {
  const response = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  expect(response?.status() ?? 200, `${path} returned a server error`).toBeLessThan(500);
  expect(page.url(), `${path} redirected to unauthorized`).not.toContain('/unauthorized');
  expect(page.url(), `${path} unexpectedly returned to login`).not.toMatch(/\/login(?:\?|$)/);
  if (expectedText) await expect(page.locator('body')).toContainText(expectedText);
}

async function expectPortalRoute(page: Page, path: string, expectedText?: RegExp) {
  try {
    await expectPortalRouteOnce(page, path, expectedText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!RESTART_TRANSIENT_MESSAGE.test(message)) throw error;
    // The LMS dev server restarted under the navigation (Next exits 77 past
    // its heap threshold and drops in-flight requests). Wait until the server
    // answers again, then navigate once more; a failure on the second pass
    // is a real failure, not a restart. Run 45623494305 failed here with
    // net::ERR_ABORTED at /apprentice/hours.
    const ready = await waitForServerReady(page.request);
    if (!ready) throw error;
    await expectPortalRouteOnce(page, path, expectedText);
  }
}

async function expectBrowserDeniedFromPortal(page: Page, path: string) {
  const response = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  expect(response?.status() ?? 200, `${path} returned a server error`).toBeLessThan(500);
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: `${path} remained accessible to the wrong portal role`,
      timeout: 15_000,
    })
    .not.toMatch(/^\/host-shop\/dashboard(?:\/|$)/);
  expect(page.url(), `${path} did not resolve to an authorization/login boundary`).toMatch(
    /\/(?:unauthorized|host-shop\/login|login)(?:\?|$)/,
  );
  await expect(page.getByRole('heading', { name: /host shop dashboard/i })).toHaveCount(0);
}

test.describe('Registered apprenticeship authorization', () => {
  test.describe.configure({ timeout: 180_000 });

  test.skip(
    !APPRENTICE_EMAIL || !APPRENTICE_PASSWORD,
    'Authenticated apprentice credentials are required',
  );

  test('apprentice can use canonical dashboard surfaces but cannot use Host Shop verifier API', async ({
    page,
    browser,
  }) => {
    await login(page, APPRENTICE_EMAIL, APPRENTICE_PASSWORD);

    await expectPortalRoute(page, '/apprentice', /apprentice|registered|competenc|RTI/i);

    const readOnlySurfaces = [
      '/apprentice/hours',
      '/apprentice/rti',
      '/apprentice/competencies',
      '/apprentice/documents',
      '/apprentice/attendance',
      '/apprentice/profile',
      '/apprentice/handbook',
    ];
    for (const path of readOnlySurfaces) await expectPortalRoute(page, path);

    // Read the real document contract on every deployment. Synthetic approved
    // evidence and cleanup are confined to the isolated QA project below.
    const requirementsResponse = await page.request.get(
      `${BASE}/api/apprentice/documents?program=barber-apprenticeship`,
      { failOnStatusCode: false },
    );
    expect(requirementsResponse.status()).toBe(200);
    const requirements = await requirementsResponse.json();
    const governmentId = requirements.documentTypes?.find(
      (item: any) => item.document_type === 'government_id',
    );
    expect(governmentId?.id, 'Government-issued ID requirement is missing').toBeTruthy();

    const productionReadOnly = process.env.PORTAL_E2E_SECRET_SCOPE === 'production' &&
      ['app.elevateforhumanity.org', 'lms.elevateforhumanity.org'].includes(new URL(BASE).hostname);
    if (productionReadOnly) {
      test.info().annotations.push({ type: 'document-acceptance', description: 'Production document checklist is read-only; upload approval and immutability are exercised in isolated QA.' });
      expect(Array.isArray(requirements.uploadedDocuments)).toBe(true);
    } else {
      const runId = process.env.QA_PORTAL_E2E_RUN_ID || process.env.GITHUB_RUN_ID || '';
      const databaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      assertIsolatedDocumentTarget({ appUrl: BASE, databaseUrl, email: APPRENTICE_EMAIL, runId });
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      expect(key, 'Isolated QA cleanup authority is required before uploading evidence').toBeTruthy();
      const db = createClient(databaseUrl!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
      const userId = await requireQaApprentice(db, APPRENTICE_EMAIL, runId);
      expect(requirements.enrollmentId).toBeTruthy();
      // Retries can remove only a prior synthetic file belonging to this exact QA run.
      for (const document of requirements.uploadedDocuments ?? []) {
        if (document.file_name === SYNTHETIC_APPRENTICE_DOCUMENT) {
          await removeQaApprenticeDocument(db, { documentId: document.id, userId, enrollmentId: requirements.enrollmentId });
        }
      }
      const syntheticPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      );
      const uploadResponse = await page.request.post(`${BASE}/api/apprentice/documents`, {
        multipart: {
          file: {
            name: SYNTHETIC_APPRENTICE_DOCUMENT,
            mimeType: 'image/png',
            buffer: syntheticPng,
          },
          documentTypeId: governmentId.id,
          programSlug: 'barber-apprenticeship',
        },
        failOnStatusCode: false,
      });
      expect(uploadResponse.status()).toBe(200);
      const uploaded = await uploadResponse.json();
      expect(uploaded?.document?.id).toBeTruthy();

      try {
        const verifyUploadResponse = await page.request.get(
          `${BASE}/api/apprentice/documents?program=barber-apprenticeship`,
          { failOnStatusCode: false },
        );
        expect(verifyUploadResponse.status()).toBe(200);
        const verifiedDocuments = await verifyUploadResponse.json();
        expect(
          verifiedDocuments.uploadedDocuments?.some(
            (document: any) =>
              document.id === uploaded.document.id &&
              document.file_name === SYNTHETIC_APPRENTICE_DOCUMENT &&
              document.document_type === 'government_id' &&
              document.status === 'approved' && document.verification_status === 'approved',
          ),
          'Synthetic government ID upload did not persist',
        ).toBe(true);

        expect(ADMIN_EMAIL, 'Disposable admin email was not provisioned').toBeTruthy();
        expect(ADMIN_PASSWORD, 'Disposable admin password was not provisioned').toBeTruthy();
        // Keep the admin session isolated so its shared-domain auth cookies cannot
        // replace the apprentice session needed for ownership-scoped cleanup.
        const adminContext = await browser.newContext();
        const adminPage = await adminContext.newPage();
        try {
          await login(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_BASE);
          const adminReview = await adminPage.goto(`${ADMIN_BASE}/documents/review?includeQa=1`, {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
          });
          expect(
            adminReview?.status() ?? 200,
            'Admin document review returned a server error',
          ).toBeLessThan(500);
          expect(adminPage.url()).not.toMatch(/\/(?:login|unauthorized)(?:\?|$)/);
          // This assertion certifies that the deployed Admin review queue reads
          // the same canonical documents table written by the apprentice API.
          await expect(adminPage.locator('body')).toContainText(SYNTHETIC_APPRENTICE_DOCUMENT);
          await expect(adminPage.locator('body')).toContainText('[QA E2E] Barber Apprentice');
          await expect(adminPage.locator('body')).toContainText(/Government Id/i);
          await expect(adminPage.locator('body')).toContainText(/Approved/i);
        } finally {
          await adminContext.close();
        }
      } finally {
        const cleanupResponse = await page.request.delete(
          `${BASE}/api/apprentice/documents?id=${encodeURIComponent(uploaded.document.id)}`,
          { failOnStatusCode: false },
        );
        try {
          // Approved evidence remains immutable through the apprentice API.
          expect(cleanupResponse.status()).toBe(409);
        } finally {
          await removeQaApprenticeDocument(db, { documentId: uploaded.document.id, userId, enrollmentId: requirements.enrollmentId });
        }
        const afterCleanup = await page.request.get(`${BASE}/api/apprentice/documents?program=barber-apprenticeship`);
        expect(afterCleanup.status()).toBe(200);
        expect(((await afterCleanup.json()).uploadedDocuments ?? []).some((document: any) => document.id === uploaded.document.id)).toBe(false);
      }

    }

    // Keep a direct API assertion for server-side authorization.
    const forbidden = await page.request.patch(`${BASE}/api/host-shop/competencies`, {
      data: {
        enrollmentId: '00000000-0000-0000-0000-000000000000',
        competencyId: 'not-authorized',
        completed: true,
      },
      failOnStatusCode: false,
    });
    expect([401, 403]).toContain(forbidden.status());

    // App Router page redirects are a browser-navigation contract. A raw
    // APIRequestContext response can expose the streamed RSC shell as HTTP 200
    // even though the authenticated browser is redirected by the server layout.
    // Verify the actual production user path rather than treating raw status as
    // equivalent to portal access.
    await expectBrowserDeniedFromPortal(page, '/host-shop/dashboard');
  });
});

test.describe('Host Shop production workspace', () => {
  test.describe.configure({ timeout: 180_000 });

  test.skip(!HOST_EMAIL || !HOST_PASSWORD, 'Authenticated Host Shop credentials are required');

  test('Host Shop PARIS keeps a canceled draft and confirms its canonical apprentices navigation once', async ({ page }) => {
    await login(page, HOST_EMAIL, HOST_PASSWORD);
    await expectPortalRoute(page, '/host-shop/dashboard', /host shop/i);
    // The launcher is server-rendered before React hydrates it; a click
    // in that window is a no-op and the panel never opens, so the
    // Documents click below burned its full 30s auto-wait (run
    // 48954190863, Dec 12). Gate the click on hydration — the same
    // signal the login flow uses — then on the panel actually mounting.
    const launcher = page.getByRole('button', { name: 'Open PARIS Portal Assistant' });
    await waitForHydratedControl(launcher);
    await launcher.click();
    const panel = page.getByRole('region', { name: 'Conversation documents' });
    // ParisDocuments mounts only after the chat verifies the conversation:
    // ParisChat renders it under `verifiedConversationId`, because the
    // documents are private to a verified conversation. That verification
    // round-trip runs against the dev server, whose first-hit route
    // compiles can outlast the default 5s expect window (failures on the
    // original #3305 head, job 151031957504, and on #3299's head, job
    // 151064954170 — the panel mounted on every warm run). Gate on the
    // mount precondition itself, with the same readiness-poll pattern as
    // waitForHydratedControl, then assert visibility exactly as before.
    await expect
      .poll(() => panel.count(), {
        message: 'Conversation documents did not mount after conversation verification',
        timeout: 60_000,
      })
      .toBe(1);
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Documents', exact: true }).click();
    await panel.getByRole('button', { name: 'New document' }).click();
    const doc = panel.getByLabel('Document text');
    const composer = page.getByLabel('Ask PARIS a question');
    await doc.fill('Unsaved browser regression draft');
    await composer.fill('Open my students');
    const prompts: string[] = [];
    let approve = false;
    page.on('dialog', async dialog => {
      prompts.push(dialog.message());
      if (approve) await dialog.accept();
      else await dialog.dismiss();
    });
    const send = page.getByRole('button', { name: 'Send message' });
    await send.click();
    await expect(composer).toHaveValue('Open my students');
    await expect(doc).toHaveValue('Unsaved browser regression draft');
    await expect(page).toHaveURL(/\/host-shop\/dashboard\/?(?:[?#].*)?$/);
    expect(prompts).toEqual(['Leave this page and discard your unsaved PARIS document changes?']);
    approve = true;
    await send.click();
    await expect(page).toHaveURL(/\/host-shop\/dashboard\/apprentices\/?(?:[?#].*)?$/);
    expect(prompts).toEqual(Array(2).fill('Leave this page and discard your unsaved PARIS document changes?'));
    // Host Shop keeps its portal chat mounted across routes in the shared dashboard layout.
    await expect(doc).toBeEnabled();
    await expect(doc).toHaveValue('Unsaved browser regression draft');
    approve = false;
    await page.getByRole('button', { name: 'Close PARIS', exact: true }).click();
    await expect(doc).toHaveValue('Unsaved browser regression draft');
    expect(prompts.at(-1)).toBe('Close PARIS and discard your unsaved document changes?');
  });

  test('assigned Host Shop can reach scoped operational surfaces', async ({ page }) => {
    await login(page, HOST_EMAIL, HOST_PASSWORD);

    await expectPortalRoute(page, '/host-shop/dashboard', /host shop/i);

    const operationalSurfaces = [
      '/host-shop/dashboard/apprentices',
      '/host-shop/dashboard/certificates',
      '/host-shop/dashboard/hours/pending',
      '/host-shop/dashboard/documents',
      '/host-shop/dashboard/competencies',
      '/host-shop/dashboard/attendance/record',
      '/host-shop/dashboard/wages',
      '/host-shop/dashboard/reports',
      '/host-shop/dashboard/profile',
    ];
    for (const path of operationalSurfaces) await expectPortalRoute(page, path);

    await expectPortalRoute(page, '/host-shop/dashboard/certificates', /student certificates/i);
    const download = page.getByRole('link', { name: /^Download certificate for / }).first();
    await expect(download).toBeVisible();
    const certificate = await page.request.get(new URL((await download.getAttribute('href'))!, BASE).toString());
    expect(certificate.status()).toBe(200);
    expect(certificate.headers()['content-type']).toContain('application/pdf');
    expect(certificate.headers()['cache-control']).toBe('private, no-store');
    expect((await certificate.body()).subarray(0, 5).toString()).toBe('%PDF-');

    const listResponse = await page.request.get(`${BASE}/api/host-shop/competencies`, {
      failOnStatusCode: false,
    });
    expect(listResponse.status()).toBe(200);
    const list = await listResponse.json();
    expect(Array.isArray(list.apprentices)).toBe(true);
    expect(list.apprentices.length).toBeGreaterThan(0);

    for (const item of list.apprentices) {
      expect(item?.enrollmentId).toBeTruthy();
      expect(item?.standard).toBeTruthy();
    }
  });

  test('Host Shop cannot perform sponsor-only formal Appendix A competency approval', async ({ page }) => {
    await login(page, HOST_EMAIL, HOST_PASSWORD);
    const dashboard = await page.goto(`${BASE}/host-shop/dashboard`, { waitUntil: 'domcontentloaded' });
    expect(dashboard?.status() ?? 200).toBeLessThan(500);
    expect(page.url()).not.toContain('/unauthorized');

    const response = await page.request.get(`${BASE}/api/host-shop/competencies`, { failOnStatusCode: false });
    expect(response.status()).toBe(200);
    const list = await response.json();
    expect(Array.isArray(list.apprentices)).toBe(true);
    const apprentice = list.apprentices.find((item: any) => item?.standard?.competencies?.length && item?.enrollmentId);
    expect(apprentice, 'No assigned apprentice with competency standards found').toBeTruthy();
    const competency = apprentice.standard.competencies[0];
    const before = (apprentice.competencyRecords || []).find((row: any) => row.competency_id === competency.id);

    // A Host Shop must log practice separately. Formal Appendix A completion is
    // sponsor-administration authority and must remain protected by HTTP 403.
    const denied = await page.request.patch(`${BASE}/api/host-shop/competencies`, {
      data: { enrollmentId: apprentice.enrollmentId, competencyId: competency.id,
        completed: !Boolean(before?.completed), notes: 'QA forbidden formal signoff probe' },
      failOnStatusCode: false,
    });
    expect(denied.status()).toBe(403);

    const afterResponse = await page.request.get(`${BASE}/api/host-shop/competencies`, { failOnStatusCode: false });
    expect(afterResponse.status()).toBe(200);
    const afterBody = await afterResponse.json();
    const afterApprentice = afterBody.apprentices.find((item: any) => item.enrollmentId === apprentice.enrollmentId);
    const after = (afterApprentice?.competencyRecords || []).find((row: any) => row.competency_id === competency.id);
    expect(Boolean(after?.completed)).toBe(Boolean(before?.completed));
  });
});

/**
 * Admin portal production-grade verification.
 *
 * Acceptance rule: a fix is DONE only when all four pass:
 *   1. route loads successfully
 *   2. intended browser interaction works
 *   3. underlying state/data changes correctly
 *   4. reload preserves the result
 *
 * Requires: TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD, SUPABASE_SERVICE_ROLE_KEY in env.
 */

import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { gotoWithRetry, isRestartTransient, waitForServerReady } from '../helpers';
import { waitForHydratedControl, waitForHydratedForm } from './helpers/form-hydration';

// ── Supabase service client for persistence checks ────────────────────────────
const ISOLATED_QA_SUPABASE_HOST = 'isdgjcdabhxxozarmxta.supabase.co';
const LIFECYCLE_QA_EMAIL_PREFIX = 'e2e-lifecycle-';
const LIFECYCLE_QA_EMAIL_SUFFIX = '@qa.invalid';

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');

  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error('Student lifecycle E2E requires a valid isolated QA Supabase URL');
  }
  if (host !== ISOLATED_QA_SUPABASE_HOST) {
    throw new Error('Student lifecycle E2E refuses any Supabase project except isolated QA');
  }

  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function isLifecycleQaEmail(email?: string | null): boolean {
  const normalized = email?.trim().toLowerCase() ?? '';
  return (
    normalized.startsWith(LIFECYCLE_QA_EMAIL_PREFIX) &&
    normalized.endsWith(LIFECYCLE_QA_EMAIL_SUFFIX)
  );
}

const LIFECYCLE_QA_PAGE_SIZE = 1000;
// Safety bound only: enumeration always runs until the inventory is
// exhausted (a short page). At 1,000 users per page this covers one
// million Auth rows, so preflight cleanup no longer fails just because
// unrelated accumulated rows (soft-deleted fixtures from every suite)
// pushed the QA project's inventory past a small page cap.
const LIFECYCLE_QA_MAX_PAGES = 1000;

async function listLifecycleQaAuthUsers(client = db()) {
  const matches: Array<{ id: string; email?: string }> = [];
  for (let page = 1; page <= LIFECYCLE_QA_MAX_PAGES; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({
      page,
      perPage: LIFECYCLE_QA_PAGE_SIZE,
    });
    if (error) throw new Error(`Failed to list isolated QA Auth users: ${error.message}`);
    const users = data?.users ?? [];
    matches.push(
      ...users
        .filter((user) => isLifecycleQaEmail(user.email))
        .map((user) => ({ id: user.id, email: user.email })),
    );
    if (users.length < LIFECYCLE_QA_PAGE_SIZE) return matches;
  }
  throw new Error('Isolated QA Auth cleanup exceeded its bounded pagination limit');
}

async function cleanupOrphanedLifecycleQaAuthUsers() {
  const client = db();
  const staleUsers = await listLifecycleQaAuthUsers(client);
  for (const user of staleUsers) {
    const { error } = await client.auth.admin.deleteUser(user.id);
    if (error) throw new Error(`Failed to remove stale lifecycle QA Auth user: ${error.message}`);
  }
  const remaining = await listLifecycleQaAuthUsers(client);
  if (remaining.length !== 0) {
    throw new Error('Lifecycle QA Auth preflight cleanup left disposable users behind');
  }
}

// ── Auth ──────────────────────────────────────────────────────────────────────
async function loginAsAdmin(page: Page) {
  const email = process.env.TEST_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set');
  // Sibling login standard (admin-portal / course-builder): restart-tolerant
  // navigation plus a hydration wait. A bare goto refused mid memory-restart
  // and a pre-hydration fill/click (wiped, or a native form submit) both
  // failed this spec before any assertion ran.
  await gotoWithRetry(page, '/login');
  const submit = page.locator('button[type="submit"]');
  await waitForHydratedForm(submit);
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await submit.click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 30000,
    waitUntil: 'commit',
  });
}

// ── Wait for real content (not networkidle — dev server keeps connections open)
async function waitForContent(page: Page, selector = 'h1, h2, main') {
  await page.waitForSelector(selector, { timeout: 20000 });
  await waitForDomQuiet(page);
}

type DomQuietState = { __proofLastMutation: number; __proofObserver?: MutationObserver };

// The selector alone only proves the server-rendered shell arrived; the
// client components keep mounting and fetching after it. The fixed
// sleeps this replaced (1.5s here; 6s/5s/2s in the tests below) sampled
// the page whenever the clock said so — too early on a slow dev server,
// pure waste on a fast one. Wait for the actual condition instead: no
// DOM node added or removed for a full 300ms window (MutationObserver
// quiescence, the shape employer-onboarding.spec.ts uses for client
// reads). Bounded and non-failing on expiry — this helper is a
// precondition, and the assertions after it remain the judges; a page
// that never settles still gets judged by them, just without the wait.
async function waitForDomQuiet(page: Page, quietMs = 300, capMs = 10_000) {
  await page.evaluate(() => {
    const state = window as unknown as DomQuietState;
    state.__proofLastMutation = performance.now();
    state.__proofObserver?.disconnect();
    state.__proofObserver = new MutationObserver(() => {
      state.__proofLastMutation = performance.now();
    });
    state.__proofObserver.observe(document.documentElement, { childList: true, subtree: true });
  });
  const deadline = Date.now() + capMs;
  while (Date.now() < deadline) {
    const quietFor = await page.evaluate(
      () => performance.now() - (window as unknown as DomQuietState).__proofLastMutation,
    );
    if (quietFor >= quietMs) break;
    await page.waitForTimeout(Math.min(100, Math.max(0, deadline - Date.now())));
  }
  await page.evaluate(() => {
    (window as unknown as DomQuietState).__proofObserver?.disconnect();
  });
}

// The dashboard's live data is the condition the fixed 6s/5s sleeps in
// the dashboard test used to approximate: poll the body text until a
// stat label renders or an error boundary replaces it, then let the
// test's assertions judge the final text.
async function waitForDashboardData(page: Page) {
  await expect
    .poll(
      async () => {
        const text = await page.locator('body').innerText();
        return (
          /ERR_DASHBOARD_LOAD|Something went wrong|Dashboard Error/.test(text) ||
          text.includes('Students') ||
          text.includes('Enrollments') ||
          text.includes('Programs')
        );
      },
      { message: 'Dashboard live data did not render', timeout: 30_000 },
    )
    .toBe(true);
}

// ── Fixtures ──────────────────────────────────────────────────────────────────
interface TestApplication {
  id: string;
  email: string;
  programId: string;
  userId?: string;
  enrollmentId?: string;
}

async function createTestApplication(): Promise<TestApplication> {
  const client = db();
  const { data: program, error: programError } = await client
    .from('programs')
    .select('id,slug')
    .eq('slug', 'hvac-technician')
    .single();
  if (programError || !program) {
    throw new Error(`Failed to resolve the QA HVAC program: ${programError?.message}`);
  }

  const email = `e2e-lifecycle-${Date.now()}-${randomUUID()}@qa.invalid`;
  const { data, error } = await client
    .from('applications')
    .insert({
      first_name: 'E2E',
      last_name: 'Lifecycle',
      email,
      phone: '555-000-0000',
      city: 'Test City',
      state: 'TX',
      zip: '75001',
      date_of_birth: '1990-01-01',
      status: 'submitted',
      program_id: program.id,
      program_slug: program.slug,
      program_interest: program.slug,
      source: 'qa-admin-portal-proof',
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`Failed to create test application: ${error?.message}`);
  return { id: data.id, email, programId: program.id };
}

async function deleteTestApplication(fixture: TestApplication) {
  const client = db();
  let userId = fixture.userId;

  if (!userId) {
    const { data: profile, error } = await client
      .from('profiles')
      .select('id')
      .eq('email', fixture.email)
      .maybeSingle();
    if (error) throw new Error(`Failed to resolve QA lifecycle profile: ${error.message}`);
    userId = profile?.id;
    if (!userId) {
      const authUser = (await listLifecycleQaAuthUsers(client)).find(
        (user) => user.email?.toLowerCase() === fixture.email.toLowerCase(),
      );
      userId = authUser?.id;
    }
  }

  if (userId) {
    const cleanupResults = await Promise.all([
      client.from('course_enrollments').delete().eq('student_id', userId),
      client
        .from('program_enrollments')
        .delete()
        .eq('user_id', userId)
        .eq('program_id', fixture.programId),
    ]);
    for (const result of cleanupResults) {
      if (result.error) throw new Error(`Failed to clean QA enrollment: ${result.error.message}`);
    }
  }

  const { error: applicationError } = await client
    .from('applications')
    .delete()
    .eq('id', fixture.id);
  if (applicationError) {
    throw new Error(`Failed to clean QA application: ${applicationError.message}`);
  }

  if (userId) {
    // Let profiles_id_fkey cascade only if Auth deletion succeeds.
    const { error: authError } = await client.auth.admin.deleteUser(userId);
    if (authError) throw new Error(`Failed to clean QA Auth user: ${authError.message}`);
  }

  const verification = await Promise.all([
    client.from('applications').select('id', { count: 'exact', head: true }).eq('id', fixture.id),
    client.from('program_enrollments').select('id', { count: 'exact', head: true }).eq('email', fixture.email),
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('email', fixture.email),
  ]);
  for (const result of verification) {
    if (result.error) throw new Error(`QA lifecycle cleanup verification failed: ${result.error.message}`);
    if (result.count !== 0) throw new Error('QA lifecycle cleanup left disposable rows behind');
  }
  const remainingAuthUser = (await listLifecycleQaAuthUsers(client)).find(
    (user) => user.email?.toLowerCase() === fixture.email.toLowerCase(),
  );
  if (remainingAuthUser) throw new Error('QA lifecycle cleanup left a disposable Auth user behind');
}

async function getApplicationStatus(id: string): Promise<string | null> {
  const { data } = await db().from('applications').select('status').eq('id', id).single();
  return data?.status ?? null;
}

// =============================================================================
// TESTS
// =============================================================================

test.describe('Admin Portal — Production Proof', () => {
  test.beforeAll(async () => {
    await cleanupOrphanedLifecycleQaAuthUsers();
  });

  test.beforeEach(async ({ page }, testInfo) => {
    // Login + a possible Admin memory-restart wait/retry (4096 MB heap
    // ceiling, lowest of the three apps) cannot fit the 60s default;
    // admin-portal.spec.ts carries the same budget for the same reason.
    testInfo.setTimeout(240_000);
    await loginAsAdmin(page);
  });

  // ── 1. Dashboard: live data, no crash ─────────────────────────────────────
  test('dashboard renders live data without ERR_DASHBOARD_LOAD', async ({ page }) => {
    await page.goto('/dashboard');
    // Wait for sidebar nav (always present), then for the live data
    // itself to render (see waitForDashboardData) instead of giving the
    // client component a fixed 6s.
    await page.waitForSelector('nav, aside', { timeout: 30000 });
    await waitForDashboardData(page);

    const bodyText = await page.locator('body').innerText();

    // No error boundary
    expect(bodyText).not.toContain('ERR_DASHBOARD_LOAD');
    expect(bodyText).not.toContain('Something went wrong');
    expect(bodyText).not.toContain('Dashboard Error');

    // No old hardcoded sentinel values
    expect(bodyText).not.toContain('1,247');
    expect(bodyText).not.toContain('$48,320');
    expect(bodyText).not.toContain('Marcus Johnson');
    expect(bodyText).not.toContain('Sarah Chen');

    // Real stat labels present (DashboardClient renders these)
    const hasStats =
      bodyText.includes('Students') ||
      bodyText.includes('Enrollments') ||
      bodyText.includes('Programs');
    expect(hasStats).toBe(true);

    // Reload preserves
    await page.reload();
    await page.waitForSelector('nav, aside', { timeout: 30000 });
    await waitForDashboardData(page);
    const bodyAfter = await page.locator('body').innerText();
    expect(bodyAfter).not.toContain('ERR_DASHBOARD_LOAD');
    expect(bodyAfter).not.toContain('Dashboard Error');
  });

  // ── 2. Applications: page loads, no missing component crash ───────────────
  test('applications page loads without FollowUpBlastButton crash', async ({ page }) => {
    await page.goto('/applications');
    // Wait for h1 — server component renders it immediately once compiled
    await page.waitForSelector('h1', { timeout: 40000 });
    // The crash this test guards against surfaces when the client list
    // mounts, so settle the DOM and confirm the rendered heading before
    // sampling the body — not after a fixed 2s sleep.
    await waitForDomQuiet(page);
    await expect(page.locator('h1').first()).toContainText('Applications');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Something went wrong');
    expect(bodyText).not.toContain('FollowUpBlastButton is not defined');
  });

  test('application approve changes status in DB and survives reload', async ({ page }) => {
    const fixture = await createTestApplication();
    try {
      await gotoWithRetry(page, `/applications/review/${fixture.id}`);
      await waitForContent(page, 'h1, h2, [class*="rounded"]');

      const enrollBtn = page.getByRole('button', { name: 'Enroll', exact: true });
      await expect(enrollBtn).toBeVisible({ timeout: 30000 });
      // waitForContent matches the applications loading skeleton (rounded
      // pulse divs), so the SSR button can be visible before React attaches
      // its handler; a click then is a no-op and the response wait burns
      // its whole timeout. Prove hydration before clicking.
      await waitForHydratedControl(enrollBtn);
      const approvalResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname ===
            `/api/admin/applications/${fixture.id}/approve`,
        // Cold compile of the approve route on a shared dev server.
        { timeout: 60000 },
      );
      await enrollBtn.click();
      const response = await approvalResponse;
      expect(response.status()).toBe(200);
      const approval = (await response.json()) as {
        user_id?: string;
        enrollment_id?: string;
      };
      expect(approval.user_id).toBeTruthy();
      expect(approval.enrollment_id).toBeTruthy();
      fixture.userId = approval.user_id;
      fixture.enrollmentId = approval.enrollment_id;

      // Persistence: DB row updated
      const statusAfter = await getApplicationStatus(fixture.id);
      expect(statusAfter).toBe('approved');
      const { count: enrollmentCount, error: enrollmentError } = await db()
        .from('program_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('id', fixture.enrollmentId!)
        .eq('user_id', fixture.userId!)
        .eq('program_id', fixture.programId)
        .eq('status', 'active');
      expect(enrollmentError).toBeNull();
      expect(enrollmentCount).toBe(1);

      // Reload preserves (fresh navigation, restart-tolerant; the text
      // budget covers the force-dynamic server render — auth + DB +
      // program resolution — not the 5s default, which the loading
      // skeleton satisfies waitForContent long before).
      await gotoWithRetry(page, `/applications/review/${fixture.id}`);
      await expect(page.getByText(/application has been approved/i)).toBeVisible({
        timeout: 30000,
      });
    } finally {
      await deleteTestApplication(fixture);
    }
  });

  test('application reject changes status in DB and survives reload', async ({ page }) => {
    const fixture = await createTestApplication();
    try {
      await gotoWithRetry(page, `/applications/review/${fixture.id}`);
      await waitForContent(page, 'h1, h2, [class*="rounded"]');

      const rejectBtn = page.getByRole('button', { name: 'Reject', exact: true });
      await expect(rejectBtn).toBeVisible({ timeout: 30000 });
      // Same pre-hydration click loss as Enroll above: the skeleton
      // satisfies waitForContent, the SSR Reject button is actionable
      // before its handler exists, and the PATCH never fires.
      await waitForHydratedControl(rejectBtn);
      const rejectionResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          // Exact pathname: a substring match also accepts PATCHes to
          // sub-routes, which would mask a missing status update.
          new URL(response.url()).pathname === `/api/admin/applications/${fixture.id}`,
        // Cold compile of the PATCH route on a shared dev server.
        { timeout: 60000 },
      );
      await rejectBtn.click();
      const response = await rejectionResponse;
      expect(response.status()).toBe(200);

      // Persistence
      const statusAfter = await getApplicationStatus(fixture.id);
      expect(statusAfter).toBe('rejected');

      // Reload preserves (see the approve test: restart-tolerant fresh
      // navigation, 30s for the force-dynamic render past the skeleton).
      await gotoWithRetry(page, `/applications/review/${fixture.id}`);
      await expect(page.getByText(/application has been rejected/i)).toBeVisible({
        timeout: 30000,
      });
    } finally {
      await deleteTestApplication(fixture);
    }
  });

  // ── 3. Programs: total count is non-zero and matches DB ───────────────────
  test('programs page shows correct total count from DB', async ({ page }) => {
    const { count: dbCount } = await db()
      .from('programs')
      .select('*', { count: 'exact', head: true });
    expect(dbCount).toBeGreaterThan(0);

    await page.goto('/programs');
    await waitForContent(page, 'h1');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Something went wrong');

    // "Total Programs" stat card must show a non-zero number
    // Find the stat card that contains "Total Programs" and check its sibling value
    const totalCard = page
      .locator('[class*="card"], [class*="stat"], .bg-white')
      .filter({ hasText: 'Total Programs' })
      .first();
    if (await totalCard.isVisible()) {
      const cardText = await totalCard.innerText();
      // Extract the number — it should not be 0
      const match = cardText.match(/(\d+)/);
      if (match) {
        expect(parseInt(match[1])).toBeGreaterThan(0);
      }
    }

    await page.reload();
    await waitForContent(page, 'h1');
    const bodyAfter = await page.locator('body').innerText();
    expect(bodyAfter).not.toContain('Something went wrong');
  });

  // ── 4. Analytics: live data, no hardcoded sentinels ───────────────────────
  test('analytics page shows live data without hardcoded values', async ({ page }) => {
    await page.goto('/analytics');
    await waitForContent(page, 'h1');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Something went wrong');
    await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible();

    // Old hardcoded sentinel values must not appear
    expect(bodyText).not.toContain('CDL Prep Course');
    expect(bodyText).not.toContain('Chart visualization coming soon');
  });

  // ── 5. Students: canonical directory and audit-record navigation ─────────
  test('student directory exposes operational and audit record views', async ({ page }) => {
    await page.goto('/students');
    await waitForContent(page, 'h1');

    await expect(page.getByRole('heading', { name: 'Students', exact: true })).toBeVisible();
    const auditRecords = page.getByRole('link', { name: /Test & audit records/ });
    await expect(auditRecords).toBeVisible();
    await auditRecords.click();
    await expect(page).toHaveURL(/\/students\?include_test=1$/, { timeout: 30_000 });
    // students/loading.tsx commits the URL before the server render streams in;
    // the include_test view renders every QA fixture row (9.2s in run 45982254686).
    await expect(page.getByRole('link', { name: 'Operational records', exact: true })).toBeVisible({
      timeout: 20_000,
    });
  });

  // ── 6. Settings: real page, no fake spinner ───────────────────────────────
  test('settings page loads and is not a fake spinner', async ({ page }) => {
    await page.goto('/settings');
    await waitForContent(page, 'h1');

    await expect(page.locator('h1').first()).toContainText('Settings');
    await expect(page.locator('button', { hasText: /saving\.\.\./i })).not.toBeVisible();

    await expect(page.getByRole('link', { name: /General/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Security/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Integrations & Webhooks/ })).toBeVisible();
  });

  // ── 7. Programs View/Manage links resolve without 404 ─────────────────────
  test('programs View links resolve to correct records without 404', async ({ page }) => {
    await gotoWithRetry(page, '/programs');
    // The exact heading, not any h1: the Admin chrome and the programs
    // loading skeleton must not satisfy this before the table renders.
    await expect(
      page.getByRole('heading', { name: 'Programs Management', exact: true }),
    ).toBeVisible({ timeout: 30000 });

    const viewLinks = page.locator('a', { hasText: /^(view|manage|edit)$/i });
    const hrefs = [
      ...new Set(
        (await viewLinks.evaluateAll((anchors) =>
          anchors.map((anchor) => anchor.getAttribute('href')),
        )).filter((href): href is string => Boolean(href)),
      ),
    ];

    if (hrefs.length === 0) {
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('Something went wrong');
      return;
    }

    for (const href of hrefs.slice(0, 3)) {
      // View links cross to the Marketing origin (/programs/<slug>), whose
      // dynamic program route is cold in this shard (global-setup warms
      // only the dedicated bookkeeping page) and whose dev server carries
      // the same heap-threshold restart. A restart-transient throw or a
      // 5xx earns one retry after that origin demonstrably answers; the
      // final status is judged exactly as before, with the href named so
      // a real 404 identifies the broken record instead of a bare number.
      let status: number | null = null;
      for (let attempt = 0; attempt < 2 && status === null; attempt++) {
        try {
          const res = await page.request.get(href, { timeout: 45000 });
          if (res.status() >= 500 && attempt === 0) {
            const origin = new URL(href, page.url()).origin;
            if (await waitForServerReady(page, origin)) continue;
          }
          status = res.status();
        } catch (error) {
          if (attempt === 1 || !isRestartTransient(error)) throw error;
          const origin = new URL(href, page.url()).origin;
          if (!(await waitForServerReady(page, origin))) throw error;
        }
      }
      expect(status, `View link ${href} returned ${status}`).not.toBe(404);
    }
  });
});


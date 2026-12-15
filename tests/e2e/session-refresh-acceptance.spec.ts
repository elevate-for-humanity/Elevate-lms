import { readFile } from 'node:fs/promises';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from '../../lib/lms/bookkeeping-workbook-contract';
import { emptyWorkbookAnswers } from '../../lib/lms/workbook-validation';
import { waitForHydratedForm } from './helpers/form-hydration';
import {
  currentAccessToken,
  expireStoredAccessToken,
  expireStoredSessionFully,
  installSessionCookies,
} from './helpers/session-fixture';

/**
 * Session-refresh acceptance — CI/acceptance only.
 *
 * Proves the shared server-side session resolver
 * (lib/auth/resolve-session.ts) end to end against a deployed LMS: a
 * learner whose access token has expired but whose refresh token is
 * still valid keeps working — workbook saves, enrollment reads, and
 * dashboard navigation — without a bounce to /login, on desktop and
 * mobile projects alike.
 *
 * This spec never runs in the general suites. It is registered only
 * when QA_SESSION_REFRESH_ACCEPTANCE=1 (see playwright.config.ts) and
 * requires the same production-disposable QA lifecycle as the
 * bookkeeping workbook acceptance spec: QA_E2E_ALLOW_PRODUCTION_DISPOSABLES=1,
 * a QA_PORTAL_E2E_STATE_PATH fixture state file (learner +
 * bookkeepingEnrollmentId + bookkeepingSectionId + bookkeepingProgramId),
 * SUPABASE_SERVICE_ROLE_KEY, and EXPECTED_LMS_SHA matching the deployed
 * commit. It cannot run locally: there is no seeded local fixture with
 * a real refresh token to expire.
 */

const origin = 'https://lms.elevateforhumanity.org';
const database = 'https://cuxzzpsyufcewtmicszk.supabase.co';

interface Fixture {
  runId: string;
  learner: { id: string; email: string; password: string };
  bookkeepingEnrollmentId: string;
  bookkeepingSectionId: string;
  bookkeepingProgramId: string;
}

async function loadFixture(): Promise<{ fixture: Fixture; db: SupabaseClient }> {
  expect(process.env.QA_SESSION_REFRESH_ACCEPTANCE).toBe('1');
  expect(process.env.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES).toBe('1');
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')).toBe(database);
  const db = createClient(database, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const fixture = JSON.parse(
    await readFile(process.env.QA_PORTAL_E2E_STATE_PATH!, 'utf8'),
  ) as Fixture;
  expect(fixture.learner?.id).toBeTruthy();
  expect(fixture.bookkeepingEnrollmentId).toBeTruthy();
  expect(fixture.bookkeepingSectionId).toBeTruthy();
  expect(fixture.bookkeepingProgramId).toBeTruthy();
  const enrollment = await db
    .from('program_enrollments')
    .select('id')
    .eq('id', fixture.bookkeepingEnrollmentId)
    .eq('user_id', fixture.learner.id)
    .single();
  expect(enrollment.error).toBeNull();
  return { fixture, db };
}

async function expectProject(info: { project: { name: string } }) {
  const project = info.project.name;
  expect(['desktop-chrome', 'android-chrome', 'iphone-webkit']).toContain(project);
  expect(project).toBe(process.env.QA_SESSION_REFRESH_PROJECT);
  return project;
}

async function expectDeployedSha(page: Page) {
  const expectedSha = process.env.EXPECTED_LMS_SHA;
  expect(expectedSha).toMatch(/^[a-f0-9]{40}$/);
  const health = await page.request.get(`${origin}/api/health`);
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ service: 'lms', ready: true, commit: expectedSha });
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto(`${origin}/login`);
  const submit = page.locator('button[type="submit"]').first();
  await waitForHydratedForm(submit, 30_000);
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await submit.click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 45_000 });
}

async function workbookSave(
  page: Page,
  fixture: Fixture,
  notes: string,
  expectedVersion: number,
) {
  return page.request.post(`${origin}/api/workbooks/sections/${fixture.bookkeepingSectionId}`, {
    headers: { 'x-workbook-owner': fixture.learner.id },
    data: {
      answers: { ...emptyWorkbookAnswers(), notes },
      reviewed: false,
      expectedVersion,
    },
  });
}

async function storedWorkbookRow(db: SupabaseClient, fixture: Fixture) {
  const row = await db
    .from('digital_workbook_responses')
    .select('answers,version')
    .eq('user_id', fixture.learner.id)
    .eq('section_id', fixture.bookkeepingSectionId)
    .maybeSingle();
  expect(row.error).toBeNull();
  return row.data as { answers: { notes?: string }; version: number } | null;
}

test('expired access token still saves a workbook answer and rotates the session', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture, db } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);

  const before = await storedWorkbookRow(db, fixture);
  const { previousAccessToken } = await expireStoredAccessToken(page.context(), origin);
  // No page JavaScript runs between the expiry and this request, so only
  // the server-side resolver can recover the session.
  const marker = `session-refresh-${Date.now()}`;
  const response = await workbookSave(page, fixture, marker, before?.version ?? 0);
  expect(response.status()).toBe(200);

  const after = await storedWorkbookRow(db, fixture);
  expect(after?.answers?.notes).toBe(marker);
  // The rotated session was persisted back to the browser context.
  expect(await currentAccessToken(page.context(), origin)).not.toBe(previousAccessToken);
});

test('expired access token: enrollments and progress APIs answer instead of 401', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);
  await expireStoredAccessToken(page.context(), origin);

  const enrollments = await page.request.get(`${origin}/api/enrollments/me`);
  expect(enrollments.status()).toBe(200);
  const enrollmentsBody = (await enrollments.json()) as { enrollments?: unknown[] };
  expect(Array.isArray(enrollmentsBody.enrollments)).toBe(true);
  expect(enrollmentsBody.enrollments!.length).toBeGreaterThan(0);

  const progress = await page.request.get(
    `${origin}/api/learner/progress?courseId=${BOOKKEEPING_COURSE_ID}`,
  );
  expect(progress.status()).toBe(200);
});

test('expired access token: dashboard navigation is not bounced to /login', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);
  await expireStoredAccessToken(page.context(), origin);

  await page.goto(`${origin}/lms/dashboard`);
  expect(new URL(page.url()).pathname).toBe('/lms/dashboard');

  await page.goto(`${origin}/workbooks/${BOOKKEEPING_WORKBOOK_SLUG}`);
  expect(new URL(page.url()).pathname).toBe(`/workbooks/${BOOKKEEPING_WORKBOOK_SLUG}`);
});

test('mobile: an open workbook page still saves after its token lapses', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const project = await expectProject(info);
  test.skip(project === 'desktop-chrome', 'Backgrounded-tab pattern is a mobile project case');
  const { fixture, db } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);

  // The workbook sits open (the backgrounded-tab pattern) while the
  // access token lapses underneath it.
  await page.goto(`${origin}/workbooks/${BOOKKEEPING_WORKBOOK_SLUG}`);
  await expireStoredAccessToken(page.context(), origin);

  const before = await storedWorkbookRow(db, fixture);
  const marker = `session-refresh-mobile-${Date.now()}`;
  const response = await page.evaluate(
    async ({ sectionId, ownerId, notes, expectedVersion }) => {
      const res = await fetch(`/api/workbooks/sections/${sectionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-workbook-owner': ownerId },
        body: JSON.stringify({
          answers: { notes, practice1: '', practice2: '', practice3: '', nextGoal: '' },
          reviewed: false,
          expectedVersion,
        }),
      });
      return res.status;
    },
    {
      sectionId: fixture.bookkeepingSectionId,
      ownerId: fixture.learner.id,
      notes: marker,
      expectedVersion: before?.version ?? 0,
    },
  );
  expect(response).toBe(200);
  const after = await storedWorkbookRow(db, fixture);
  expect(after?.answers?.notes).toBe(marker);
});

test('signed out: learning APIs answer 401 and pages redirect to /login', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture } = await loadFixture();
  await expectDeployedSha(page);

  const save = await workbookSave(page, fixture, 'must-not-save', 0);
  expect(save.status()).toBe(401);
  expect((await page.request.get(`${origin}/api/enrollments/me`)).status()).toBe(401);

  await page.goto(`${origin}/lms/dashboard`);
  expect(new URL(page.url()).pathname).toBe('/login');
});

test('dead refresh token: workbook save answers 401 SESSION_EXPIRED', async ({ page }, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture, db } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);
  await expireStoredSessionFully(page.context(), origin);

  const before = await storedWorkbookRow(db, fixture);
  const response = await workbookSave(page, fixture, 'must-not-save', before?.version ?? 0);
  expect(response.status()).toBe(401);
  const body = (await response.json()) as { code?: string };
  expect(body.code).toBe('SESSION_EXPIRED');
  const after = await storedWorkbookRow(db, fixture);
  expect(after?.answers?.notes).toBe(before?.answers?.notes);
});

test.skip('provider failure answers 503, never a login bounce', () => {
  // Cannot be exercised from the browser: the Supabase call happens
  // server-side and Playwright cannot stub the deployed server's
  // network. The classification (429/5xx/retryable fetch →
  // verification_unavailable → 503) is covered by the unit suites
  // tests/unit/auth/resolve-session.test.ts,
  // require-auth-semantics.test.ts, and with-auth-semantics.test.ts.
});

// --- In-spec provisioned users (tests 8–9 of the acceptance plan) ---

interface ProvisionedUser {
  id: string;
  email: string;
  password: string;
}

async function provisionUser(
  db: SupabaseClient,
  runId: string,
  label: string,
): Promise<ProvisionedUser> {
  const email = `qa-session-refresh-${runId}-${label}@qa.invalid`;
  const password = `Qa!${runId}-${label}-pass`;
  const created = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { qa_e2e: true, qa_run_id: runId, role: 'student' },
    user_metadata: { qa_e2e: true, qa_run_id: runId },
  });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  // Ensure a baseline student profile exists (the signup trigger may or
  // may not create one); individual tests adjust from here.
  await db
    .from('profiles')
    .upsert(
      { id, email, role: 'student', is_active: true },
      { onConflict: 'id', ignoreDuplicates: true },
    );
  return { id, email, password };
}

async function signInViaRest(
  context: BrowserContext,
  page: Page,
  user: ProvisionedUser,
) {
  const token = await page.request.post(`${database}/auth/v1/token?grant_type=password`, {
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      'Content-Type': 'application/json',
    },
    data: { email: user.email, password: user.password },
  });
  expect(token.status()).toBe(200);
  const session = (await token.json()) as {
    access_token: string;
    refresh_token: string;
    expires_at?: number;
    expires_in?: number;
  };
  await installSessionCookies(context, origin, database, session);
}

async function deleteUser(db: SupabaseClient, id: string) {
  await db.from('program_enrollments').delete().eq('user_id', id);
  await db.from('course_enrollments').delete().eq('user_id', id);

  const removed = await db.auth.admin.deleteUser(id);
  if (removed.error) throw removed.error;
  const profile = await db.from('profiles').select('id').eq('id', id).maybeSingle();
  if (profile.error || profile.data) throw Error('QA cleanup did not confirm profile cascade');
}

test('disabled account answers 403 (not 401) on the progress API', async ({ page }, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture, db } = await loadFixture();
  await expectDeployedSha(page);
  const created: string[] = [];
  try {
    // The profile-missing half of the acceptance plan (403 from a
    // withAuth route) is covered at the wrapper by
    // tests/unit/auth/with-auth-semantics.test.ts: lib/api/withAuth's
    // only route consumer lives on the admin origin, outside this
    // spec's LMS deployment fixture.
    const disabled = await provisionUser(db, fixture.runId, 'disabled');
    created.push(disabled.id);
    const deactivated = await db
      .from('profiles')
      .update({ is_active: false })
      .eq('id', disabled.id);
    expect(deactivated.error).toBeNull();
    await signInViaRest(page.context(), page, disabled);
    const progress = await page.request.get(
      `${origin}/api/learner/progress?courseId=${BOOKKEEPING_COURSE_ID}`,
    );
    expect(progress.status()).toBe(403);
  } finally {
    for (const id of created) await deleteUser(db, id);
  }
});

test('admission shapes: verified funding, verified self-pay, and course-only enrollment reach the dashboard; unpaid does not', async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  await expectProject(info);
  const { fixture, db } = await loadFixture();
  await expectDeployedSha(page);
  const now = new Date().toISOString();
  const accessFields = { access_status: 'active', access_granted_at: now };
  const shapes: Array<{
    label: string;
    admitted: boolean;
    programRow?: Record<string, unknown>;
    courseRow?: boolean;
  }> = [
    {
      label: 'wioa',
      admitted: true,
      programRow: {
        funding_source: 'wioa',
        funding_verified: true,
        // The shape the funding-verification write path now produces:
        // verification and approval recorded together.
        approved_at: now,
        approved_by: fixture.learner.id,
        payment_status: 'pending',
        ...accessFields,
      },
    },
    {
      label: 'wrg',
      admitted: true,
      programRow: {
        funding_source: 'wrg',
        funding_verified: true,
        approved_at: now,
        approved_by: fixture.learner.id,
        payment_status: 'pending',
        ...accessFields,
      },
    },
    {
      label: 'selfpay',
      admitted: true,
      programRow: {
        funding_source: 'self_pay',
        payment_status: 'paid',
        self_pay_application_verified_at: now,
        payment_reference: 'qa-session-refresh',
        ...accessFields,
      },
    },
    { label: 'courseonly', admitted: true, courseRow: true },
    {
      label: 'unpaid',
      admitted: false,
      programRow: { funding_source: 'self_pay', payment_status: 'pending' },
    },
  ];
  const created: string[] = [];
  try {
    for (const shape of shapes) {
      const user = await provisionUser(db, fixture.runId, shape.label);
      created.push(user.id);
      if (shape.programRow) {
        const inserted = await db.from('program_enrollments').insert({
          user_id: user.id,
          student_id: user.id,
          program_id: fixture.bookkeepingProgramId,
          program_slug: 'bookkeeping',
          status: 'active',
          enrollment_state: 'onboarding',
          source: 'qa-e2e',
          ...shape.programRow,
        });
        expect(inserted.error).toBeNull();
      }
      if (shape.courseRow) {
        const inserted = await db.from('course_enrollments').insert({
          user_id: user.id,
          course_id: BOOKKEEPING_COURSE_ID,
          status: 'active',
        });
        expect(inserted.error).toBeNull();
      }
      await page.context().clearCookies();
      await signInViaRest(page.context(), page, user);
      await page.goto(`${origin}/lms/dashboard`);
      const pathname = new URL(page.url()).pathname;
      if (shape.admitted) {
        expect(pathname, `${shape.label} should reach the dashboard`).toBe('/lms/dashboard');
      } else {
        expect(pathname, `${shape.label} should stop at access-pending`).toBe(
          '/lms/access-pending',
        );
      }
    }
  } finally {
    for (const id of created) await deleteUser(db, id);
  }
});

test('a pure student sign-in never lands on an admin host', async ({ page }, info) => {
  test.setTimeout(150_000);
  await expectProject(info);
  const { fixture } = await loadFixture();
  await expectDeployedSha(page);
  await signIn(page, fixture.learner.email, fixture.learner.password);
  const landed = new URL(page.url());
  expect(landed.origin).toBe(origin);
  expect(landed.hostname).not.toContain('admin');
});

test.skip('a student carrying a stray staff secondary role is not routed to admin', () => {
  // Audit item S3 is a data/role-routing question, not changed by this
  // fix: lib/auth/role-destinations resolves one destination by role
  // priority, so the outcome depends on the production role assignment
  // under test. It needs the data check the audit prescribes, not a
  // browser assertion baked in here.
});

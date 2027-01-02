import { createHash, randomUUID } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { appOrigin, peerOrigin } from './helpers/app-origins';
import { assertIsolatedDocumentTarget } from './helpers/apprentice-synthetic-documents';
import {
  assertQaCleanupSubject,
  planQaCleanup,
  type QaCleanupRow,
} from './helpers/application-snags-cleanup';

/**
 * APPLICATION SNAGS — nightly per-role synthetic acceptance (slice 3).
 *
 * Each role drives the REAL public application path with a fresh exact-run
 * `@qa.invalid` subject against the ISOLATED QA database (same secrets and
 * provisioning as e2e-desktop-chrome.yml), then the real approval /
 * onboarding / dashboard surfaces, and finally deletes every row the run
 * created — FK order, guard-checked (helpers/application-snags-cleanup.ts),
 * with a zero-residue assertion. A snag anywhere fails the test loudly;
 * nothing here retries a broken path into a pass or fabricates state.
 *
 * Known honest gaps this spec is DESIGNED to catch (red until fixed):
 * - Learner document upload (/api/learner/documents) currently lands in
 *   manual review (`pending_review`); the owner rule is documents
 *   auto-approve when present, so the requirements-verified assertion
 *   fails until learner uploads auto-approve like apprentice uploads do.
 * - Host-shop approval requires an authenticated staff decision on the submitted evidence.
 * - Fresh apprentice enrollment needs a payment/funding decision, so the
 *   enrolled leg (placement, documents, clock) uses the disposable
 *   provisioned apprentice identity, exactly like
 *   registered-apprenticeship-authenticated.spec.ts; the fresh-subject leg
 *   still proves the public barber application path end to end.
 *
 * Missing QA secrets: the affected role skips with a loud annotation
 * (never a silent pass). The nightly workflow treats any skip as failure.
 * A non-isolated database URL is a hard failure, never a skip: synthetic
 * subjects must never be created against production.
 */

const MARKETING = appOrigin('marketing');
const ADMIN = peerOrigin('admin');
const LMS = peerOrigin('lms');
const RUN_ID = process.env.QA_PORTAL_E2E_RUN_ID || process.env.GITHUB_RUN_ID || '';
const DB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || '';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
);

type Db = ReturnType<typeof createClient<any>>;

function db(): Db {
  return createClient(DB_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) as Db;
}

/** Returns missing secret names; empty means the role may run. */
function missingSecrets(extra: Record<string, string>): string[] {
  const required: Record<string, string> = {
    QA_PORTAL_E2E_RUN_ID: RUN_ID,
    NEXT_PUBLIC_SUPABASE_URL: DB_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    E2E_ADMIN_EMAIL: ADMIN_EMAIL,
    E2E_ADMIN_PASSWORD: ADMIN_PASSWORD,
    ...extra,
  };
  return Object.entries(required)
    .filter(([, value]) => !value)
    .map(([name]) => name);
}

function skipLoudly(role: string, missing: string[]): boolean {
  if (!missing.length) return false;
  const message =
    `SYNTHETIC ACCEPTANCE NOT RUN for ${role}: missing QA secret(s) ${missing.join(', ')}. ` +
    'This role is UNVERIFIED tonight — configure the isolated-QA secrets used by e2e-desktop-chrome.yml.';
  console.error(`::error::${message}`);
  test.info().annotations.push({ type: 'synthetic-acceptance-skipped', description: message });
  test.skip(true, message);
  return true;
}

function freshEmail(role: string): string {
  return assertQaCleanupSubject(`snags-${role}-${RUN_ID}-${randomUUID()}@qa.invalid`);
}

function assertIsolated(email: string) {
  // Throws (hard fail) unless: local app origin, exact isolated QA database
  // origin, exact-run id, @qa.invalid subject.
  assertIsolatedDocumentTarget({ appUrl: MARKETING, databaseUrl: DB_URL, email, runId: RUN_ID });
}

const isMissingTable = (error: any) =>
  error?.code === 'PGRST205' ||
  error?.code === '42P01' ||
  /could not find the table|relation .* does not exist/i.test(String(error?.message || ''));

// The isolated QA schema is a subset: a sweep column that does not exist
// there means that derived table cannot hold rows scoped to this subject
// in that shape. Tolerate it (logged), never silently: residue assertion
// still covers every table/column that does exist.
const isMissingColumn = (error: any) =>
  error?.code === '42703' ||
  error?.code === 'PGRST204' ||
  /column .* does not exist|could not find the .* column/i.test(String(error?.message || ''));

/** Tables swept by owner email / user id during cleanup + residue check. */
const EMAIL_SWEEPS: Array<[string, string]> = [
  ['workone_survey_responses', 'applicant_email'],
  ['documents', 'metadata->>normalized_email'],
  ['applications', 'email'],
  ['program_enrollments', 'email'],
  ['host_shop_applications', 'contact_email'],
  ['host_shop_applications', 'email'],
  ['barbershop_partner_applications', 'contact_email'],
  ['partner_applications', 'email'],
  ['program_holder_applications', 'email'],
  ['program_holders', 'contact_email'],
  ['partners', 'contact_email'],
  ['shops', 'email'],
  ['host_shops', 'email'],
  ['host_shops', 'owner_email'],
  ['shop_supervisors', 'email'],
  ['profiles', 'email'],
];
const USER_SWEEPS: Array<[string, string]> = [
  ['documents', 'user_id'],
  ['program_holder_documents', 'user_id'],
  ['onboarding_progress', 'user_id'],
  ['orientation_completions', 'user_id'],
  ['license_agreement_acceptances', 'user_id'],
  ['handbook_acknowledgments', 'user_id'],
  ['notifications', 'user_id'],
  ['course_enrollments', 'student_id'],
  ['program_enrollments', 'user_id'],
  ['apprentice_placements', 'student_id'],
  ['partner_users', 'user_id'],
  ['shop_staff', 'user_id'],
  ['apprentices', 'user_id'],
  ['profiles', 'id'],
];

/**
 * Tracks everything one fresh QA subject created and deletes it all.
 * Only rows owned by the subject email, or registered by exact id while
 * created under the subject, can enter the plan (guard-enforced).
 */
class QaSubject {
  readonly email: string;
  userIds = new Set<string>();
  private rows: QaCleanupRow[] = [];
  private documentOwners = new Set<string>();

  constructor(email: string) {
    this.email = assertQaCleanupSubject(email);
  }

  register(table: string, id: string | null | undefined, ownerEmail?: string | null) {
    if (id) this.rows.push({ table, id, ownerEmail: ownerEmail ?? null, registeredById: true });
  }

  registerApprenticeDocument(id: string, userId: string) {
    this.register('documents', id);
    this.documentOwners.add(userId);
  }

  private async sweep(client: Db, verifyPlan?: QaCleanupRow[]): Promise<QaCleanupRow[]> {
    // A registered ID is evidence of creation, not evidence it survived deletion.
    const found: QaCleanupRow[] = verifyPlan ? [] : [...this.rows];
    for (const row of verifyPlan ?? []) {
      const { data, error } = await client.from(row.table).select('id').eq('id', row.id).maybeSingle();
      if (error) throw new Error(`Cleanup verification ${row.table}/${row.id} failed: ${error.message}`);
      if (data) found.push(row);
    }
    const collect = async (table: string, column: string, value: string, ownerEmail: string | null) => {
      const { data, error } = await client.from(table).select('id').eq(column, value).limit(50);
      if (error) {
        if (isMissingTable(error) || isMissingColumn(error)) {
          console.warn(`[synthetic-cleanup] sweep skipped ${table}.${column}: ${error.message}`);
          return;
        }
        throw new Error(`Cleanup sweep ${table}.${column} failed: ${error.message}`);
      }
      for (const row of data ?? []) {
        found.push({ table, id: row.id, ownerEmail, registeredById: true });
      }
    };
    for (const [table, column] of EMAIL_SWEEPS) await collect(table, column, this.email, this.email);
    // application_intake carries the email inside its jsonb payload.
    const intake = await client
      .from('application_intake')
      .select('id')
      .eq('payload->>email', this.email)
      .limit(50);
    if (intake.error && !isMissingTable(intake.error)) {
      throw new Error(`Cleanup sweep application_intake failed: ${intake.error.message}`);
    }
    for (const row of intake.data ?? []) {
      found.push({ table: 'application_intake', id: row.id, ownerEmail: this.email, registeredById: true });
    }
    for (const userId of this.userIds) {
      for (const [table, column] of USER_SWEEPS) await collect(table, column, userId, null);
    }
    // Children of this subject's enrollments / holder / partners.
    const childOf = async (parentTable: string, childTable: string, fk: string) => {
      const parentIds = [...new Set(found.filter((r) => r.table === parentTable).map((r) => r.id))];
      for (const parentId of parentIds) await collect(childTable, fk, parentId, null);
    };
    await childOf('program_enrollments', 'enrollment_requirements', 'enrollment_id');
    await childOf('program_enrollments', 'program_holder_students', 'enrollment_id');
    await childOf('program_holders', 'program_holder_programs', 'program_holder_id');
    await childOf('program_holders', 'program_holder_students', 'program_holder_id');
    await childOf('partners', 'partner_users', 'partner_id');
    await childOf('partners', 'partner_documents', 'partner_id');
    await childOf('partners', 'partner_program_access', 'partner_id');
    await childOf('partners', 'host_shop_partnerships', 'partner_id');
    for (const application of found.filter(row => row.table === 'host_shop_applications')) {
      await collect('review_queue', 'subject_id', application.id, null);
      await collect('staff_notifications', 'metadata->>application_id', application.id, null);
    }
    await childOf('shops', 'shop_staff', 'shop_id');
    await childOf('shops', 'shop_supervisors', 'shop_id');
    return found;
  }

  /** Delete storage + rows (FK order) + Auth users, then assert zero residue. */
  async cleanup(client: Db) {
    // Approval can fail after Auth creation but before any profile or
    // application contains the user ID. Match only this run's exact address.
    if (!this.userIds.size) {
      const perPage = 100;
      for (let page = 1; ; page++) {
        const { data, error } = await client.auth.admin.listUsers({ page, perPage });
        if (error) throw new Error('Could not check isolated Auth for a partial account');
        const users: { id: string; email?: string }[] = data.users;
        const match = users.find(user => user.email?.toLowerCase() === this.email);
        if (match) {
          this.userIds.add(match.id);
          break;
        }
        if (data.users.length < perPage) break;
      }
    }
    for (const userId of this.userIds) {
      const auth = await client.auth.admin.getUserById(userId);
      if (auth.error || auth.data.user?.email?.toLowerCase() !== this.email) {
        throw new Error('Cleanup identity did not match the synthetic subject');
      }
    }
    const plan = planQaCleanup(await this.sweep(client), this.email);
    const ids = (table: string) => plan.filter(row => row.table === table).map(row => row.id);
    const storage = new Set<string>();
    // Host intake stores its five uploads in license_info, outside documents.
    // Match both the owner and the exact generated object name before removal.
    if (ids('host_shop_applications').length) {
      const { data, error } = await client.from('host_shop_applications')
        .select('license_info').in('id', ids('host_shop_applications')).eq('email', this.email);
      if (error) throw new Error(`Host document lookup failed: ${error.message}`);
      const suffix = '-' + this.email.replace(/[^a-z0-9]/gi, '_') + '.png';
      for (const { license_info: info } of data ?? []) {
        for (const path of [info.shopLicenseDocument, info.liabilityInsuranceDocument,
          info.supervisor?.licenseDocument, info.workersCompDocument, info.einDocument]) {
          if (typeof path !== 'string' || !path.endsWith(suffix) ||
              !/^host-shop-(license|insurance-coi|supervisor-license|workers-comp|ein)-documents\/\d+(?:-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?$/.test(path.slice(0, -suffix.length))) {
            throw new Error('Refusing to remove an unverified host-shop upload');
          }
          storage.add(path);
        }
      }
    }
    // Staged ID photos exist before Auth provisioning. Resolve storage from
    // the exact cleanup plan and independently require a subject-owned path.
    for (const table of ['documents', 'program_holder_documents']) {
      const documentIds = ids(table);
      if (!documentIds.length) continue;
      const fields = table === 'documents' ? 'storage_path,file_path,metadata' : 'file_url,storage_bucket';
      const { data, error } = await client.from(table).select(fields).in('id', documentIds)
        .overrideTypes<Array<{
          storage_path?: string | null;
          file_path?: string | null;
          metadata?: { storage_path?: string; program_slug?: string } | null;
          file_url?: string | null;
          storage_bucket?: string | null;
        }>, { merge: false }>();
      if (error) throw new Error(`Cleanup storage sweep ${table} failed: ${error.message}`);
      for (const row of data ?? []) {
        const path = row.storage_path || row.file_path || row.metadata?.storage_path || row.file_url;
        if (!path) continue;
        const key = createHash('sha256').update(this.email + '|' + row.metadata?.program_slug).digest('hex').slice(0, 24);
        const allowed = [
          ...[...this.userIds, ...this.documentOwners].map(id => id + '/'),
          ...ids('program_holders').map(id => 'program-holders/' + id + '/'),
          ...ids('applications').map(id => 'applications/' + id + '/identity/'),
          'pending-applications/' + key + '/identity/',
        ];
        if (typeof path !== 'string' || path.includes('..') || !allowed.some(prefix => path.startsWith(prefix)) ||
            (row.storage_bucket && row.storage_bucket !== 'documents')) {
          throw new Error('Refusing storage cleanup outside the synthetic subject');
        }
        storage.add(path);
      }
    }
    if (storage.size) {
      const { error } = await client.storage.from('documents').remove([...storage]);
      if (error) throw new Error(`Cleanup storage failed: ${error.message}`);
    }

    for (const row of plan) {
      const { error } = await client.from(row.table).delete().eq('id', row.id);
      if (error && !isMissingTable(error)) {
        throw new Error(`Cleanup delete ${row.table}/${row.id} failed: ${error.message}`);
      }
    }
    for (const userId of this.userIds) {
      const { data, error: authError } = await client.auth.admin.getUserById(userId);
      if (authError && authError.status !== 404) throw authError;
      const authEmail = data?.user?.email?.toLowerCase();
      if (authEmail && authEmail !== this.email) {
        throw new Error(`Refusing to delete Auth user ${userId}: email is not the QA subject`);
      }
      if (data?.user) {
        const { error } = await client.auth.admin.deleteUser(userId);
        if (error) throw new Error(`Cleanup Auth delete ${userId} failed: ${error.message}`);
        const after = await client.auth.admin.getUserById(userId);
        if (after.data.user || after.error?.status !== 404) throw new Error('Auth cleanup could not be verified');
      }
    }
    const residue = planQaCleanup(await this.sweep(client, plan), this.email);
    expect(
      residue,
      `Zero-residue cleanup failed for ${this.email}: ${residue.map((r) => `${r.table}/${r.id}`).join(', ')}`,
    ).toEqual([]);
  }
}

async function login(page: Page, origin: string, email: string, password: string) {
  await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' });
  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  await expect(emailInput).toBeEnabled({ timeout: 30_000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60_000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
}

async function adminPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await login(page, ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD);
  return page;
}

/** Find the Auth user approval created for the subject and give it a password. */
async function claimSubjectAccount(client: Db, subject: QaSubject): Promise<string> {
  const { data: profile, error } = await client
    .from('profiles')
    .select('id,email')
    .eq('email', subject.email)
    .maybeSingle();
  expect(error, `Profile lookup for ${subject.email} failed`).toBeFalsy();
  expect(profile?.id, `Approval created no profile/user for ${subject.email}`).toBeTruthy();
  const { data: auth } = await client.auth.admin.getUserById(profile.id);
  expect(auth?.user?.email?.toLowerCase(), 'Auth email must be the QA subject').toBe(subject.email);
  subject.userIds.add(profile.id);
  const password = `Qa!${randomUUID()}`;
  const { error: updateError } = await client.auth.admin.updateUserById(profile.id, {
    password,
    email_confirm: true,
  });
  expect(updateError, 'Setting the disposable QA password failed').toBeFalsy();
  return password;
}

/** Drive the real student intake form (same path as application-flow.spec.ts). */
async function submitStudentApplication(
  page: Page,
  email: string,
  program: string,
  funding: 'wioa' | 'wrg' | 'not_sure',
): Promise<{ id: string; status: string }> {
  await page.goto(`${MARKETING}/apply/student/form?intent=inquiry`);
  await page.getByRole('textbox', { name: 'First Name', exact: true }).fill('Synthetic');
  await page.getByRole('textbox', { name: 'Last Name', exact: true }).fill('Acceptance');
  await page.getByLabel('Date of Birth', { exact: true }).fill('1990-01-01');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('317-555-1234');
  await page.getByRole('textbox', { name: 'Street Address', exact: true }).fill('100 QA Test Way');
  await page.getByRole('textbox', { name: 'City', exact: true }).fill('Indianapolis');
  await page.getByRole('textbox', { name: 'State', exact: true }).fill('IN');
  await page.getByRole('textbox', { name: 'ZIP Code', exact: true }).fill('46201');
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await page.getByLabel(/Program of Interest/).selectOption(program);
  await next.click();
  await page.getByLabel(/How do you plan to pay/).selectOption(funding);
  const requiresWorkOne = funding === 'wioa' || funding === 'wrg';
  if (requiresWorkOne) {
    await page.getByLabel('WorkOne Status', { exact: true }).selectOption('approved');
    await page
      .getByRole('checkbox', { name: /I have scheduled the WorkOne intake/ })
      .check();
  }
  await next.click();
  await next.click();
  await expect(page.getByRole('heading', { name: 'Identity verification' })).toBeVisible();
  await page.getByLabel('Social Security Number or ITIN', { exact: true }).fill('000-01-0001');
  await page.getByLabel('Government-Issued ID Type *', { exact: true }).selectOption('drivers_license');
  await page.getByLabel('Issuing State', { exact: true }).fill('IN');
  await page.getByLabel('ID Expiration Date', { exact: true }).fill('2099-01-01');
  for (const [label, name] of [
    ['ID Front *', 'front'],
    ['ID Back *', 'back'],
    ['Current Selfie *', 'selfie'],
  ] as const) {
    await page
      .getByLabel(label, { exact: true })
      .setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: PNG });
  }
  await next.click();
  await expect(page.getByRole('heading', { name: 'Review and certify' })).toBeVisible();
  await page.getByRole('checkbox', { name: /I certify that the information provided is accurate/ }).check();
  const submit = page.getByRole('button', {
    name: requiresWorkOne ? 'Submit Application for Review' : 'Submit Intake Application',
    exact: true,
  });
  await expect(submit).toBeVisible();
  await expect(submit).toBeEnabled();
  const [receipt] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/applications' &&
        response.request().method() === 'POST',
    ),
    submit.click(),
  ]);
  const result = await receipt.json().catch(() => ({}));
  expect(
    receipt.ok(),
    `Application submit for ${program} returned HTTP ${receipt.status()}: ${result.error || 'no detail'}`,
  ).toBe(true);
  expect(result.id, 'Application receipt has no id').toBeTruthy();
  return { id: result.id, status: result.applicationStatus || result.status || '' };
}

test.describe('Application snags synthetic acceptance', () => {
  // Independent subjects must all report results even if an earlier role fails.
  test.describe.configure({ timeout: 300_000, mode: 'default' });

  test('learner: apply → enroll → document auto-approve → requirements verified → orientation → own dashboard only', async ({
    page,
    browser,
  }) => {
    if (skipLoudly('learner', missingSecrets({}))) return;
    const subject = new QaSubject(freshEmail('learner'));
    assertIsolated(subject.email);
    const client = db();
    try {
      const application = await submitStudentApplication(page, subject.email, 'hvac-technician', 'wioa');
      subject.register('applications', application.id, subject.email);

      expect(application.status).toBe('pending_admin_review');
      const packet = await page.request.post(`${MARKETING}/api/workone/handoff`, {
        data: { reference: application.id },
      });
      expect(packet.status(), 'WorkOne program sheet preparation failed').toBe(200);
      expect(await packet.json()).toMatchObject({ required: true, packetPrepared: true, sent: false });
      const admin = await adminPage(browser);
      const confirm = await admin.request.post(
        `${ADMIN}/api/admin/applications/${application.id}/confirm-workone`,
        { data: { workone_approval_ref: `QA-SYNTHETIC-${RUN_ID}` }, failOnStatusCode: false },
      );
      expect(confirm.ok(), `WorkOne confirm failed HTTP ${confirm.status()}: ${await confirm.text()}`).toBe(true);
      const approve = await admin.request.post(
        `${ADMIN}/api/admin/applications/${application.id}/approve`,
        { data: {}, failOnStatusCode: false },
      );
      const approveBody = await approve.json().catch(() => ({}));
      expect(
        approve.ok(),
        `Admin approval failed: HTTP ${approve.status()} ${approveBody.error ?? ''}`,
      ).toBe(true);

      const password = await claimSubjectAccount(client, subject);
      const userId = [...subject.userIds][0];
      const { data: enrollments, error: enrollmentError } = await client
        .from('program_enrollments')
        .select('id,user_id,email,status,program_slug,enrollment_state,funding_verified,access_granted_at')
        .eq('user_id', userId);
      expect(enrollmentError).toBeFalsy();
      expect(enrollments?.length, 'Learner must have exactly their own enrollment').toBe(1);
      const enrollment = enrollments![0];
      expect(approveBody).toMatchObject({ user_id: userId, enrollment_id: enrollment.id });
      subject.register('program_enrollments', enrollment.id, subject.email);
      expect(enrollment).toMatchObject({
        enrollment_state: 'pending_funding_verification',
        funding_verified: false,
        access_granted_at: null,
      });

      const learner = await (await browser.newContext()).newPage();
      await login(learner, LMS, subject.email, password);

      // Document upload must auto-approve and verify the requirement.
      const { data: requirements, error: reqError } = await client
        .from('enrollment_requirements')
        .select('id,enrollment_id,status,requirement_type')
        .eq('enrollment_id', enrollment.id);
      expect(reqError).toBeFalsy();
      expect(
        requirements?.length,
        'Enrollment created no requirement rows (materialize trigger snag)',
      ).toBeGreaterThan(0);
      const uploadable = requirements!.find((r: any) =>
        ['government_id', 'identity', 'proof_of_address', 'proof_of_age'].includes(r.requirement_type),
      );
      expect(uploadable, 'No uploadable identity requirement materialized').toBeTruthy();
      const upload = await learner.request.post(`${LMS}/api/learner/documents`, {
        multipart: {
          requirement_id: uploadable.id,
          file: { name: 'qa-synthetic-id.png', mimeType: 'image/png', buffer: PNG },
        },
        failOnStatusCode: false,
      });
      expect(upload.ok(), `Learner document upload HTTP ${upload.status()}: ${await upload.text()}`).toBe(true);
      await expect
        .poll(
          async () => {
            const { data } = await client
              .from('enrollment_requirements')
              .select('status')
              .eq('id', uploadable.id)
              .maybeSingle();
            return data?.status;
          },
          {
            timeout: 30_000,
            message:
              'Uploaded learner document did not auto-approve: requirement never reached verified ' +
              '(owner rule: documents auto-approve when present)',
          },
        )
        .toBe('verified');

      const orientation = await learner.request.post(`${LMS}/api/onboarding/complete-step`, {
        data: { step: 'orientation' },
        failOnStatusCode: false,
      });
      expect(orientation.ok(), `Orientation step HTTP ${orientation.status()}`).toBe(true);
      const { data: progress } = await client
        .from('onboarding_progress')
        .select('orientation_completed')
        .eq('user_id', userId)
        .maybeSingle();
      expect(progress?.orientation_completed, 'Orientation did not persist').toBe(true);

      // Only the exact disposable application gets the distinct staff decision.
      // The real admission gate must reject access before verification.
      await learner.goto(`${LMS}/lms/dashboard`, { waitUntil: 'domcontentloaded' });
      await expect(learner).toHaveURL(/\/lms\/access-pending(?:[/?#]|$)/);
      await admin.goto(`${ADMIN}/funding-verification`, { waitUntil: 'domcontentloaded' });
      const row = admin.getByRole('row').filter({
        has: admin.getByText(subject.email, { exact: true }),
      });
      await expect(row).toHaveCount(1);
      await row.getByRole('button', { name: 'Verify', exact: true }).click();
      await expect.poll(async () => {
        const { data, error } = await client.from('program_enrollments')
          .select('funding_verified,approved_by,approved_at,access_status,access_granted_at')
          .eq('id', enrollment.id).eq('user_id', userId).single();
        if (error) throw error;
        return data;
      }, { timeout: 30_000 }).toMatchObject({
        funding_verified: true, approved_by: expect.any(String), approved_at: expect.any(String),
        access_status: 'active', access_granted_at: expect.any(String),
      });
      await learner.goto(`${LMS}/lms/dashboard`, { waitUntil: 'domcontentloaded' });
      await expect(learner.getByText('My Dashboard', { exact: true }).first()).toBeVisible({
        timeout: 60_000,
      });
      const bodyText = await learner.locator('body').innerText();
      expect(bodyText, 'Dashboard leaked another QA identity').not.toContain('@qa.invalid');
    } finally {
      await subject.cleanup(client);
    }
  });

  test('apprentice: apply → placement → document auto-approve → clock in/out → own dashboard only', async ({
    page,
    browser,
  }) => {
    const apprenticeEmail = process.env.E2E_APPRENTICE_EMAIL || '';
    const apprenticePassword = process.env.E2E_APPRENTICE_PASSWORD || '';
    if (
      skipLoudly(
        'apprentice',
        missingSecrets({
          E2E_APPRENTICE_EMAIL: apprenticeEmail,
          E2E_APPRENTICE_PASSWORD: apprenticePassword,
        }),
      )
    )
      return;
    const subject = new QaSubject(freshEmail('apprentice'));
    assertIsolated(subject.email);
    const client = db();
    try {
      // Fresh public application leg (barber apprenticeship).
      const application = await submitStudentApplication(
        page,
        subject.email,
        'barber-apprenticeship',
        'not_sure',
      );
      subject.register('applications', application.id, subject.email);

      // Enrolled leg: disposable provisioned apprentice (placement exists).
      const { data: profile } = await client
        .from('profiles')
        .select('id,email')
        .eq('email', apprenticeEmail.toLowerCase())
        .maybeSingle();
      expect(profile?.id, 'Provisioned apprentice profile missing').toBeTruthy();
      const { data: placements } = await client
        .from('apprentice_placements')
        .select('id,student_id,status,shop_id')
        .eq('student_id', profile.id)
        .eq('status', 'active');
      expect(placements?.length, 'Provisioned apprentice has no active placement').toBeGreaterThan(0);

      const apprentice = await (await browser.newContext()).newPage();
      await login(apprentice, LMS, apprenticeEmail, apprenticePassword);
      await apprentice.goto(`${LMS}/apprentice`, { waitUntil: 'domcontentloaded' });
      expect(apprentice.url()).not.toContain('/unauthorized');

      // Document auto-approve (apprentice route writes approved evidence).
      const docsResponse = await apprentice.request.get(
        `${LMS}/api/apprentice/documents?program=barber-apprenticeship`,
        { failOnStatusCode: false },
      );
      expect(docsResponse.status(), 'Apprentice documents contract failed').toBe(200);
      const docs = await docsResponse.json();
      const govId = docs.documentTypes?.find((d: any) => d.document_type === 'government_id');
      expect(govId?.id, 'Government ID document type missing').toBeTruthy();
      const already = (docs.uploadedDocuments ?? []).find(
        (d: any) => d.document_type === 'government_id' && d.status === 'approved',
      );
      if (!already) {
        const upload = await apprentice.request.post(`${LMS}/api/apprentice/documents`, {
          multipart: {
            documentTypeId: govId.id,
            programSlug: 'barber-apprenticeship',
            file: { name: 'qa-synthetic-government-id.png', mimeType: 'image/png', buffer: PNG },
          },
          failOnStatusCode: false,
        });
        const uploaded = await upload.json().catch(() => ({}));
        expect(upload.ok(), `Apprentice document upload HTTP ${upload.status()}`).toBe(true);
        expect(uploaded.document?.status, 'Apprentice document was not auto-approved').toBe('approved');
        // Registered for deletion: only the row this run created.
        subject.registerApprenticeDocument(uploaded.document.id, profile.id);
      }

      // Clock in/out at the assigned site (context provisions/returns it).
      const contextResponse = await apprentice.request.get(`${LMS}/api/timeclock/context`, {
        failOnStatusCode: false,
      });
      expect(contextResponse.status(), 'Timeclock context failed').toBe(200);
      const context = await contextResponse.json();
      expect(context.userId).toBe(profile.id);
      const site = context.allowedSites?.find((candidate: { shopId: string }) =>
        placements?.some(placement => placement.shop_id === candidate.shopId),
      );
      expect(site?.id, 'No assigned timeclock site for the placed apprentice').toBeTruthy();
      expect(context.canClock, context.configurationMessage ?? 'Clock unavailable').toBe(true);
      const clock = (action: 'clock_in' | 'clock_out', entryId?: string) =>
        apprentice.request.post(`${LMS}/api/timeclock/action`, {
          data: { action, site_id: site.id, lat: site.lat, lng: site.lng, progress_entry_id: entryId },
          failOnStatusCode: false,
        });
      const clockIn = await clock('clock_in');
      expect(clockIn.ok(), `Clock-in HTTP ${clockIn.status()}: ${await clockIn.text()}`).toBe(true);
      const shiftId = (await clockIn.json()).progress_entry_id;
      expect(shiftId, 'Clock-in created no active shift').toBeTruthy();
      // The provisioned apprentice owns this shift, not the public applicant.
      // Its fixture teardown verifies and removes the exact run's clock data.
      const afterIn = await (await apprentice.request.get(`${LMS}/api/timeclock/context`)).json();
      expect(afterIn.activeShift).toMatchObject({ entryId: shiftId, siteId: site.id });
      const clockOut = await clock('clock_out', shiftId);
      expect(clockOut.ok(), `Clock-out HTTP ${clockOut.status()}: ${await clockOut.text()}`).toBe(true);
      const afterOut = await (await apprentice.request.get(`${LMS}/api/timeclock/context`)).json();
      expect(afterOut.activeShift).toBeNull();
      expect(afterOut.recentShifts).toContainEqual(expect.objectContaining({
        id: shiftId, site_id: site.id, clock_out_at: expect.any(String),
      }));
    } finally {
      await subject.cleanup(client);
    }
  });

  test('host shop: apply → approve → user linked → dashboard', async ({ browser, request }) => {
    if (skipLoudly('host shop', missingSecrets({}))) return;
    const subject = new QaSubject(freshEmail('host-shop'));
    assertIsolated(subject.email);
    const client = db();
    const businessName = `[QA E2E] Synthetic Host Shop ${RUN_ID}-${randomUUID().slice(0, 8)}`;
    try {
      const file = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG });
      const apply = await request.post(`${MARKETING}/api/host-shop/apply-multipart`, {
        multipart: {
          legalBusinessName: businessName,
          ownerName: 'Synthetic Owner',
          contactName: 'Synthetic Owner',
          email: subject.email,
          phone: '317-555-1234',
          address1: '100 QA Test Way',
          city: 'Indianapolis',
          state: 'Indiana',
          zip: '46201',
          licenseNumber: 'QA-SYNTHETIC-LICENSE',
          supervisorName: 'Synthetic Supervisor',
          supervisorLicenseNumber: 'QA-SYNTHETIC-SUPERVISOR',
          supervisorYearsLicensed: '10',
          workersCompStatus: 'covered',
          compensationModel: 'hourly',
          numberOfEmployees: '3',
          canSuperviseAndVerify: 'yes',
          hasInsurance: 'yes',
          signerName: 'Synthetic Owner',
          signerTitle: 'Owner',
          programs: 'barber',
          industryType: 'barbershop',
          shopLicense: file('shop-license.png'),
          insurance: file('insurance.png'),
          supervisorLicense: file('supervisor-license.png'),
          workersComp: file('workers-comp.png'),
          ein: file('ein.png'),
          signatureAcknowledged: 'yes',
          mouAcknowledged: 'yes',
          consentAcknowledged: 'yes',
        },
        failOnStatusCode: false,
      });
      const applied = await apply.json().catch(() => ({}));
      expect(apply.ok(), `Host-shop apply HTTP ${apply.status()}: ${applied.error || ''}`).toBe(true);
      subject.register('host_shop_applications', applied.applicationId, subject.email);

      expect(applied).toMatchObject({ portalProvisioned: true, notificationStatus: 'suppressed' });
      const { data: partner } = await client.from('partners')
        .select('id,approval_status,verification_status').eq('contact_email', subject.email)
        .eq('partner_application_id', applied.applicationId).single();
      expect(partner).toMatchObject({
        id: applied.partnerId, approval_status: 'pending', verification_status: 'ready_for_review',
      });
      if (!partner) throw new Error('Missing provisional Host Shop');
      subject.register('partners', partner.id, subject.email);
      const { data: queue } = await client.from('review_queue').select('id')
        .eq('subject_id', applied.applicationId).eq('queue_type', 'host_shop_review').eq('status', 'open').single();
      if (!queue) throw new Error('Missing open review for this Host Shop');
      const url = `${ADMIN}/api/admin/review-queue/host-shop`;
      const data = { queue_item_id: queue.id, action: 'approve', evidence_checked: true };
      const denied = await request.post(url, { data, maxRedirects: 0 });
      expect([401, 403]).toContain(denied.status());
      const admin = await adminPage(browser);
      const unchecked = await admin.request.post(url, { data: { ...data, evidence_checked: false } });
      expect(unchecked.status()).toBe(400);
      const pending = await client.from('review_queue').select('status,resolved_by').eq('id', queue.id).single();
      expect(pending.error).toBeNull();
      expect(pending.data).toEqual({ status: 'open', resolved_by: null });
      const approve = await admin.request.post(url, { data });
      const decision = await approve.json().catch(() => ({}));
      expect(approve.ok(), `Host Shop review HTTP ${approve.status()}: ${decision.error || ''}`).toBe(true);
      expect(decision.applicationId).toBe(applied.applicationId);
      const { data: reviewer } = await client.from('profiles').select('id').eq('email', ADMIN_EMAIL).single();
      if (!reviewer) throw new Error('Missing QA staff profile');
      const { data: reviewed } = await client.from('host_shop_applications').select('status,approved_by')
        .eq('id', applied.applicationId).single();
      expect(reviewed).toEqual({ status: 'approved', approved_by: reviewer.id });
      const { data: resolved } = await client.from('review_queue').select('status,resolved_by').eq('id', queue.id).single();
      expect(resolved).toEqual({ status: 'resolved', resolved_by: reviewer.id });
      const { data: approved } = await client.from('partners').select('approval_status,account_status,approved_by')
        .eq('id', partner.id).single();
      expect(approved).toEqual({ approval_status: 'approved', account_status: 'active', approved_by: reviewer.id });
      async function decisionRows() {
        const results = await Promise.all([
          client.from('review_queue').select('id,status,resolved_by,resolved_at,updated_at').eq('subject_id', applied.applicationId).single(),
          client.from('host_shop_applications').select('id,status,approved_by,approved_at,updated_at').eq('id', applied.applicationId).single(),
          client.from('partners').select('id,account_status,approval_status,approved_by,approved_at,updated_at').eq('partner_application_id', applied.applicationId).single(),
          client.from('host_shop_partnerships').select('id,status,updated_at').eq('application_id', applied.applicationId).single(),
        ]);
        for (const result of results) expect(result.error).toBeNull();
        return results.map(result => result.data);
      }
      const beforeRetry = await decisionRows();
      const retry = await admin.request.post(url, { data });
      expect(retry.status()).toBe(200);
      expect(await retry.json()).toEqual(decision);
      expect(await decisionRows()).toEqual(beforeRetry);
      const hostPassword = await claimSubjectAccount(client, subject);
      const { data: links } = await client
        .from('partner_users')
        .select('id,partner_id,user_id,status')
        .eq('partner_id', partner.id);
      expect(
        links?.length,
        'Approved host shop has no linked user (partner_users empty)',
      ).toBeGreaterThan(0);
      for (const link of links ?? []) {
        subject.register('partner_users', link.id);
        expect(subject.userIds.has(link.user_id)).toBe(true);
        expect(link.status).toBe('active');
      }

      // Dashboard leg: disposable provisioned host-shop identity.
      const host = await (await browser.newContext()).newPage();
      await login(host, LMS, subject.email, hostPassword);
      await host.goto(`${LMS}/host-shop/dashboard`, { waitUntil: 'domcontentloaded' });
      expect(host.url(), 'Host-shop dashboard redirected away').toContain('/host-shop/dashboard');
      await expect(host.locator('body')).toContainText(businessName);
    } finally {
      await subject.cleanup(client);
    }
  });

  test('program holder: apply → approve → MOU → documents → dashboard own students only', async ({
    browser,
    request,
  }) => {
    if (skipLoudly('program holder', missingSecrets({}))) return;
    const subject = new QaSubject(freshEmail('program-holder'));
    assertIsolated(subject.email);
    const client = db();
    const orgName = `[QA E2E] Synthetic Holder ${RUN_ID}-${randomUUID().slice(0, 8)}`;
    try {
      const apply = await request.post(`${MARKETING}/api/program-holder/apply`, {
        data: {
          organizationName: orgName,
          contactName: 'Synthetic Holder',
          email: subject.email,
          phone: '317-555-1234',
          programTypes: ['Technology'],
          requestedProgramSlugs: ['hvac-technician'],
          notes: 'Nightly synthetic acceptance; disposable QA subject.',
        },
        failOnStatusCode: false,
      });
      const applied = await apply.json().catch(() => ({}));
      expect(apply.ok(), `Program-holder apply HTTP ${apply.status()}: ${applied.error || ''}`).toBe(true);

      // Intake must project to a reviewable application row.
      let application: any = null;
      await expect
        .poll(
          async () => {
            const { data } = await client
              .from('program_holder_applications')
              .select('id,email,status')
              .eq('email', subject.email)
              .maybeSingle();
            application = data;
            return data?.id || null;
          },
          {
            timeout: 60_000,
            message: 'Program-holder intake never projected to program_holder_applications',
          },
        )
        .toBeTruthy();
      subject.register('program_holder_applications', application.id, subject.email);

      const admin = await adminPage(browser);
      const approve = await admin.request.post(
        `${ADMIN}/api/program-holder/applications/${application.id}/approve`,
        { data: {}, failOnStatusCode: false },
      );
      const receipt = await approve.json().catch(() => ({}));
      expect(approve.ok(), `Holder approve HTTP ${approve.status()}: ${receipt.error || ''}`).toBe(true);
      expect(receipt).toMatchObject({
        success: true, applicationId: application.id, emailStatus: 'suppressed',
        mouSigned: false, quickbooksContractor: { linked: false },
      });

      const password = await claimSubjectAccount(client, subject);
      expect(subject.userIds.has(receipt.userId)).toBe(true);
      const { data: holder, error: holderError } = await client
        .from('program_holders')
        .select('id,user_id,contact_email,status,mou_signed,mou_status,primary_program_id')
        .eq('contact_email', subject.email)
        .single();
      expect(holderError).toBeNull();
      expect(holder).toMatchObject({
        id: receipt.programHolderId, user_id: receipt.userId,
        status: 'approved_pending_mou', mou_signed: false, mou_status: 'pending_signature',
      });
      subject.register('program_holders', holder.id, subject.email);
      const [approved, profile, assignment, program] = await Promise.all([
        client.from('program_holder_applications').select('status,user_id').eq('id', application.id).single(),
        client.from('profiles').select('tenant_id,program_holder_id,role').eq('id', receipt.userId).single(),
        client.from('program_holder_programs').select('program_id,program_slug,status,is_primary')
          .eq('program_holder_id', holder.id).single(),
        client.from('programs').select('id,tenant_id').eq('slug', 'hvac-technician').single(),
      ]);
      for (const result of [approved, profile, assignment, program]) expect(result.error).toBeNull();
      expect(approved.data).toMatchObject({ status: 'approved', user_id: receipt.userId });
      expect(program.data?.tenant_id).toBeTruthy();
      expect(profile.data).toMatchObject({
        role: 'program_holder', program_holder_id: holder.id, tenant_id: program.data?.tenant_id,
      });
      expect(assignment.data).toMatchObject({
        program_slug: 'hvac-technician', program_id: program.data?.id, status: 'active', is_primary: true,
      });
      expect(holder.primary_program_id).toBe(program.data?.id);

      const holderPage = await (await browser.newContext()).newPage();
      await login(holderPage, LMS, subject.email, password);

      // Sign the MOU through the real signature block.
      await holderPage.goto(`${LMS}/program-holder/sign-mou`, { waitUntil: 'domcontentloaded' });
      await holderPage.getByLabel('Full legal name', { exact: true }).fill('Synthetic Holder');
      await holderPage.getByLabel('Typed signature', { exact: true }).fill('Synthetic Holder');
      await holderPage
        .getByRole('checkbox', { name: /I have read and understand this agreement/ })
        .check();
      await holderPage
        .getByRole('button', { name: 'Sign Program Holder MOU & Continue' })
        .click();
      await expect
        .poll(
          async () => {
            const { data } = await client
              .from('program_holders')
              .select('mou_signed,mou_status,mou_holder_signed_at')
              .eq('id', holder.id)
              .maybeSingle();
            return Boolean(data?.mou_signed || data?.mou_holder_signed_at);
          },
          { timeout: 30_000, message: 'MOU signature never persisted on the holder record' },
        )
        .toBe(true);

      // Required document upload through the holder documents API.
      const upload = await holderPage.request.post(`${LMS}/api/program-holder/documents`, {
        multipart: {
          documentType: 'government_id',
          file: { name: 'qa-synthetic-holder-id.png', mimeType: 'image/png', buffer: PNG },
        },
        failOnStatusCode: false,
      });
      const uploaded = await upload.json().catch(() => ({}));
      expect(upload.ok(), `Holder document upload HTTP ${upload.status()}: ${uploaded.error || ''}`).toBe(true);
      expect(uploaded.document?.id).toBeTruthy();
      subject.register('program_holder_documents', uploaded.document?.id);
      const document = await client.from('program_holder_documents').select('user_id,document_type')
        .eq('id', uploaded.document.id).single();
      expect(document.error).toBeNull();
      expect(document.data).toMatchObject({ user_id: receipt.userId, document_type: 'government_id' });

      await holderPage.goto(`${LMS}/program-holder/dashboard`, { waitUntil: 'domcontentloaded' });
      expect(holderPage.url()).toContain('/program-holder/dashboard');
      const bodyText = await holderPage.locator('body').innerText();
      expect(bodyText, 'Holder dashboard leaked another QA identity').not.toContain('@qa.invalid');

      // Own students only: every enrollment assigned to this fresh holder
      // (expected: none) must belong to the QA subject, never a real student.
      const { data: assigned, error: assignedError } = await client
        .from('program_enrollments')
        .select('id,email,program_holder_id')
        .eq('program_holder_id', holder.id);
      expect(assignedError).toBeNull();
      for (const row of assigned ?? []) {
        expect(row.email?.toLowerCase()).toBe(subject.email);
      }
    } finally {
      await subject.cleanup(client);
    }
  });
});

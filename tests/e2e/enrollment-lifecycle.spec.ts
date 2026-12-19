/**
 * Student enrollment lifecycle against Supabase:
 *   signup → profile (handle_new_user trigger) → enroll → progress → complete → certificate
 *
 * Formerly tests/e2e/enrollment-flow.test.ts, a standalone tsx script that no
 * runner picked up. It writes (and then removes) a disposable user, enrollment
 * and certificate. The desktop-chrome workflow already provisions the
 * isolated QA Supabase project (E2E_SUPABASE_* secrets) for every shard, so
 * this runs whenever that disposable QA env is present; it refuses the
 * production project outright. E2E_DB_LIFECYCLE=0 is the explicit opt-out
 * for a local run against a database that must not be written.
 */
import { expect, test } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
// The primary tenant is per-project: production's Elevate tenant id does
// not exist in the isolated QA project (slug elevate-lms-qa, its own id),
// and handle_new_user() resolves the platform-owner tenant dynamically
// (20260812144247_fix_auth_profile_tenant_resolution.sql). Hardcoding the
// production id made this spec assert a tenant the QA trigger can never
// assign, and its enrollment/certificate inserts referenced a tenant row
// QA does not have. Resolve the same way lib/enrollment/primary-tenant.ts
// does, then assert the trigger assigned exactly that tenant.
const TENANT_SLUG = SUPABASE_URL.includes('isdgjcdabhxxozarmxta')
  ? 'elevate-lms-qa'
  : 'elevate-for-humanity';

test.describe.serial('Enrollment lifecycle (Supabase)', () => {
  if (SUPABASE_URL.includes('cuxzzpsyufcewtmicszk')) {
    throw new Error('Enrollment lifecycle must never write disposable records to production Supabase');
  }
  test.skip(
    process.env.E2E_DB_LIFECYCLE === '0' || !SUPABASE_URL || !SERVICE_KEY,
    'Disposable QA Supabase env (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) not provisioned',
  );
  test.skip(({ browserName }) => browserName !== 'chromium', 'Database lifecycle is device-independent');

  let supabase: SupabaseClient;
  let userId = '';
  let enrollmentId = '';
  let courseId = '';
  let certificateId = '';
  let tenantId = '';

  test.beforeAll(() => {
    supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  });

  test.afterAll(async () => {
    if (!userId) return;
    if (certificateId) await supabase.from('certificates').delete().eq('id', certificateId);
    if (enrollmentId) await supabase.from('enrollments').delete().eq('id', enrollmentId);

    const removed = await supabase.auth.admin.deleteUser(userId);
    if (removed.error) throw removed.error;
    const profile = await supabase.from('profiles').select('id').eq('id', userId).maybeSingle();
    if (profile.error || profile.data) throw Error('QA cleanup did not confirm profile cascade');
  });

  test('resolves the primary tenant for this project', async () => {
    const { data, error } = await supabase
      .from('tenants')
      .select('id')
      .eq('slug', TENANT_SLUG)
      .maybeSingle();
    expect(error).toBeNull();
    expect(data?.id, `Primary tenant ${TENANT_SLUG} not found`).toBeTruthy();
    tenantId = data!.id;
  });

  test('finds a course', async () => {
    const { data, error } = await supabase.from('courses').select('id, title').limit(1).single();
    expect(error, 'No courses found in database').toBeNull();
    courseId = data!.id;
  });

  test('creates a test user', async () => {
    const { data, error } = await supabase.auth.admin.createUser({
      email: `e2e-test-${Date.now()}@elevateforhumanity.org`,
      password: `E2e-${crypto.randomUUID()}`,
      email_confirm: true,
      user_metadata: { full_name: 'E2E Test Student' },
    });
    expect(error).toBeNull();
    userId = data.user!.id;
  });

  test('handle_new_user() creates the profile in the default tenant', async () => {
    // Poll the whole row so a failure distinguishes "no profile" (trigger
    // missing in this project) from "profile in the wrong tenant".
    await expect
      .poll(async () => {
        const { data } = await supabase.from('profiles').select('id, tenant_id').eq('id', userId).maybeSingle();
        return data ? data.tenant_id : 'profile-missing';
      }, { message: 'Profile not created by handle_new_user() in the primary tenant', timeout: 15_000 })
      .toBe(tenantId);
  });

  test('creates an active enrollment', async () => {
    const { data, error } = await supabase
      .from('enrollments')
      .insert({
        user_id: userId,
        course_id: courseId,
        status: 'active',
        progress: 0,
        enrolled_at: new Date().toISOString(),
        tenant_id: tenantId,
      })
      .select('id, status, user_id, course_id')
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: 'active', user_id: userId, course_id: courseId });
    enrollmentId = data!.id;
  });

  test('records 100% progress and completion', async () => {
    const progress = await supabase.from('enrollments').update({ progress: 100 }).eq('id', enrollmentId);
    expect(progress.error).toBeNull();
    const completion = await supabase
      .from('enrollments')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', enrollmentId);
    expect(completion.error).toBeNull();
  });

  test('issues and verifies a certificate', async () => {
    const certificateNumber = `E2E-${Date.now()}`;
    const { data, error } = await supabase
      .from('certificates')
      .insert({
        user_id: userId,
        student_id: userId,
        course_id: courseId,
        enrollment_id: enrollmentId,
        certificate_number: certificateNumber,
        issued_at: new Date().toISOString(),
        tenant_id: tenantId,
        metadata: {
          course_name: 'E2E Test Course',
          student_name: 'E2E Test Student',
          completion_date: new Date().toISOString().split('T')[0],
        },
      })
      .select('id, certificate_number, user_id')
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ certificate_number: certificateNumber, user_id: userId });
    certificateId = data!.id;
  });
});

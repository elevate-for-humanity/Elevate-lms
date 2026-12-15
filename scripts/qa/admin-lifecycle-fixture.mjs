import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { writePrivateQaState } from './write-private-state.mjs';

export const LIFECYCLE_QA_HOST = 'isdgjcdabhxxozarmxta.supabase.co';
const source = 'qa-admin-portal-proof';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const authMissing = error => error?.status === 404 || error?.code === 'user_not_found';

/** @typedef {{ version: number, projectHost: string, runId: string, nonce: string,
 * id: string, email: string, createdAt: string, programId: string, tenantId: string,
 * approvalStarted: boolean, userId?: string, enrollmentId?: string,
 * cleanupStartedAt?: string, cleanedAt?: string }} LifecycleFixture */

export function assertLifecycleQaProject(url) {
  if (new URL(url).hostname.toLowerCase() !== LIFECYCLE_QA_HOST)
    throw new Error('Student lifecycle E2E refuses any Supabase project except isolated QA');
}

export function lifecycleRunId(env = process.env) {
  const runId = env.QA_PORTAL_E2E_RUN_ID;
  if (typeof runId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(runId) || runId.length > 100)
    throw new Error('Lifecycle fixtures require a unique QA_PORTAL_E2E_RUN_ID');
  return runId;
}

function fixtureEmail(runId, nonce) {
  // A full run id plus a UUID can exceed the email local-part limit.
  const runMarker = createHash('sha256').update(runId).digest('hex').slice(0, 12);
  return `e2e-lifecycle-${runMarker}-${nonce.replaceAll('-', '')}@qa.invalid`;
}

export function validateLifecycleFixture(fixture, runId) {
  lifecycleRunId({ QA_PORTAL_E2E_RUN_ID: runId });
  if (fixture?.version !== 1 || fixture.projectHost !== LIFECYCLE_QA_HOST || fixture.runId !== runId ||
      !uuid(fixture.id) || !uuid(fixture.nonce) || !uuid(fixture.programId) || !uuid(fixture.tenantId) ||
      fixture.email !== fixtureEmail(runId, fixture.nonce) || !Number.isFinite(Date.parse(fixture.createdAt)) ||
      typeof fixture.approvalStarted !== 'boolean')
    throw new Error('Lifecycle cleanup rejected an invalid or mismatched run receipt');
  for (const field of ['userId', 'enrollmentId']) {
    if (fixture[field] != null && !uuid(fixture[field]))
      throw new Error('Lifecycle cleanup rejected an invalid dependent receipt');
  }
  if ((fixture.userId || fixture.enrollmentId || fixture.cleanupStartedAt) && !fixture.approvalStarted)
    throw new Error('Lifecycle cleanup rejected an identity without an approval receipt');
  for (const field of ['cleanupStartedAt', 'cleanedAt']) {
    if (fixture[field] != null && !Number.isFinite(Date.parse(fixture[field])))
      throw new Error('Lifecycle cleanup rejected an invalid cleanup receipt');
  }
  return fixture;
}

export function createLifecycleJournal({ runId, directory = join(process.env.RUNNER_TEMP || tmpdir(), `qa-admin-lifecycle-${runId}`) }) {
  lifecycleRunId({ QA_PORTAL_E2E_RUN_ID: runId });
  return {
    async save(fixture) {
      validateLifecycleFixture(fixture, runId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writePrivateQaState(join(directory, `${fixture.id}.json`), fixture);
    },
    async list() {
      let files;
      try { files = await readdir(directory); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const receipts = [];
      for (const file of files.filter(name => name.endsWith('.json')).sort()) {
        const fixture = validateLifecycleFixture(JSON.parse(await readFile(join(directory, file), 'utf8')), runId);
        if (file !== `${fixture.id}.json`) throw new Error('Lifecycle journal filename does not match its application');
        receipts.push(fixture);
      }
      return receipts;
    },
  };
}

async function must(query, label) {
  const result = await query;
  if (result.error) throw new Error(`Lifecycle fixture ${label}: ${result.error.message}`);
  return result.data;
}

export async function createLifecycleApplication({ db, runId, journal }) {
  const program = await must(db.from('programs').select('id,slug,tenant_id')
    .eq('slug', 'hvac-technician').single(), 'resolve canonical HVAC program');
  if (!program?.id || !program.tenant_id) throw new Error('Lifecycle fixture requires the canonical program tenant');
  const nonce = randomUUID();
  /** @type {LifecycleFixture} */
  const fixture = {
    version: 1, projectHost: LIFECYCLE_QA_HOST, runId, nonce,
    id: randomUUID(), email: fixtureEmail(runId, nonce), createdAt: new Date().toISOString(),
    programId: program.id, tenantId: program.tenant_id, approvalStarted: false,
  };
  // Record the intended UUID before the insert. A lost response or a stopped
  // Playwright worker must leave an exact ownership receipt for job teardown.
  await journal.save(fixture);
  const application = await must(db.from('applications').insert({
    id: fixture.id, first_name: 'E2E', last_name: 'Lifecycle', email: fixture.email,
    phone: '555-000-0000', city: 'Test City', state: 'TX', zip: '75001', date_of_birth: '1990-01-01',
    status: 'submitted', program_id: program.id, program_slug: program.slug,
    program_interest: program.slug, source,
  }).select('id').single(), 'create application');
  if (application?.id !== fixture.id) throw new Error('Lifecycle application insert returned an unexpected identity');
  return fixture;
}

export async function markLifecycleApprovalStarted(fixture, journal) {
  fixture.approvalStarted = true;
  await journal.save(fixture);
}

export async function recordLifecycleApproval(fixture, approval, journal) {
  if (!fixture.approvalStarted || !uuid(approval.user_id) || !uuid(approval.enrollment_id))
    throw new Error('Lifecycle approval returned an invalid ownership receipt');
  fixture.userId = approval.user_id;
  fixture.enrollmentId = approval.enrollment_id;
  await journal.save(fixture);
}

async function readAuth(db, userId) {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error && !authMissing(error)) throw new Error(`Lifecycle fixture Auth lookup failed (${error.status || 'unknown'})`);
  return error || data?.user?.deleted_at ? null : data?.user ?? null;
}

export async function cleanupLifecycleApplication({ db, fixture, runId, journal }) {
  validateLifecycleFixture(fixture, runId);
  const [application, profile] = await Promise.all([
    must(db.from('applications').select('id,email,source,program_id,user_id,enrollment_id,first_name,last_name')
      .eq('id', fixture.id).maybeSingle(), 'read owned application'),
    must(db.from('profiles').select('id,email,role,tenant_id')
      .eq('email', fixture.email).maybeSingle(), 'read exact fixture profile'),
  ]);
  if (application && (application.id !== fixture.id || application.email !== fixture.email ||
      application.source !== source || application.program_id !== fixture.programId ||
      application.first_name !== 'E2E' || application.last_name !== 'Lifecycle'))
    throw new Error('Lifecycle cleanup refused a mismatched application');
  if (profile && (profile.email !== fixture.email || profile.role !== 'student' || profile.tenant_id !== fixture.tenantId))
    throw new Error('Lifecycle cleanup refused a mismatched profile');

  const userIds = [...new Set([fixture.userId, application?.user_id, profile?.id].filter(Boolean))];
  const enrollmentIds = [...new Set([fixture.enrollmentId, application?.enrollment_id].filter(Boolean))];
  if (userIds.length > 1 || enrollmentIds.length > 1 || userIds.some(id => !uuid(id)) || enrollmentIds.some(id => !uuid(id)))
    throw new Error('Lifecycle cleanup refused conflicting application identity receipts');
  const userId = userIds[0];
  if (!fixture.approvalStarted && (userId || enrollmentIds.length))
    throw new Error('Lifecycle cleanup refused an unexpected identity on an unapproved fixture');
  if (fixture.approvalStarted && !userId)
    throw new Error('Lifecycle approval outcome unresolved; exact-run reconciliation required');
  if (userId && !application && !fixture.cleanupStartedAt)
    throw new Error('Lifecycle cleanup requires its application ownership record');

  if (userId) {
    const user = await readAuth(db, userId);
    if (user && (user.id !== userId || user.email !== fixture.email || user.app_metadata?.role !== 'student' ||
        user.app_metadata?.tenant_id !== fixture.tenantId || user.user_metadata?.full_name !== 'E2E Lifecycle' ||
        !Number.isFinite(Date.parse(user.created_at)) || Date.parse(user.created_at) < Date.parse(fixture.createdAt) - 60_000))
      throw new Error('Lifecycle cleanup refused a mismatched Auth identity');
    if (!user && (!fixture.cleanupStartedAt || profile))
      throw new Error('Lifecycle Auth identity disappeared before verified cleanup');
    const enrollments = await must(db.from('program_enrollments').select('id,user_id,program_id,email')
      .eq('user_id', userId), 'read owned enrollments');
    for (const enrollment of enrollments ?? []) {
      if (!uuid(enrollment.id) || enrollment.user_id !== userId || enrollment.program_id !== fixture.programId ||
          enrollment.email !== fixture.email || (enrollmentIds.length && enrollment.id !== enrollmentIds[0]))
        throw new Error('Lifecycle cleanup refused an unowned program enrollment');
    }
    // Checkpoint the verified user before deleting the application: its Auth FK
    // prevents deleting Auth first, and a failed Auth delete must remain resumable.
    fixture.userId = userId;
    if (enrollmentIds.length) fixture.enrollmentId = enrollmentIds[0];
    fixture.cleanupStartedAt ||= new Date().toISOString();
    await journal.save(fixture);
    await must(db.from('course_enrollments').delete().eq('student_id', userId), 'delete owned course enrollments');
    for (const enrollment of enrollments ?? []) {
      await must(db.from('program_enrollments').delete().eq('id', enrollment.id).eq('user_id', userId)
        .eq('program_id', fixture.programId).eq('email', fixture.email), 'delete owned program enrollment');
    }
  }
  await must(db.from('applications').delete().eq('id', fixture.id).eq('email', fixture.email)
    .eq('program_id', fixture.programId).eq('source', source), 'delete owned application');
  if (userId) {
    const { error } = await db.auth.admin.deleteUser(userId);
    if (error && !authMissing(error)) throw new Error(`Lifecycle fixture Auth cleanup failed (${error.status || 'unknown'})`);
  }

  const checks = [
    db.from('applications').select('id', { count: 'exact', head: true }).eq('id', fixture.id),
    db.from('program_enrollments').select('id', { count: 'exact', head: true }).eq('email', fixture.email),
    db.from('profiles').select('id', { count: 'exact', head: true }).eq('email', fixture.email),
  ];
  if (userId) checks.push(db.from('course_enrollments').select('id', { count: 'exact', head: true }).eq('student_id', userId));
  for (const result of await Promise.all(checks)) {
    if (result.error || result.count !== 0) throw new Error('Lifecycle cleanup left disposable rows or could not verify their absence');
  }
  if (userId && await readAuth(db, userId)) throw new Error('Lifecycle cleanup left the owned Auth identity');
  fixture.cleanedAt = new Date().toISOString();
  await journal.save(fixture);
}

export async function cleanupLifecycleRun({ db, runId, journal }) {
  const errors = [];
  for (const fixture of await journal.list()) {
    // Recheck completed receipts at job teardown as well. One unresolved
    // fixture must not prevent cleanup of the other owned fixtures.
    try { await cleanupLifecycleApplication({ db, fixture, runId, journal }); }
    catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, `Lifecycle cleanup could not verify ${errors.length} owned fixture(s)`);
}

async function main() {
  if (process.argv[2] !== 'cleanup') throw new Error('Usage: node scripts/qa/admin-lifecycle-fixture.mjs cleanup');
  const runId = lifecycleRunId();
  const journal = createLifecycleJournal({ runId });
  // Shards that never ran this spec have no owned resources to clean.
  if (!(await journal.list()).length) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Lifecycle cleanup requires its isolated QA credentials');
  assertLifecycleQaProject(url);
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  await cleanupLifecycleRun({ db, runId, journal });
  console.log('Admin lifecycle fixture cleanup verified for the exact run.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

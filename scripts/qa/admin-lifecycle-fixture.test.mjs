import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertLifecycleQaProject, cleanupLifecycleApplication, cleanupLifecycleRun,
  createLifecycleApplication, createLifecycleJournal, markLifecycleApprovalStarted,
  recordLifecycleApproval, validateLifecycleFixture,
} from './admin-lifecycle-fixture.mjs';

const runId = '49540647567-1-4';
const programId = '00000000-0000-4000-8000-000000000001';
const tenantId = '00000000-0000-4000-8000-000000000002';
const userId = '00000000-0000-4000-8000-000000000003';
const enrollmentId = '00000000-0000-4000-8000-000000000004';
const unrelatedId = '00000000-0000-4000-8000-000000000005';

function memoryJournal() {
  const receipts = new Map();
  return {
    receipts,
    async save(fixture) { validateLifecycleFixture(fixture, runId); receipts.set(fixture.id, structuredClone(fixture)); },
    async list() { return structuredClone([...receipts.values()]); },
  };
}

function fakeDb() {
  const rows = {
    programs: [{ id: programId, slug: 'hvac-technician', tenant_id: tenantId }],
    applications: [], profiles: [], program_enrollments: [], course_enrollments: [],
  };
  const users = new Map();
  const calls = [], mutations = [];
  const faults = { insert: false, authDelete: false, authDeleteAfterCommit: false, leaveProfile: false };
  const db = {
    from(table) {
      let op = 'select', filters = [], inserted, count = false, singular = false, optional = false;
      const query = {
        select(_columns, options) { count = !!options?.count; return this; },
        eq(key, value) { filters.push([key, value]); return this; },
        delete() { op = 'delete'; return this; },
        insert(value) { op = 'insert'; inserted = value; return this; },
        single() { singular = true; return this; },
        maybeSingle() { singular = true; optional = true; return this; },
        then(accept, reject) {
          return Promise.resolve().then(() => {
            calls.push({ table, op, filters });
            if (op === 'insert') {
              if (faults.insert === true) return { data: null, error: { message: 'insert rejected before commit' } };
              rows[table].push(structuredClone(inserted));
              if (faults.insert === 'after-commit') return { data: null, error: { message: 'lost insert response after commit' } };
              return { data: singular ? inserted : [inserted], error: null };
            }
            const matches = row => filters.every(([key, value]) => row[key] === value);
            const found = rows[table].filter(matches);
            if (op === 'delete') {
              mutations.push({ table, filters, ids: found.map(row => row.id) });
              rows[table] = rows[table].filter(row => !matches(row));
              return { data: null, error: null };
            }
            if (count) return { count: found.length, data: null, error: null };
            if (singular && (found.length > 1 || (!optional && !found.length)))
              return { error: { message: 'unexpected cardinality' }, data: null };
            return { data: singular ? found[0] ?? null : found, error: null };
          }).then(accept, reject);
        },
      };
      return query;
    },
    auth: { admin: {
      async listUsers() { throw new Error('unrelated poisoned Auth inventory must never be scanned'); },
      async getUserById(id) {
        calls.push({ op: 'getAuth', id });
        const user = users.get(id);
        return user ? { data: { user }, error: null } : { data: null, error: { status: 404, code: 'user_not_found' } };
      },
      async deleteUser(id) {
        calls.push({ op: 'deleteAuth', id });
        if (faults.authDelete) return { error: { status: 503 } };
        if (!users.has(id)) return { error: { status: 404, code: 'user_not_found' } };
        mutations.push({ table: 'auth', ids: [id] });
        users.delete(id);
        if (!faults.leaveProfile) rows.profiles = rows.profiles.filter(row => row.id !== id);
        if (faults.authDeleteAfterCommit) throw new Error('connection reset after committed Auth deletion');
        return { error: null };
      },
    } },
  };
  return { db, rows, users, calls, mutations, faults };
}

async function setup({ approved = false, receipt = true, profileOnly = false } = {}) {
  const state = fakeDb();
  const journal = memoryJournal();
  const fixture = await createLifecycleApplication({ db: state.db, runId, journal });
  state.rows.applications.push({ id: unrelatedId, email: 'e2e-lifecycle-other-run@qa.invalid', source: 'qa-admin-portal-proof' });
  state.users.set(unrelatedId, { id: unrelatedId, email: 'e2e-lifecycle-other-run@qa.invalid' });
  if (approved) {
    await markLifecycleApprovalStarted(fixture, journal);
    state.users.set(userId, { id: userId, email: fixture.email, created_at: new Date().toISOString(),
      app_metadata: { role: 'student', tenant_id: tenantId }, user_metadata: { full_name: 'E2E Lifecycle' } });
    state.rows.profiles.push({ id: userId, email: fixture.email, role: 'student', tenant_id: tenantId });
    state.rows.program_enrollments.push({ id: enrollmentId, email: fixture.email, user_id: userId, program_id: programId });
    state.rows.course_enrollments.push({ id: enrollmentId, student_id: userId });
    if (!profileOnly) Object.assign(state.rows.applications[0], { user_id: userId, enrollment_id: enrollmentId });
    if (receipt) await recordLifecycleApproval(fixture, { user_id: userId, enrollment_id: enrollmentId }, journal);
  }
  return { ...state, fixture, journal, context: { db: state.db, fixture, runId, journal } };
}

test('rejected application cleanup finishes without scanning unrelated Auth inventory', async () => {
  const state = await setup();
  await cleanupLifecycleApplication(state.context);
  assert.equal(state.rows.applications.length, 1);
  assert.equal(state.rows.applications[0].id, unrelatedId);
  assert.equal(state.users.size, 1);
  assert.equal(state.calls.filter(call => /Auth$/.test(call.op)).length, 0);
  assert.ok(state.journal.receipts.get(state.fixture.id).cleanedAt);
});

test('approval cleanup verifies and removes only the exact manifest-owned identity and dependents', async () => {
  const state = await setup({ approved: true });
  await cleanupLifecycleApplication(state.context);
  assert.deepEqual([...state.users.keys()], [unrelatedId]);
  assert.deepEqual(state.rows.applications.map(row => row.id), [unrelatedId]);
  for (const table of ['profiles', 'program_enrollments', 'course_enrollments']) assert.equal(state.rows[table].length, 0);
  assert.ok(state.calls.filter(call => call.op === 'getAuth').every(call => call.id === userId));
  assert.equal(state.calls.filter(call => call.op === 'deleteAuth').length, 1);
});

test('lost approval responses recover exact identity from application or profile binding', async () => {
  for (const profileOnly of [false, true]) {
    const state = await setup({ approved: true, receipt: false, profileOnly });
    const interrupted = structuredClone(state.journal.receipts.get(state.fixture.id));
    assert.equal(interrupted.userId, undefined);
    await cleanupLifecycleApplication({ ...state.context, fixture: interrupted });
    assert.equal(state.journal.receipts.get(state.fixture.id).userId, userId);
    assert.ok(state.journal.receipts.get(state.fixture.id).cleanedAt);
  }
});

test('unknown approval outcome fails closed and preserves the unfinished journal', async () => {
  const state = await setup();
  await markLifecycleApprovalStarted(state.fixture, state.journal);
  await assert.rejects(cleanupLifecycleApplication(state.context), /outcome unresolved/);
  assert.equal(state.mutations.length, 0);
  assert.equal(state.journal.receipts.get(state.fixture.id).cleanedAt, undefined);
});

test('wrong run, application, Auth, profile, and enrollment bindings stop before any deletion', async () => {
  const changes = [
    state => { state.context.runId = 'another-run'; },
    state => { state.fixture.email = 'real-student@example.org'; },
    state => { state.rows.applications[0].source = 'real-application'; },
    state => { state.rows.applications[0].user_id = unrelatedId; },
    state => { state.users.get(userId).email = 'real-student@example.org'; },
    state => { state.users.get(userId).app_metadata.role = 'admin'; },
    state => { state.users.get(userId).app_metadata.tenant_id = unrelatedId; },
    state => { state.users.get(userId).created_at = '2020-01-01T00:00:00Z'; },
    state => { state.rows.profiles[0].role = 'admin'; },
    state => { state.rows.profiles[0].tenant_id = unrelatedId; },
    state => { state.rows.program_enrollments[0].program_id = unrelatedId; },
  ];
  for (const change of changes) {
    const state = await setup({ approved: true });
    change(state);
    await assert.rejects(cleanupLifecycleApplication(state.context));
    assert.equal(state.mutations.length, 0);
  }
  assert.throws(() => assertLifecycleQaProject('https://cuxzzpsyufcewtmicszk.supabase.co'), /isolated QA/);
});

test('failed Auth deletion resumes from the durable user receipt after application deletion', async () => {
  const state = await setup({ approved: true, receipt: false });
  state.faults.authDelete = true;
  await assert.rejects(cleanupLifecycleApplication(state.context), /Auth cleanup failed/);
  assert.equal(state.rows.applications.some(row => row.id === state.fixture.id), false);
  const checkpoint = structuredClone(state.journal.receipts.get(state.fixture.id));
  assert.equal(checkpoint.userId, userId);
  assert.ok(checkpoint.cleanupStartedAt);
  assert.equal(checkpoint.cleanedAt, undefined);
  state.faults.authDelete = false;
  await cleanupLifecycleApplication({ ...state.context, fixture: checkpoint });
  assert.equal(state.users.has(userId), false);
  assert.ok(state.journal.receipts.get(state.fixture.id).cleanedAt);
});

test('cleanup cannot report success when a disposable profile survives Auth deletion', async () => {
  const state = await setup({ approved: true });
  state.faults.leaveProfile = true;
  await assert.rejects(cleanupLifecycleApplication(state.context), /left disposable rows/);
  assert.equal(state.journal.receipts.get(state.fixture.id).cleanedAt, undefined);
});

test('committed Auth deletion with a lost response resumes from the receipt and verifies absence', async () => {
  const state = await setup({ approved: true, receipt: false });
  state.faults.authDeleteAfterCommit = true;
  await assert.rejects(cleanupLifecycleApplication(state.context), /connection reset after committed Auth deletion/);
  assert.equal(state.users.has(userId), false, 'Auth deletion committed before the response was lost');
  assert.equal(state.rows.profiles.length, 0, 'the profile cascade committed with the Auth deletion');
  assert.equal(state.rows.applications.some(row => row.id === state.fixture.id), false);
  const checkpoint = structuredClone(state.journal.receipts.get(state.fixture.id));
  assert.equal(checkpoint.userId, userId);
  assert.ok(checkpoint.cleanupStartedAt);
  assert.equal(checkpoint.cleanedAt, undefined, 'a lost reply cannot certify successful cleanup');
  state.faults.authDeleteAfterCommit = false;
  await cleanupLifecycleApplication({ ...state.context, fixture: checkpoint });
  assert.ok(state.journal.receipts.get(state.fixture.id).cleanedAt);
  assert.deepEqual([...state.users.keys()], [unrelatedId]);
  assert.deepEqual(state.mutations.filter(item => item.table === 'auth').map(item => item.ids), [[userId]],
    'reconciliation sees 404 instead of mutating another identity');
});

test('application ownership is journaled before insert and failed setup remains recoverable', async () => {
  const state = fakeDb();
  const journal = memoryJournal();
  state.faults.insert = true;
  await assert.rejects(createLifecycleApplication({ db: state.db, runId, journal }), /insert rejected before commit/);
  assert.equal(journal.receipts.size, 1);
  assert.equal(state.rows.applications.length, 0);
  await cleanupLifecycleRun({ db: state.db, runId, journal });
  assert.ok([...journal.receipts.values()][0].cleanedAt);
});

test('committed application insert with a lost response is recovered from the durable pre-insert journal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lifecycle-lost-insert-'));
  try {
    const state = fakeDb();
    const journal = createLifecycleJournal({ runId, directory });
    state.faults.insert = 'after-commit';
    await assert.rejects(createLifecycleApplication({ db: state.db, runId, journal }), /lost insert response after commit/);
    assert.equal(state.rows.applications.length, 1, 'the application exists despite the failed insert call');
    const committed = state.rows.applications[0];
    const checkpoint = JSON.parse(await readFile(join(directory, `${committed.id}.json`), 'utf8'));
    assert.equal(checkpoint.email, committed.email);
    assert.equal(checkpoint.cleanedAt, undefined);
    const restarted = createLifecycleJournal({ runId, directory });
    await cleanupLifecycleRun({ db: state.db, runId, journal: restarted });
    assert.equal(state.rows.applications.length, 0);
    assert.ok((await restarted.list())[0].cleanedAt);
    assert.deepEqual(state.mutations.filter(item => item.table === 'applications').map(item => item.ids), [[committed.id]]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('run cleanup still removes other owned fixtures when one approval outcome needs reconciliation', async () => {
  const state = await setup();
  await markLifecycleApprovalStarted(state.fixture, state.journal);
  const other = await createLifecycleApplication({ db: state.db, runId, journal: state.journal });
  await assert.rejects(cleanupLifecycleRun(state.context), /could not verify 1 owned fixture/);
  assert.ok(state.journal.receipts.get(other.id).cleanedAt);
  assert.equal(state.journal.receipts.get(state.fixture.id).cleanedAt, undefined);
  assert.equal(state.rows.applications.some(row => row.id === other.id), false);
  assert.equal(state.rows.applications.some(row => row.id === unrelatedId), true);
});

test('private on-disk journals survive worker restarts and refuse a different run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lifecycle-regression-'));
  try {
    const state = fakeDb();
    const journal = createLifecycleJournal({ runId, directory });
    const fixture = await createLifecycleApplication({ db: state.db, runId, journal });
    assert.deepEqual(JSON.parse(await readFile(join(directory, `${fixture.id}.json`), 'utf8')), fixture);
    const restarted = createLifecycleJournal({ runId, directory });
    await cleanupLifecycleRun({ db: state.db, runId, journal: restarted });
    assert.ok((await restarted.list())[0].cleanedAt);
    await assert.rejects(createLifecycleJournal({ runId: 'another-run', directory }).list(), /mismatched run receipt/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

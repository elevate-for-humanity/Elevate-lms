// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '../../apps/admin/app/api/cron/application-snags-reconcile/route';

const { client, sync } = vi.hoisted(() => ({ client: vi.fn(), sync: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: client }));
vi.mock('@/lib/application-snags/snag-store', () => ({ syncApplicationSnags: sync }));
vi.mock('@/lib/program-holder/achieve-holder', () => ({ ACHIEVE_HOLDER_ID: 'scoped' }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: vi.fn() }));
vi.mock('@/lib/api/withRuntime', () => ({ withRuntime: (handler: unknown) => handler }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_path: string, handler: unknown) => handler,
}));

const signedAt = '2026-11-30T00:00:00Z';
type Row = Record<string, unknown>;

// Exercise the route's reads, page bounds and conditional writes against one
// mutable set of rows. Mutate only after the read to simulate a racing admin.
function fixture(size: number, hostCount = 0) {
  const holders: Row[] = Array.from({ length: size }, (_, i) => ({
    id: String(i), status: 'active', approved_at: signedAt,
    mou_holder_signed_at: signedAt, mou_status: 'signed', mou_terminated: false, mou_signed: true,
  }));
  const tables: Record<string, Row[]> = {
    program_holders: holders,
    program_holder_applications: holders.map(({ id }) => ({
      id, status: 'approved', data: { program_holder_id: id, approved_at: signedAt },
    })),
    partner_applications: Array.from({ length: hostCount }, (_, i) => ({
      id: String(i), approval_status: 'approved_pending_user', approved_at: signedAt,
    })),
    notification_outbox: [{ id: 'already-alerted' }],
  };
  const beforeWrite = vi.fn();
  const serverCaps: Record<string, number> = {};
  const readErrorAt: Record<string, number> = {};
  client.mockResolvedValue({
    from(table: string) {
      let rows = tables[table] ?? [];
      let mutation: Row | undefined;
      let exactCount = false;
      let offset = 0;
      let pageSize = Infinity;
      return {
        select(_columns: string, options?: { count?: string }) {
          exactCount = options?.count === 'exact';
          return this;
        },
        order(key: string) {
          if (key === 'dedupe_key') {
            rows = [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
          }
          return this;
        },
        gt(key: string, value: string) {
          rows = rows.filter(row => String(row[key]) > value);
          return this;
        },
        lt(key: string, value: string) {
          rows = rows.filter(row => String(row[key]) < value);
          return this;
        },
        gte() { return this; },
        limit(n: number) { return this.range(0, n - 1); },
        range(start: number, end: number) {
          offset = start;
          pageSize = end - start + 1;
          return this;
        },
        eq(key: string, value: unknown) {
          if (table !== 'notification_outbox') rows = rows.filter(row => row[key] === value);
          return this;
        },
        is(key: string, value: unknown) { return this.eq(key, value); },
        in(key: string, values: unknown[]) {
          rows = rows.filter(row => values.includes(row[key]));
          return this;
        },
        or(filter: string) {
          if (table !== 'application_snags') {
            const column = table === 'partner_applications' ? 'contact_email' : 'email';
            expect(filter).toBe(`${column}.is.null,${column}.not.imatch."@qa[.]invalid[[:space:]]*$"`);
            rows = rows.filter(row => !/@qa\.invalid\s*$/i.test(String(row[column])));
            return this;
          }
          const timestamp = filter.split('resolved_at.lt.')[1];
          rows = rows.filter(row => row.resolved_at == null || String(row.resolved_at) < timestamp);
          return this;
        },
        maybeSingle() { return { data: { ...rows[0] } }; },
        upsert(values: Row[], options?: { ignoreDuplicates: boolean }) {
          for (const value of values) {
            const prior = rows.find(row => row.dedupe_key === value.dedupe_key);
            if (!prior) rows.push(value);
            else if (!options?.ignoreDuplicates) Object.assign(prior, value);
          }
          return { error: null };
        },
        update(patch: Row) {
          if (table !== 'application_snags') beforeWrite();
          mutation = patch;
          return this;
        },
        then(resolve: (result: unknown) => void) {
          if (offset === readErrorAt[table]) {
            resolve({ data: null, count: null, error: { message: 'read failed' } });
            return;
          }
          if (mutation) rows.forEach(row => Object.assign(row, mutation));
          const limit = Math.min(pageSize, serverCaps[table] ?? rows.length);
          const data = rows.slice(offset, offset + limit);
          resolve({ data, count: exactCount ? rows.length : null });
        },
      };
    },
  });
  return { holders, beforeWrite, tables, serverCaps, readErrorAt };
}

async function run(expectedErrors: string[] = []) {
  const request = new NextRequest('https://example.org/api/cron/application-snags-reconcile', {
    headers: { authorization: 'Bearer test-secret' },
  });
  const response = await GET(request);
  const result = await response.json();
  expect(result.errors).toEqual(expectedErrors);
  expect(result.snagStoreSynced).toBe(true);
  return result;
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'test-secret');
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-12T08:00:00Z'));
  sync.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('preserves expired agreements with historical signatures and leaves activation to staff', async () => {
  const { holders, beforeWrite } = fixture(1);
  Object.assign(holders[0], { status: 'pending', approved_at: null, mou_status: 'expired' });
  await run();
  expect(beforeWrite).toHaveBeenCalledTimes(0);
  expect(sync.mock.calls[0][1]).toMatchObject([{ owner: 'staff' }]);
});

it.each(['pending', 'approved_pending_mou'])('guards %s against expiry after the read', async status => {
  const { holders, beforeWrite } = fixture(1);
  Object.assign(holders[0], { status, mou_status: 'pending_signature', mou_signed: false });
  beforeWrite.mockImplementationOnce(() => { holders[0].mou_status = 'expired'; });
  expect((await run()).repaired.count).toBe(0);
  expect(beforeWrite).toHaveBeenCalledOnce();
  expect(holders[0]).toMatchObject({ status, mou_status: 'expired', mou_signed: false });
});

it('never resolves unseen stalls on a full host approval page with no pending hosts', async () => {
  fixture(0, 30);
  await run();
  expect(sync.mock.calls[0][3].resolveMissing).toBe(false);
  expect(sync.mock.calls[0][3].completeRoles).toEqual(['learner', 'apprentice', 'program_holder']);
});

it('reaches a newer holder beyond 200 healthy approvals and keeps unseen stalls open', async () => {
  const { holders } = fixture(201);
  Object.assign(holders[200], { status: 'approved_pending_mou', mou_status: 'pending_signature', mou_signed: false });
  const first = await run();
  vi.advanceTimersByTime(86_400_000);
  const second = await run();
  expect(first.scanned.programHolders + second.scanned.programHolders).toBe(201);
  expect(holders[200]).toMatchObject({ status: 'active', mou_status: 'signed', mou_signed: true });
  expect(sync.mock.calls.map(call => call[3].resolveMissing)).toEqual([false, false]);
});

it('still resolves absent stalls for a complete scan', async () => {
  fixture(2);
  await run();
  expect(sync.mock.calls[0][3].resolveMissing).toBe(true);
});

function learnerFixture() {
  const setup = fixture(0);
  setup.tables.program_enrollments = [{
    id: 'learner-1', user_id: 'owner', program_slug: 'hvac', created_at: signedAt,
    revoked_at: null, cancelled_at: null, documents_submitted_at: null,
  }];
  setup.tables.apprentice_document_types = [
    { program_slug: 'hvac', document_type: 'diploma', is_required: true },
  ];
  setup.tables.enrollment_requirements = [
    { id: 'row-1', enrollment_id: 'learner-1', requirement_type: 'diploma', status: 'pending' },
  ];
  return setup;
}

it('removes reserved fixtures before scan limits while retaining null emails and lookalikes', async () => {
  const { tables } = learnerFixture();
  const email = ' test@QA.INVALID ';
  tables.program_enrollments.unshift({ ...tables.program_enrollments[0], id: 'test', email });
  tables.program_holder_applications.push(
    { id: 'test', status: 'approved', email },
    { id: 'pending', status: 'pending', email, created_at: signedAt },
  );
  tables.partner_applications.push(
    { id: 'test', approval_status: 'approved_pending_user', contact_email: email },
    { id: 'pending', approval_status: 'pending', contact_email: email, created_at: signedAt },
    { id: 'real', approval_status: 'pending', contact_email: 'owner@qa.invalid.org', created_at: signedAt },
  );
  expect((await run()).scanned).toMatchObject({ enrollments: 1, hostShops: 1, programHolders: 0 });
});

it.each([1, 2000])('reads uploads beyond a successful %i-row document page', async cap => {
  const { tables, serverCaps } = learnerFixture();
  if (cap === 1) serverCaps.documents = 1;
  tables.documents = Array.from({ length: cap }, (_, id) => ({ id, user_id: 'owner', enrollment_id: 'other' }));
  tables.documents.push({ id: cap, user_id: 'owner', enrollment_id: 'learner-1', document_type: 'diploma', status: 'submitted' });
  await run();
  expect(tables.enrollment_requirements[0].status).toBe('completed');
  expect(sync.mock.calls[0][1].map((item: Row) => item.blocker)).toEqual(['document_review_pending']);
});

it.each(['error', 'duplicate'])('discards incomplete evidence after a later-page %s', async mode => {
  const { tables, serverCaps, readErrorAt } = learnerFixture();
  serverCaps.documents = 1;
  tables.documents = [1, 1].map(id => ({ id, user_id: 'owner', enrollment_id: 'other' }));
  if (mode === 'error') readErrorAt.documents = 1;
  const reason = mode === 'error' ? 'read failed' : 'missing or repeated evidence ID';
  await run([`documents query failed: ${reason}`]);
  expect(sync.mock.calls[0][1].map((item: Row) => item.blocker)).toEqual(['unknown_facts']);
  expect(sync.mock.calls[0][3]).toMatchObject({
    resolveMissing: false, scannedSubjects: [], completeRoles: ['host_shop', 'program_holder'],
  });
});

it('cannot stamp or materialize requirements from a truncated checklist', async () => {
  const { tables, serverCaps, beforeWrite } = learnerFixture();
  tables.enrollment_requirements[0].status = 'verified';
  tables.enrollment_requirements.push({ id: 'row-2', enrollment_id: 'learner-1', requirement_type: 'other', status: 'pending' });
  serverCaps.enrollment_requirements = 1;
  await run();
  expect(beforeWrite).not.toHaveBeenCalled();
  expect(sync.mock.calls[0][1]).toMatchObject([{ blocker: 'documents_submitted_stamp_missing' }]);
});

it('recognizes a server-capped page below the host batch limit', async () => {
  const { serverCaps } = fixture(0, 2);
  serverCaps.partner_applications = 1;
  await run();
  expect(sync.mock.calls[0][3].resolveMissing).toBe(false);
});

it('protects unknown subjects without blocking unrelated cleanup on an otherwise complete run', async () => {
  const { syncApplicationSnags } = await vi.importActual<typeof import('@/lib/application-snags/snag-store')>(
    '@/lib/application-snags/snag-store',
  );
  sync.mockImplementationOnce(syncApplicationSnags);
  const { tables } = learnerFixture();
  tables.program_enrollments[0].program_slug = null;
  tables.application_snags = ['learner-1', 'cleared'].map(subject_id => ({
    role: 'learner', subject_id, dedupe_key: `learner:${subject_id}:documents_outstanding`,
    last_seen_at: signedAt, resolved_at: null,
  }));
  tables.application_snags.push({ ...tables.application_snags[0], role: 'apprentice', dedupe_key: 'apprentice:learner-1:old' });
  await run();
  expect(sync.mock.calls[0][3]).toMatchObject({
    resolveMissing: true, protectedSubjects: [
      { role: 'learner', subjectId: 'learner-1' },
      { role: 'apprentice', subjectId: 'learner-1' },
    ],
  });
  expect(tables.application_snags[0].resolved_at).toBeNull();
  expect(tables.application_snags[1].resolved_at).toBe(new Date().toISOString());
  expect(tables.application_snags[2].resolved_at).toBeNull();
});

it('clears repaired and healthy subjects on a partial page while preserving unvisited and current stalls', async () => {
  const { syncApplicationSnags } = await vi.importActual<typeof import('@/lib/application-snags/snag-store')>(
    '@/lib/application-snags/snag-store',
  );
  sync.mockImplementationOnce(syncApplicationSnags);
  // Even UTC day selects the first 200 of 201 approved holders.
  vi.setSystemTime(new Date(20_800 * 86_400_000));
  const { holders, tables } = fixture(201);
  Object.assign(holders[0], { status: 'approved_pending_mou', mou_status: 'pending_signature', mou_signed: false });
  holders[2].mou_status = 'expired';
  tables.application_snags = ['0', '1', '200'].map(subject_id => ({
    role: 'program_holder',
    subject_id,
    dedupe_key: `program_holder:${subject_id}:holder_mou_not_projected`,
    last_seen_at: signedAt,
    resolved_at: null,
  }));
  tables.application_snags.push({ ...tables.application_snags[0], role: 'host_shop', dedupe_key: 'host_shop:0:old' });
  tables.application_snags.push({ ...tables.application_snags[0], role: 'learner', dedupe_key: 'learner:0:old' });
  expect((await run()).repaired.count).toBe(1);
  expect(tables.application_snags.map(row => [row.role, row.subject_id, Boolean(row.resolved_at)])).toEqual([
    ['program_holder', '0', true],
    ['program_holder', '1', true],
    ['program_holder', '200', false],
    ['host_shop', '0', true],
    ['learner', '0', true],
    ['program_holder', '2', false],
  ]);
});

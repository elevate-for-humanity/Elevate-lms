import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSnagUpsertPayload,
  formatSnagAge,
  groupOpenSnagsByOwner,
  resolveMissingApplicationSnags,
  syncApplicationSnags,
  upsertApplicationSnags,
  type ApplicationSnagInput,
  type ApplicationSnagRow,
  type SnagStoreClient,
} from '@/lib/application-snags/snag-store';

const NOW = new Date('2026-12-10T12:00:00.000Z');

const snag = (patch: Partial<ApplicationSnagInput> = {}): ApplicationSnagInput => ({
  dedupeKey: 'learner:enrollment-1:missing-requirement-rows',
  role: 'learner',
  subjectId: 'enrollment-1',
  blocker: 'Required document rows were never created for this enrollment.',
  owner: 'system',
  nextStep: 'Reconciler inserts the missing requirement rows on its next run.',
  severity: 'blocked',
  ...patch,
});

interface RecordedCall {
  table: string;
  kind: 'upsert' | 'update';
  values: unknown;
  options?: unknown;
  filters: Array<[string, string, unknown]>;
}

const stale = (dedupe_key: string, role = 'learner', subject_id = 'enrollment-1') =>
  ({ dedupe_key, role, subject_id });

function fakeDb(error: { message: string } | null = null, rows = [stale('prior')]) {
  const calls: RecordedCall[] = [];
  const reads: Array<[string, string[]]> = [];
  const db: SnagStoreClient = {
    from(table) {
      return {
        select() {
          let candidates = rows.slice();
          const reader = {
            is() { return reader; },
            lt() { return reader; },
            in(column: string, values: string[]) {
              reads.push([column, values]);
              candidates = candidates.filter(row => values.includes(row[column as keyof typeof row]));
              return reader;
            },
            gt(column: string, cursor: string) {
              expect(column).toBe('dedupe_key');
              candidates = candidates.filter(row => row.dedupe_key > cursor);
              return reader;
            },
            order() {
              candidates.sort((a, b) => a.dedupe_key < b.dedupe_key ? -1 : 1);
              return reader;
            },
            limit(count: number) {
              candidates = candidates.slice(0, count);
              return reader;
            },
            then<TResult1 = { data: typeof rows; error: typeof error }, TResult2 = never>(
              resolve?: ((value: { data: typeof rows; error: typeof error }) => TResult1 | PromiseLike<TResult1>) | null,
              reject?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve({ data: candidates, error }).then(resolve, reject);
            },
          };
          return reader;
        },
        upsert(rows, options) {
          calls.push({ table, kind: 'upsert', values: rows, options, filters: [] });
          return Promise.resolve({ error });
        },
        update(values) {
          const call: RecordedCall = { table, kind: 'update', values, filters: [] };
          calls.push(call);
          const builder = {
            or(filters: string) {
              call.filters.push(['or', 'conditions', filters]);
              return builder;
            },
            is(column: string, value: null) {
              call.filters.push(['is', column, value]);
              return builder;
            },
            in(column: string, values: string[]) {
              call.filters.push(['in', column, values]);
              return builder;
            },
            lt(column: string, value: string) {
              call.filters.push(['lt', column, value]);
              return builder;
            },
            then<TResult1 = { error: { message: string } | null }, TResult2 = never>(
              onFulfilled?: ((value: { error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
              onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve({ error }).then(onFulfilled, onRejected);
            },
          };
          return builder;
        },
      };
    },
  };
  return { db, calls, reads };
}

describe('application snag store', () => {
  it('builds an upsert payload that preserves first_seen_at and reopens resolved snags', () => {
    const payload = buildSnagUpsertPayload(snag(), NOW);
    expect(payload).toMatchObject({
      dedupe_key: 'learner:enrollment-1:missing-requirement-rows',
      role: 'learner',
      subject_id: 'enrollment-1',
      owner: 'system',
      severity: 'blocked',
      last_seen_at: NOW.toISOString(),
      resolved_at: null,
      metadata: {},
    });
    expect(payload).not.toHaveProperty('first_seen_at');
  });

  it('defaults severity to advisory and rejects invalid owners and blank fields', () => {
    expect(buildSnagUpsertPayload(snag({ severity: undefined }), NOW).severity).toBe('advisory');
    expect(() => buildSnagUpsertPayload(snag({ owner: 'nobody' as never }), NOW)).toThrow(/owner/);
    expect(() => buildSnagUpsertPayload(snag({ dedupeKey: '  ' }), NOW)).toThrow(/dedupeKey/);
    expect(() => buildSnagUpsertPayload(snag({ nextStep: '' }), NOW)).toThrow(/nextStep/);
  });

  it('upserts on dedupe_key, deduping repeated keys with last winning', async () => {
    const { db, calls } = fakeDb();
    const result = await upsertApplicationSnags(db, [
      snag(),
      snag({ blocker: 'Updated blocker text.' }),
      snag({ dedupeKey: 'host-shop:partner-9:approved-pending-user', role: 'host_shop', owner: 'staff' }),
    ], NOW);
    expect(result).toEqual({ upserted: 2 });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({
      table: 'application_snags', kind: 'upsert',
      options: { onConflict: 'dedupe_key', ignoreDuplicates: true },
    });
    expect(calls[1].filters).toEqual([
      ['in', 'dedupe_key', [snag().dedupeKey]],
      ['lt', 'last_seen_at', NOW.toISOString()],
      ['or', 'conditions', 'resolved_at.is.null,resolved_at.lt.' + NOW.toISOString()],
    ]);
    const rows = calls[0].values as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0].blocker).toBe('Updated blocker text.');
  });

  it('does not call the database for an empty upsert and surfaces upsert errors', async () => {
    const empty = fakeDb();
    await expect(upsertApplicationSnags(empty.db, [], NOW)).resolves.toEqual({ upserted: 0 });
    expect(empty.calls).toHaveLength(0);

    const failing = fakeDb({ message: 'relation does not exist' });
    await expect(upsertApplicationSnags(failing.db, [snag()], NOW)).rejects.toThrow(/APPLICATION_SNAG_UPSERT_FAILED/);
  });

  it('keeps active keys even if an older upsert moved their timestamps backwards', async () => {
    const { db, calls } = fakeDb(null, [stale('a:b'), stale('weird"key'), stale('older')]);
    await resolveMissingApplicationSnags(db, ['a:b', 'weird"key'], NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual({ resolved_at: NOW.toISOString() });
    expect(calls[0].filters).toEqual([
      ['is', 'resolved_at', null],
      ['lt', 'last_seen_at', NOW.toISOString()],
      ['in', 'dedupe_key', ['older']],
    ]);
  });

  it('pages through older tasks without skipping rows when an entire page is protected', async () => {
    const rows = Array.from({ length: 103 }, (_, i) => stale(String(i).padStart(3, '0')));
    const { db, calls } = fakeDb(null, rows);
    await resolveMissingApplicationSnags(db, rows.slice(0, 50).map(row => row.dedupe_key), NOW);
    expect(calls.map(call => call.filters[2][2])).toEqual([
      rows.slice(50, 100).map(row => row.dedupe_key),
      ['100', '101', '102'],
    ]);
  });

  it('a clean run resolves every older open snag and fails closed on a read error', async () => {
    const { db, calls } = fakeDb();
    await syncApplicationSnags(db, [], NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('update');
    const failing = fakeDb({ message: 'read failed' });
    await expect(syncApplicationSnags(failing.db, [], NOW)).rejects.toThrow(/APPLICATION_SNAG_READ_FAILED/);
    expect(failing.calls).toHaveLength(0);
  });

  it('protects unknown subjects without stranding unrelated missing rows on a full scan', async () => {
    const { db, calls } = fakeDb(null, [stale('prior'), stale('unknown', 'host_shop')]);
    await syncApplicationSnags(db, [snag()], NOW, {
      protectedSubjects: [{ role: 'host_shop', subjectId: 'enrollment-1' }],
    });
    expect(calls.map(call => call.kind)).toEqual(['upsert', 'update', 'update']);
    expect(calls[2].filters[2]).toEqual(['in', 'dedupe_key', ['prior']]);
  });

  it('limits partial resolution to checked subjects and excludes their active keys', async () => {
    const { db, calls, reads } = fakeDb(null, [
      stale(snag().dedupeKey), stale('old'), stale('other-role', 'host_shop'),
      stale('repaired', 'program_holder', 'holder'), stale('unvisited', 'learner', 'other'),
    ]);
    await syncApplicationSnags(db, [snag()], NOW, {
      resolveMissing: false,
      scannedSubjects: [
        { role: 'learner', subjectId: 'enrollment-1' },
        { role: 'program_holder', subjectId: 'holder' },
      ],
    });
    expect(reads).toContainEqual(['subject_id', ['enrollment-1']]);
    expect(reads).toContainEqual(['subject_id', ['holder']]);
    expect(calls.slice(2).map(call => call.filters[2][2])).toEqual([['old'], ['repaired']]);
  });

  it('clears completed enrollments independently of partial holder pages', async () => {
    const { db, calls } = fakeDb(null, [
      stale('complete'), stale('unvisited', 'program_holder'), stale('uncertain', 'apprentice'),
    ]);
    await syncApplicationSnags(db, [], NOW, {
      resolveMissing: false,
      completeRoles: ['learner', 'apprentice'],
      protectedSubjects: [{ role: 'apprentice', subjectId: 'enrollment-1' }],
    });
    expect(calls[0].filters[2]).toEqual(['in', 'dedupe_key', ['complete']]);
  });

  it('never clears any row on an unverified partial scan', async () => {
    const { db, calls } = fakeDb();
    await syncApplicationSnags(db, [], NOW, { resolveMissing: false, scannedSubjects: [] });
    expect(calls).toHaveLength(0);
  });

  it('groups open snags staff, system, applicant; worst and oldest first; resolved excluded', () => {
    const row = (patch: Partial<ApplicationSnagRow>): ApplicationSnagRow => ({
      dedupe_key: 'k',
      role: 'learner',
      subject_id: 's',
      blocker: 'b',
      owner: 'staff',
      next_step: 'n',
      severity: 'advisory',
      first_seen_at: '2026-12-09T12:00:00.000Z',
      last_seen_at: NOW.toISOString(),
      resolved_at: null,
      metadata: {},
      ...patch,
    });
    const groups = groupOpenSnagsByOwner([
      row({ dedupe_key: 'applicant-old', owner: 'applicant', first_seen_at: '2026-12-01T12:00:00.000Z' }),
      row({ dedupe_key: 'staff-advisory-old', first_seen_at: '2026-12-05T12:00:00.000Z' }),
      row({ dedupe_key: 'staff-blocked-new', severity: 'blocked', first_seen_at: '2026-12-10T11:00:00.000Z' }),
      row({ dedupe_key: 'system-one', owner: 'system' }),
      row({ dedupe_key: 'done', resolved_at: NOW.toISOString() }),
    ], NOW);
    expect(groups.map((group) => group.owner)).toEqual(['staff', 'system', 'applicant']);
    expect(groups[0].snags.map((entry) => entry.dedupe_key)).toEqual(['staff-blocked-new', 'staff-advisory-old']);
    expect(groups[0].snags[1].ageHours).toBe(120);
    expect(formatSnagAge(120)).toBe('5d 0h');
    expect(formatSnagAge(0.5)).toBe('under 1 hour');
    expect(formatSnagAge(26)).toBe('26h');
  });
});

describe('application snags migration and staff page contracts', () => {
  it('migration creates a service-role-only table keyed by dedupe_key', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261210070000_application_snags.sql'),
      'utf8',
    );
    expect(sql).toContain('create table public.application_snags');
    expect(sql).toContain('dedupe_key text primary key');
    for (const column of ['role', 'subject_id', 'blocker', 'owner', 'next_step', 'severity', 'first_seen_at', 'last_seen_at', 'resolved_at', 'metadata jsonb']) {
      expect(sql).toContain(column);
    }
    expect(sql).toContain('alter table public.application_snags enable row level security');
    expect(sql).toContain('revoke all on public.application_snags from anon, authenticated');
    expect(sql).toContain('grant all on public.application_snags to service_role');
    expect(sql).not.toMatch(/create policy/i);
  });

  it('staff page is admin-only, reads open snags via the service-role client, groups by owner', () => {
    const page = readFileSync(
      join(process.cwd(), 'apps/admin/app/operations/snags/page.tsx'),
      'utf8',
    );
    expect(page).toContain("await requireRole(['admin'])");
    expect(page).toContain('requireAdminClient()');
    expect(page).toContain("from('application_snags')");
    expect(page).toContain(".is('resolved_at', null)");
    expect(page).toContain('groupOpenSnagsByOwner');
    expect(page).toContain('Next step:');
  });
});

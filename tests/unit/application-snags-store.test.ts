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

function fakeDb(error: { message: string } | null = null) {
  const calls: RecordedCall[] = [];
  const db: SnagStoreClient = {
    from(table) {
      return {
        upsert(rows, options) {
          calls.push({ table, kind: 'upsert', values: rows, options, filters: [] });
          return Promise.resolve({ error });
        },
        update(values) {
          const call: RecordedCall = { table, kind: 'update', values, filters: [] };
          calls.push(call);
          const builder = {
            is(column: string, value: null) {
              call.filters.push(['is', column, value]);
              return builder;
            },
            not(column: string, operator: string, value: string) {
              call.filters.push(['not', column, `${operator}:${value}`]);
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
  return { db, calls };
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
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: 'application_snags', kind: 'upsert', options: { onConflict: 'dedupe_key' } });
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

  it('resolves only open snags missing from the active set, quoting keys safely', async () => {
    const { db, calls } = fakeDb();
    await resolveMissingApplicationSnags(db, ['a:b', 'weird"key'], NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual({ resolved_at: NOW.toISOString() });
    expect(calls[0].filters).toEqual([
      ['is', 'resolved_at', null],
      ['not', 'dedupe_key', 'in:("a:b","weird\\"key")'],
    ]);
  });

  it('a clean run resolves every open snag', async () => {
    const { db, calls } = fakeDb();
    await syncApplicationSnags(db, [], NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('update');
    expect(calls[0].filters).toEqual([['is', 'resolved_at', null]]);
  });

  it('sync upserts what the run saw, then resolves the rest', async () => {
    const { db, calls } = fakeDb();
    await expect(syncApplicationSnags(db, [snag()], NOW)).resolves.toEqual({ upserted: 1 });
    expect(calls.map((call) => call.kind)).toEqual(['upsert', 'update']);
    expect(calls[1].filters).toContainEqual([
      'not',
      'dedupe_key',
      'in:("learner:enrollment-1:missing-requirement-rows")',
    ]);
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

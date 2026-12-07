import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { ensureApplicationEnrollmentLink } from '@/lib/enrollment/application-enrollment-link';

type Row = Record<string, any>;

/** Minimal chainable fake for the applications table queries the helper makes. */
function makeDb(rows: Row[], opts: { failFirstQuery?: boolean } = {}) {
  const updates: Array<{ id: string; patch: Row }> = [];
  let queryCount = 0;
  const maybeFail = () => {
    queryCount += 1;
    return opts.failFirstQuery && queryCount === 1
      ? { message: 'db offline' }
      : null;
  };
  function builder(mode: 'select' | 'update', patch?: Row) {
    const filters: Array<(r: Row) => boolean> = [];
    const b: any = {
      eq(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return b;
      },
      is(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return b;
      },
      order() {
        return b;
      },
      limit() {
        return b;
      },
      async maybeSingle() {
        const failure = maybeFail();
        if (failure) return { data: null, error: failure };
        const match = rows.filter((r) => filters.every((f) => f(r)))[0] ?? null;
        return { data: match, error: null };
      },
      then(resolve: (v: any) => void) {
        const failure = maybeFail();
        if (failure) return resolve({ data: null, error: failure });
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        if (mode === 'update') {
          for (const r of matched) {
            Object.assign(r, patch);
            updates.push({ id: r.id, patch: patch! });
          }
          return resolve({ data: null, error: null });
        }
        return resolve({ data: matched, error: null });
      },
    };
    return b;
  }
  return {
    updates,
    db: {
      from: (table: string) => {
        if (table !== 'applications') throw new Error(`unexpected table ${table}`);
        return {
          select: () => builder('select'),
          update: (patch: Row) => builder('update', patch),
        };
      },
    } as any,
  };
}

const ARGS = { userId: 'user-1', enrollmentId: 'enrollment-1', programId: 'program-1' };

describe('ensureApplicationEnrollmentLink', () => {
  it('returns the application already linked to the enrollment without writing', async () => {
    const { db, updates } = makeDb([
      { id: 'app-1', user_id: 'user-1', program_id: 'program-1', enrollment_id: 'enrollment-1' },
    ]);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result).toMatchObject({ applicationId: 'app-1', via: 'enrollment_link', healed: false });
    expect(updates).toHaveLength(0);
  });

  it('heals a NULL enrollment_id link by resolving the application via user + program (the Dec 7 signing failure)', async () => {
    const rows = [
      { id: 'app-1', user_id: 'user-1', program_id: 'program-1', enrollment_id: null },
    ];
    const { db, updates } = makeDb(rows);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result).toMatchObject({
      applicationId: 'app-1',
      via: 'user_program_fallback',
      healed: true,
      conflict: false,
    });
    expect(rows[0].enrollment_id).toBe('enrollment-1');
    expect(updates).toHaveLength(1);
    expect(updates[0].patch.enrollment_id).toBe('enrollment-1');
  });

  it('never overwrites an application linked to a different enrollment', async () => {
    const rows = [
      { id: 'app-1', user_id: 'user-1', program_id: 'program-1', enrollment_id: 'enrollment-OTHER' },
    ];
    const { db, updates } = makeDb(rows);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result.applicationId).toBeNull();
    expect(result.conflict).toBe(true);
    expect(result.healed).toBe(false);
    expect(updates).toHaveLength(0);
    expect(rows[0].enrollment_id).toBe('enrollment-OTHER');
  });

  it('does not guess when two unlinked applications match the same program', async () => {
    const { db, updates } = makeDb([
      { id: 'app-1', user_id: 'user-1', program_id: 'program-1', enrollment_id: null },
      { id: 'app-2', user_id: 'user-1', program_id: 'program-1', enrollment_id: null },
    ]);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result.applicationId).toBeNull();
    expect(result.healed).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it('does not heal an application for a different program', async () => {
    const { db, updates } = makeDb([
      { id: 'app-1', user_id: 'user-1', program_id: 'program-OTHER', enrollment_id: null },
    ]);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result.applicationId).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it('returns nulls (never throws) when the student has no application', async () => {
    const { db } = makeDb([]);
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result).toMatchObject({ applicationId: null, via: null, healed: false });
  });

  it('returns the database error instead of throwing', async () => {
    const { db } = makeDb([], { failFirstQuery: true });
    const result = await ensureApplicationEnrollmentLink(db, ARGS);
    expect(result.applicationId).toBeNull();
    expect(result.error).toBe('db offline');
  });

  it('no-ops without touching the database when ids are missing', async () => {
    const db = {
      from: () => {
        throw new Error('must not be called');
      },
    } as any;
    const result = await ensureApplicationEnrollmentLink(db, {
      userId: 'user-1',
      enrollmentId: null,
      programId: 'program-1',
    });
    expect(result.applicationId).toBeNull();
  });
});

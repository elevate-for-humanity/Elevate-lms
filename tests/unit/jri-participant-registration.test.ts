import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/enrollment/ensure-digital-binder', () => ({
  ensureDigitalBinder: vi.fn().mockResolvedValue({ binderId: 'binder-1', created: true }),
}));

import {
  ensureJriParticipantRegistration,
  isJriFundingSource,
  jriParticipantStatus,
} from '@/lib/enrollment/jri-participant';
import { createOrUpdateEnrollment } from '@/lib/enrollment-service';

/**
 * Stateful fake Supabase client covering the four tables the enrollment
 * service + JRI registration touch. Rows are stored in arrays so tests can
 * assert on final state (e.g. duplicate enrollments still produce exactly
 * one participant row).
 */
function createFakeDb(
  opts: {
    programTitle?: string | null;
    jriInsertError?: { message: string } | null;
  } = {},
) {
  const programTitle = opts.programTitle === undefined ? 'Barber Apprenticeship' : opts.programTitle;
  const programs = programTitle ? [{ id: 'program-1', title: programTitle }] : [];
  const enrollments: Record<string, any>[] = [];
  const participants: Record<string, any>[] = [];
  const profiles: Record<string, any>[] = [];
  const fromCalls: string[] = [];

  const rowsFor = (table: string) =>
    table === 'programs'
      ? programs
      : table === 'program_enrollments'
        ? enrollments
        : table === 'jri_participants'
          ? participants
          : profiles;

  const matches = (row: Record<string, any>, filters: Record<string, any>) =>
    Object.entries(filters).every(([k, v]) => row[k] === v);

  function selectChain(table: string) {
    const filters: Record<string, any> = {};
    const chain: any = {
      eq: (k: string, v: any) => {
        filters[k] = v;
        return chain;
      },
      maybeSingle: async () => ({
        data: rowsFor(table).find((r) => matches(r, filters)) ?? null,
        error: null,
      }),
      single: async () => {
        const row = rowsFor(table).find((r) => matches(r, filters));
        return row
          ? { data: row, error: null }
          : { data: null, error: { message: 'Row not found' } };
      },
    };
    return chain;
  }

  function updateChain(table: string, patch: Record<string, any>) {
    const filters: Record<string, any> = {};
    const chain: any = {
      eq: (k: string, v: any) => {
        filters[k] = v;
        return chain;
      },
      then: (resolve: (value: unknown) => unknown) => {
        rowsFor(table).forEach((r) => {
          if (matches(r, filters)) Object.assign(r, patch);
        });
        return resolve({ data: null, error: null });
      },
    };
    return chain;
  }

  const db: any = {
    from: (table: string) => {
      fromCalls.push(table);
      return {
        select: () => selectChain(table),
        update: (patch: Record<string, any>) => updateChain(table, patch),
        upsert: (payload: Record<string, any>) => {
          const idx = enrollments.findIndex(
            (r) => r.user_id === payload.user_id && r.program_id === payload.program_id,
          );
          let row: Record<string, any>;
          if (idx >= 0) {
            enrollments[idx] = { ...enrollments[idx], ...payload };
            row = enrollments[idx];
          } else {
            row = { id: `enrollment-${enrollments.length + 1}`, ...payload };
            enrollments.push(row);
          }
          return { select: () => ({ single: async () => ({ data: { id: row.id }, error: null }) }) };
        },
        insert: async (row: Record<string, any>) => {
          if (table === 'jri_participants' && opts.jriInsertError) {
            return { error: opts.jriInsertError };
          }
          rowsFor(table).push({ id: `row-${rowsFor(table).length + 1}`, ...row });
          return { error: null };
        },
      };
    },
  };

  return { db, enrollments, participants, fromCalls };
}

describe('isJriFundingSource / jriParticipantStatus', () => {
  it('recognises the canonical jri marker case-insensitively', () => {
    expect(isJriFundingSource('jri')).toBe(true);
    expect(isJriFundingSource('JRI')).toBe(true);
    expect(isJriFundingSource(' jri ')).toBe(true);
    expect(isJriFundingSource('wioa')).toBe(false);
    expect(isJriFundingSource('self_pay')).toBe(false);
    expect(isJriFundingSource(null)).toBe(false);
    expect(isJriFundingSource(undefined)).toBe(false);
  });

  it('maps enrollment statuses onto the participant status vocabulary', () => {
    expect(jriParticipantStatus('active')).toBe('active');
    expect(jriParticipantStatus('completed')).toBe('completed');
    expect(jriParticipantStatus('deposit_paid')).toBe('pending');
    expect(jriParticipantStatus('pending')).toBe('pending');
    expect(jriParticipantStatus('cancelled')).toBe('withdrawn');
    expect(jriParticipantStatus(null)).toBe('pending');
  });
});

describe('ensureJriParticipantRegistration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates the participant row for a JRI-funded enrollment', async () => {
    const { db, participants } = createFakeDb();

    const result = await ensureJriParticipantRegistration(db, {
      userId: 'student-1',
      programId: 'program-1',
      fundingSource: 'jri',
      enrollmentStatus: 'active',
      enrolledAt: '2026-12-18T10:00:00.000Z',
    });

    expect(result).toEqual({ registered: true, reason: 'created' });
    expect(participants).toHaveLength(1);
    expect(participants[0]).toMatchObject({
      user_id: 'student-1',
      program: 'Barber Apprenticeship',
      status: 'active',
      enrolled_at: '2026-12-18T10:00:00.000Z',
      employment_status: null,
    });
  });

  it('does nothing — and touches no table — for a non-JRI enrollment', async () => {
    const { db, participants, fromCalls } = createFakeDb();

    const result = await ensureJriParticipantRegistration(db, {
      userId: 'student-1',
      programId: 'program-1',
      fundingSource: 'wioa',
      enrollmentStatus: 'active',
    });

    expect(result).toEqual({ registered: false, reason: 'not_jri' });
    expect(participants).toHaveLength(0);
    expect(fromCalls).toHaveLength(0);
  });

  it('is idempotent: an existing participant row is not duplicated', async () => {
    const { db, participants } = createFakeDb();
    participants.push({
      id: 'existing-participant',
      user_id: 'student-1',
      program: 'Barber Apprenticeship',
      status: 'pending',
    });

    const result = await ensureJriParticipantRegistration(db, {
      userId: 'student-1',
      programId: 'program-1',
      fundingSource: 'jri',
      enrollmentStatus: 'active',
    });

    expect(result).toEqual({ registered: false, reason: 'already_registered' });
    expect(participants).toHaveLength(1);
  });

  it('never throws when the participant insert fails', async () => {
    const { db, participants } = createFakeDb({
      jriInsertError: { message: 'insert blew up' },
    });

    const result = await ensureJriParticipantRegistration(db, {
      userId: 'student-1',
      programId: 'program-1',
      fundingSource: 'jri',
      enrollmentStatus: 'active',
    });

    expect(result).toEqual({ registered: false, reason: 'insert_failed' });
    expect(participants).toHaveLength(0);
  });

  it('skips registration when the program has no title to key on', async () => {
    const { db, participants } = createFakeDb({ programTitle: null });

    const result = await ensureJriParticipantRegistration(db, {
      userId: 'student-1',
      programId: 'program-1',
      fundingSource: 'jri',
      enrollmentStatus: 'active',
    });

    expect(result).toEqual({ registered: false, reason: 'program_title_missing' });
    expect(participants).toHaveLength(0);
  });
});

describe('createOrUpdateEnrollment — automatic JRI registration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers the participant when a JRI enrollment is created', async () => {
    const { db, participants } = createFakeDb();

    const result = await createOrUpdateEnrollment(db, {
      userId: 'student-1',
      programId: 'program-1',
      programSlug: 'barber-apprenticeship',
      fundingSource: 'jri',
    });

    expect(result.error).toBeUndefined();
    expect(result.action).toBe('created');
    expect(participants).toHaveLength(1);
    expect(participants[0]).toMatchObject({
      user_id: 'student-1',
      program: 'Barber Apprenticeship',
      status: 'active',
    });
  });

  it('creates no participant row for a non-JRI enrollment', async () => {
    const { db, participants } = createFakeDb();

    const result = await createOrUpdateEnrollment(db, {
      userId: 'student-1',
      programId: 'program-1',
      programSlug: 'barber-apprenticeship',
      fundingSource: 'wioa',
    });

    expect(result.error).toBeUndefined();
    expect(participants).toHaveLength(0);
  });

  it('keeps exactly one participant row across duplicate enrollments', async () => {
    const { db, participants } = createFakeDb();
    const input = {
      userId: 'student-1',
      programId: 'program-1',
      programSlug: 'barber-apprenticeship',
      fundingSource: 'jri',
    };

    const first = await createOrUpdateEnrollment(db, input);
    const second = await createOrUpdateEnrollment(db, input);

    expect(first.error).toBeUndefined();
    expect(second.error).toBeUndefined();
    expect(second.action).toBe('already_active');
    expect(participants).toHaveLength(1);
  });

  it('enrollment still succeeds when participant registration fails', async () => {
    const { db, participants, enrollments } = createFakeDb({
      jriInsertError: { message: 'jri_participants unavailable' },
    });

    const result = await createOrUpdateEnrollment(db, {
      userId: 'student-1',
      programId: 'program-1',
      programSlug: 'barber-apprenticeship',
      fundingSource: 'jri',
    });

    expect(result.error).toBeUndefined();
    expect(result.id).toBeTruthy();
    expect(enrollments).toHaveLength(1);
    expect(participants).toHaveLength(0);
  });
});

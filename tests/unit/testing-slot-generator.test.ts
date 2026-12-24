import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import {
  easternWallTimeToUtcIso,
  ensureTestingSlots,
  planTestingSessions,
} from '@/lib/testing/slot-generator';

describe('eastern wall time conversion', () => {
  it('maps 10:30 a.m. Eastern to 15:30 UTC in standard time', () => {
    expect(easternWallTimeToUtcIso('2026-12-26', '10:30')).toBe('2026-12-26T15:30:00.000Z');
  });
  it('maps 10:30 a.m. Eastern to 14:30 UTC in daylight time', () => {
    expect(easternWallTimeToUtcIso('2027-07-10', '10:30')).toBe('2027-07-10T14:30:00.000Z');
  });
  it('stays on the same wall time across the spring DST boundary', () => {
    expect(easternWallTimeToUtcIso('2027-03-13', '10:30')).toBe('2027-03-13T15:30:00.000Z');
    expect(easternWallTimeToUtcIso('2027-03-16', '10:30')).toBe('2027-03-16T14:30:00.000Z');
  });
});

describe('testing session planner', () => {
  const now = new Date('2026-12-24T12:00:00.000Z'); // Thu Dec 24, 7:00 a.m. ET

  it('opens the window tomorrow and skips the closed Christmas Day', () => {
    const planned = planTestingSessions({ now, horizonDays: 7 });
    expect(planned.map((s) => s.date)).toEqual(['2026-12-26', '2026-12-29', '2026-12-30', '2026-12-31']);
  });

  it('never plans a Sunday or Monday session', () => {
    const planned = planTestingSessions({ now, horizonDays: 28 });
    for (const session of planned) {
      const day = new Date(`${session.date}T12:00:00.000Z`).getUTCDay();
      expect(day).not.toBe(0);
      expect(day).not.toBe(1);
    }
  });

  it('plans the full 28-day window at 10:30 a.m.–1:00 p.m. Eastern, capacity pattern intact', () => {
    const planned = planTestingSessions({ now, horizonDays: 28 });
    expect(planned).toHaveLength(18);
    for (const session of planned) {
      expect(session.startTime).toBe(`${session.date}T15:30:00.000Z`);
      expect(session.endTime).toBe(`${session.date}T18:00:00.000Z`);
    }
  });

  it('does not re-plan a session whose start already exists', () => {
    const planned = planTestingSessions({
      now,
      horizonDays: 28,
      existingStarts: ['2026-12-26T15:30:00.000Z'],
    });
    expect(planned).toHaveLength(17);
    expect(planned[0].date).toBe('2026-12-29');
  });
});

function fakeDb(existingStarts: string[]) {
  const inserted: any[] = [];
  const db = {
    from: vi.fn(() => {
      const chain: any = {};
      for (const method of ['select', 'eq', 'gte', 'lte']) chain[method] = vi.fn(() => chain);
      chain.then = (resolve: (value: unknown) => void) =>
        resolve({ data: existingStarts.map((start_time) => ({ start_time })), error: null });
      chain.insert = vi.fn(async (rows: any[]) => {
        inserted.push(...rows);
        return { error: null };
      });
      // insert hangs off the same builder in supabase-js; expose it on the chain root too
      return chain;
    }),
    inserted,
  };
  return db;
}

describe('ensureTestingSlots', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');

  it('inserts only the missing sessions, in the established shared pattern', async () => {
    const db = fakeDb(['2026-12-26T15:30:00.000Z']);
    const result = await ensureTestingSlots(db as any, { now });
    expect(result.created).toBe(17);
    expect(db.inserted).toHaveLength(17);
    expect(db.inserted[0]).toMatchObject({
      exam_type: 'all',
      capacity: 6,
      location: 'Elevate Testing Center — Indianapolis, IN',
      is_cancelled: false,
    });
    expect(db.inserted[0].start_time).toBe('2026-12-29T15:30:00.000Z');
  });

  it('creates nothing when the window is already fully published', async () => {
    const planned = planTestingSessions({ now });
    const db = fakeDb(planned.map((s) => s.startTime));
    const result = await ensureTestingSlots(db as any, { now });
    expect(result.created).toBe(0);
  });
});

// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import {
  INTERNAL_USAGE_DEFAULTS,
  checkInternalUsage,
  internalUsageDayStart,
  recordInternalUsageEvent,
  validateInternalWorkObject,
} from '@/lib/ai/internal-usage';

/** Minimal chainable stand-in for the two internal-usage tables. */
function fakeDb(options: {
  limits?: { daily_call_cap: number | null; daily_cost_cap_micros: number | null } | null;
  todayEvents?: { cost_micros: number }[];
}) {
  const inserted: Record<string, unknown>[] = [];
  const chain = (result: unknown) => {
    const self: Record<string, unknown> = {
      select: () => self,
      eq: () => self,
      gte: () => self,
      in: () => self,
      order: () => self,
      limit: () => self,
      maybeSingle: () => Promise.resolve(result),
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return Promise.resolve({ error: null });
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
    };
    return self;
  };
  const db = {
    from: (table: string) =>
      table === 'internal_usage_limits'
        ? chain({ data: options.limits ?? null })
        : chain({ data: options.todayEvents ?? [] }),
  };
  return { db: db as unknown as SupabaseClient, inserted };
}

const work = { kind: 'student' as const, id: 'student-123' };

describe('internal work-object binding (owner rule, Dec 29, 2026)', () => {
  it('accepts a named work object and rejects unattached or malformed ones', () => {
    expect(validateInternalWorkObject(work)).toEqual(work);
    expect(validateInternalWorkObject({ kind: 'feature', id: 'admin-ai-assistant' })).toEqual({
      kind: 'feature',
      id: 'admin-ai-assistant',
    });
    expect(validateInternalWorkObject(null)).toBeNull();
    expect(validateInternalWorkObject({ kind: 'playground', id: 'x' })).toBeNull();
    expect(validateInternalWorkObject({ kind: 'job', id: '  ' })).toBeNull();
    expect(validateInternalWorkObject('student-123')).toBeNull();
  });

  it('refuses an unattached call and records the refusal', async () => {
    const { db, inserted } = fakeDb({});
    const decision = await checkInternalUsage(db, { actorId: 'person-1', workObject: null, operation: 'test_op' });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.reason).toBe('refused_unattached');
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ actor_id: 'person-1', decision: 'refused_unattached', work_object_kind: 'unattached' });
  });

  it('allows a bound call under the allowance and reports the caps', async () => {
    const { db } = fakeDb({ todayEvents: [{ cost_micros: 100 }, { cost_micros: 200 }] });
    const decision = await checkInternalUsage(db, { actorId: 'person-1', workObject: work, operation: 'test_op' });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.usedCalls).toBe(2);
      expect(decision.usedCostMicros).toBe(300);
      expect(decision.caps.dailyCallCap).toBe(INTERNAL_USAGE_DEFAULTS.dailyCallCap);
      expect(decision.caps.overridden).toBe(false);
    }
  });

  it('stops the call at the per-person call cap and records the hit', async () => {
    const todayEvents = Array.from({ length: INTERNAL_USAGE_DEFAULTS.dailyCallCap }, () => ({ cost_micros: 0 }));
    const { db, inserted } = fakeDb({ todayEvents });
    const decision = await checkInternalUsage(db, { actorId: 'person-1', workObject: work, operation: 'test_op' });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toBe('quota_exceeded');
      expect(decision.notice).toContain('daily internal AI allowance');
    }
    expect(inserted.some((row) => row.decision === 'quota_exceeded')).toBe(true);
  });

  it('stops the call at the per-person cost cap', async () => {
    const { db } = fakeDb({ todayEvents: [{ cost_micros: INTERNAL_USAGE_DEFAULTS.dailyCostCapMicros }] });
    const decision = await checkInternalUsage(db, { actorId: 'person-1', workObject: work, operation: 'test_op' });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.reason).toBe('quota_exceeded');
  });

  it('honors the owner-set per-person override instead of the default', async () => {
    const { db } = fakeDb({
      limits: { daily_call_cap: 2, daily_cost_cap_micros: null },
      todayEvents: [{ cost_micros: 0 }, { cost_micros: 0 }],
    });
    const decision = await checkInternalUsage(db, { actorId: 'person-1', workObject: work, operation: 'test_op' });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.reason).toBe('quota_exceeded');
  });

  it('records a served call attached to its work object', async () => {
    const { db, inserted } = fakeDb({});
    const ok = await recordInternalUsageEvent(db, {
      actorId: 'person-1',
      workObject: work,
      operation: 'test_op',
      decision: 'allowed',
      inputUnits: 10,
      outputUnits: 5,
      costMicros: 42,
    });
    expect(ok).toBe(true);
    expect(inserted[0]).toMatchObject({
      actor_id: 'person-1',
      work_object_kind: 'student',
      work_object_id: 'student-123',
      decision: 'allowed',
      cost_micros: 42,
    });
  });

  it.each([
    ['2026-03-08T17:00:00Z', '2026-03-08T05:00:00.000Z'],
    ['2026-11-01T17:00:00Z', '2026-11-01T04:00:00.000Z'],
    ['2026-07-02T03:59:59Z', '2026-07-01T04:00:00.000Z'],
  ])('resets at Eastern midnight for %s', (now, expected) => {
    expect(internalUsageDayStart(new Date(now)).toISOString()).toBe(expected);
  });

  it('starts the allowance day at midnight platform time', () => {
    const start = internalUsageDayStart(new Date('2026-12-29T17:00:00Z'));
    // Dec 29, 2026 is EST (UTC-5): ET midnight is 05:00Z.
    expect(start.toISOString()).toBe('2026-12-29T05:00:00.000Z');
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getOrRunStudioTeamReview,
  StudioTeamReviewBusy,
  StudioTeamReviewLimit,
} from '@/lib/devstudio/studio-team-review-run';
import { runOwnedTeamReview, type OwnedTeamReview } from '@/lib/devstudio/owned-team-review';

vi.mock('@/lib/devstudio/owned-team-review', () => ({ runOwnedTeamReview: vi.fn() }));
const roles = ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'] as const;
const complete: OwnedTeamReview = {
  content: 'Four role responses combined',
  synthesisModel: 'owned',
  complete: true,
  roles: [...roles],
  contributions: roles.map((role) => ({ role, model: 'owned', content: role + ' response' })),
};
const input = {
  actorId: 'actor',
  organizationId: null,
  conversationId: 'conversation',
  brief: 'Review the training outline',
  signal: new AbortController().signal,
};

function memoryDB(initialBlockedWriteFailures = 0) {
  let blockedWriteFailures = initialBlockedWriteFailures;
  const rows: Array<Record<string, any>> = [];
  function from(table: string) {
    expect(table).toBe('studio_owned_team_review_runs');
    let kind = 'read';
    let values: Record<string, any> = {};
    const filters = new Map<string, unknown>();
    const execute = async () => {
      if (kind === 'insert') {
        if (
          rows.some(
            (r) => r.user_id === values.user_id && r.idempotency_key === values.idempotency_key,
          )
        )
          return { data: null, error: { code: '23505' } };
        const row = { ...values, id: 'run-' + (rows.length + 1), result: {} };
        rows.push(row);
        return { data: structuredClone(row), error: null };
      }
      const row = rows.find((r) =>
        [...filters].every(
          ([key, val]) => (key === 'context->>lease' ? r.context.lease : r[key]) === val,
        ),
      );
      if (row && kind === 'update' && values.status === 'blocked' && blockedWriteFailures > 0) {
        blockedWriteFailures -= 1;
        return {data: null, error:{code:'temporary'}};
      }
      if (row && kind === 'update') Object.assign(row, structuredClone(values));
      return { data: row ? structuredClone(row) : null, error: null };
    };
    const query = {
      select: () => query,
      single: execute,
      maybeSingle: execute,
      insert: (v: Record<string, any>) => {
        kind = 'insert';
        values = v;
        return query;
      },
      update: (v: Record<string, any>) => {
        kind = 'update';
        values = v;
        return query;
      },
      eq: (key: string, value: unknown) => {
        filters.set(key, value);
        return query;
      },
      is: (key: string, value: unknown) => {
        filters.set(key, value);
        return query;
      },
    };
    return query;
  }
  return { db: { from } as unknown as SupabaseClient, rows };
}

beforeEach(() => {
  vi.mocked(runOwnedTeamReview).mockReset().mockResolvedValue(complete);
});
afterEach(() => {
  vi.useRealTimers();
});
describe('durable owned team review', () => {
  it('reuses one completed receipt for repeated delivery and isolates actor, organization, conversation, brief and fresh submission', async () => {
    const { db, rows } = memoryDB();
    const first = await getOrRunStudioTeamReview(db, input);
    expect(await getOrRunStudioTeamReview(db, input)).toEqual(first);
    for (const variation of [
      { actorId: 'different' },
      { organizationId: 'org' },
      { conversationId: 'other' },
      { brief: 'different' },
      { submissionId: 'new' },
    ])
      expect((await getOrRunStudioTeamReview(db, { ...input, ...variation })).runId).not.toBe(
        first.runId,
      );
    expect(rows).toHaveLength(6);
    expect(runOwnedTeamReview).toHaveBeenCalledTimes(6);
  });

  it('admits only one inference for concurrent duplicate submissions', async () => {
    const { db } = memoryDB();
    let done!: (r: OwnedTeamReview) => void;
    let started!: () => void;
    const waiting = new Promise<void>((r) => {
      started = r;
    });
    vi.mocked(runOwnedTeamReview).mockImplementationOnce(async () => {
      started();
      return new Promise((r) => {
        done = r;
      });
    });
    const first = getOrRunStudioTeamReview(db, input);
    await waiting;
    await expect(getOrRunStudioTeamReview(db, input)).rejects.toBeInstanceOf(StudioTeamReviewBusy);
    done(complete);
    expect((await first).review.complete).toBe(true);
    expect(runOwnedTeamReview).toHaveBeenCalledTimes(1);
  });

  it('recovers completed roles on the same original run after an interrupted response', async () => {
    const { db, rows } = memoryDB();
    vi.mocked(runOwnedTeamReview).mockImplementationOnce(async ({ onContribution }) => {
      await onContribution?.(complete.contributions.slice(0, 2));
      throw new Error('lost client');
    });
    await expect(getOrRunStudioTeamReview(db, input)).rejects.toThrow();
    expect(rows[0].status).toBe('blocked');
    expect(rows[0].result.roles).toEqual(['PARIS', 'ELLIE']);
    const next = await getOrRunStudioTeamReview(db, input);
    expect(runOwnedTeamReview).toHaveBeenLastCalledWith(
      expect.objectContaining({
        previous: expect.objectContaining({ roles: ['PARIS', 'ELLIE'], complete: false }),
        correlationId: next.runId,
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('completed');
  });

  it('caps attempts and preserves partial results from incomplete runs', async () => {
    const { db, rows } = memoryDB();
    const partial: OwnedTeamReview = {
      ...complete,
      roles: ['PARIS'],
      contributions: complete.contributions.slice(0, 1),
      complete: false,
      content: 'Only PARIS replied',
    };
    vi.mocked(runOwnedTeamReview).mockResolvedValue(partial);
    const first = await getOrRunStudioTeamReview(db, input);
    for (let attempt = 2; attempt <= 5; attempt++) {
      expect(await getOrRunStudioTeamReview(db, input)).toEqual(first);
      expect(rows[0].context.attempt).toBe(attempt);
    }
    await expect(getOrRunStudioTeamReview(db, input)).rejects.toBeInstanceOf(StudioTeamReviewLimit);
    expect(rows[0].status).toBe('blocked');
    expect(rows[0].result).toEqual(partial);
    expect(runOwnedTeamReview).toHaveBeenCalledTimes(5);
  });

  it('recovers an interrupted failure checkpoint and keeps the original failure cause', async () => {
    const { db, rows } = memoryDB(1);
    const cause = new Error('inference unavailable');
    vi.mocked(runOwnedTeamReview).mockRejectedValueOnce(cause);
    await expect(getOrRunStudioTeamReview(db, input)).rejects.toMatchObject({cause});
    expect(rows[0].status).toBe('blocked');
    expect((await getOrRunStudioTeamReview(db, input)).review.complete).toBe(true);
    expect(rows).toHaveLength(1);
  });

  it('can complete on a third attempt using the original saved contributions', async () => {
    const { db, rows } = memoryDB();
    const partial = { ...complete, complete: false, contributions: complete.contributions.slice(0, 2) };
    vi.mocked(runOwnedTeamReview).mockResolvedValueOnce(partial).mockResolvedValueOnce(partial);
    const first = await getOrRunStudioTeamReview(db, input);
    await getOrRunStudioTeamReview(db, input);
    const last = await getOrRunStudioTeamReview(db, input);
    expect(last.runId).toBe(first.runId);
    expect(last.review.complete).toBe(true);
    expect(rows[0].context.attempt).toBe(3);
    expect(vi.mocked(runOwnedTeamReview).mock.calls[2]?.[0]?.previous).toEqual(partial);
  });

  it('rejects the stale worker after its lease is reclaimed', async () => {
    vi.useFakeTimers();
    const { db, rows } = memoryDB();
    let late!: (r: OwnedTeamReview) => void;
    let started!: () => void;
    const waiting = new Promise<void>((r) => {
      started = r;
    });
    vi.mocked(runOwnedTeamReview).mockImplementationOnce(async () => {
      started();
      return new Promise((r) => {
        late = r;
      });
    });
    const first = getOrRunStudioTeamReview(db, input);
    await waiting;
    vi.setSystemTime(Date.now() + 301_000);
    await getOrRunStudioTeamReview(db, input);
    late({ ...complete, content: 'old answer' });
    await expect(first).rejects.toThrow(/could not be confirmed/);
    expect(rows[0].result.content).toBe(complete.content);
  });
});

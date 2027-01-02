/**
 * LIZZY feed-health (Dec 23, 2026): her Dec 14–23 silence announced
 * itself nowhere. These tests pin the staleness evaluator and the
 * heartbeat/alarm recording on her ai_agents record.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  evaluateLizzyFeedHealth,
  recordLizzyFeedHealth,
  LIZZY_FEED_STALE_AFTER_MS,
} from '@/lib/ai/lizzy/feed-health';

const NOW = new Date('2026-12-23T15:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

describe('evaluateLizzyFeedHealth', () => {
  it('is healthy when the drain just ran and no backlog is stranded', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: NOW.toISOString(), lastCompletedAt: hoursAgo(1),
      claimableCount: 2, oldestClaimableAt: hoursAgo(2),
    });
    expect(health.stale).toBe(false);
    expect(health.reasons).toEqual([]);
    // Jan 1, 2027 derivation cure: a completion inside the window
    // reads 'active', not the pre-cure two-state 'idle'.
    expect(health.operationalStatus).toBe('active');
  });

  it('derives idle standby when healthy but nothing has completed inside the window', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: NOW.toISOString(), lastCompletedAt: null,
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('idle');
  });

  it('flags a stale feed when work waits and nothing completes within the window', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: NOW.toISOString(),
      lastCompletedAt: new Date(NOW.getTime() - LIZZY_FEED_STALE_AFTER_MS - 1).toISOString(),
      claimableCount: 13, oldestClaimableAt: hoursAgo(1),
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('LIZZY_FEED_STALE_WITH_BACKLOG');
  });

  it('flags a stranded backlog by the age of its oldest row', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: NOW.toISOString(), lastCompletedAt: hoursAgo(1),
      claimableCount: 3, oldestClaimableAt: hoursAgo(72),
    });
    expect(health.reasons).toContain('LIZZY_BACKLOG_STALE');
  });

  it('flags the sweeper itself when no drain heartbeat exists in the window — the Dec 14 failure shape', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: hoursAgo(9 * 24), lastCompletedAt: hoursAgo(9 * 24),
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('LIZZY_DRAIN_HEARTBEAT_MISSING');
  });

  it('an empty queue with a live heartbeat is not a feed stop', () => {
    const health = evaluateLizzyFeedHealth({
      now: NOW, lastDrainAt: NOW.toISOString(), lastCompletedAt: null,
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
  });
});

describe('recordLizzyFeedHealth', () => {
  function fakeDb({ claimable = [] as any[], completed = [] as any[], agent = { id: 'agent-lizzy', metadata: {} } as any } = {}) {
    const updates: any[] = [];
    const notifications: any[] = [];
    const db = {
      from: vi.fn((table: string) => {
        if (table === 'ai_agents') {
          const q: any = {
            select: () => q, eq: () => q,
            maybeSingle: async () => ({ data: agent, error: null }),
            update: (patch: any) => { updates.push(patch); return { eq: async () => ({ error: null }) }; },
          };
          return q;
        }
        if (table === 'ai_tasks') {
          const q: any = {
            select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q,
            then: (resolve: any) => {
              // claimable query is the one with .in(); the completion query is not
              const isClaimable = q.__claimable === true;
              resolve({ data: isClaimable ? claimable : completed, error: null });
            },
          };
          q.in = () => { q.__claimable = true; return q; };
          return q;
        }
        if (table === 'notifications') {
          return { upsert: async (row: any) => { notifications.push(row); return { error: null }; } };
        }
        throw new Error(`unexpected table ${table}`);
      }),
    };
    return { db: db as never, updates, notifications };
  }

  it('records the heartbeat on the ai_agents record and stays quiet when healthy', async () => {
    const { db, updates, notifications } = fakeDb({
      claimable: [{ id: 't1', created_at: hoursAgo(1), status: 'queued', agent_type: 'LIZZY' }],
      completed: [{ completed_at: hoursAgo(1) }],
      agent: { id: 'agent-lizzy', metadata: { lizzy_feed: { last_drain_at: hoursAgo(0.05) } } },
    });
    const health = await recordLizzyFeedHealth(db, NOW);
    expect(health.recorded).toBe(true);
    expect(health.stale).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0].metadata.lizzy_feed).toMatchObject({ claimable: 1, stale: false });
    // Jan 1, 2027 derivation cure: completed an hour ago = 'active'.
    expect(updates[0].status).toBe('active');
    expect(notifications).toHaveLength(0);
  });

  it('does not charge LIZZY with rows the drain may not claim (Jan 1, 2027 eligibility cure)', async () => {
    // The Jan 1, 2027 production shape: every waiting row was
    // ineligible — Studio-bound or automatic-mode — while LIZZY was
    // completing work. The pre-cure count charged all of them to
    // her as stranded backlog and pinned her at a false 'error'.
    const { db, updates, notifications } = fakeDb({
      claimable: [
        { id: 't1', created_at: hoursAgo(72), status: 'queued', agent_type: 'LIZZY', studio_run_id: 'run-1' },
        { id: 't2', created_at: hoursAgo(72), status: 'queued', agent_type: 'LIZZY', tool_input: { __executionMode: 'automatic' } },
        { id: 't3', created_at: hoursAgo(72), status: 'queued', agent_type: 'LIZZY', approval_status: 'approved' },
      ],
      completed: [{ completed_at: hoursAgo(1) }],
      agent: { id: 'agent-lizzy', metadata: { lizzy_feed: { last_drain_at: hoursAgo(0.05) } } },
    });
    const health = await recordLizzyFeedHealth(db, NOW);
    expect(health.stale).toBe(false);
    expect(health.claimableCount).toBe(0);
    expect(updates[0].metadata.lizzy_feed).toMatchObject({ claimable: 0, ineligible_waiting: 3, stale: false });
    expect(updates[0].status).toBe('active');
    expect(notifications).toHaveLength(0);
  });

  it('raises the daily alarm and marks the agent record when stale with a backlog', async () => {
    const { db, updates, notifications } = fakeDb({
      claimable: [{ id: 't1', created_at: hoursAgo(72), status: 'queued', agent_type: 'LIZZY' }],
      completed: [{ completed_at: hoursAgo(72) }],
      agent: { id: 'agent-lizzy', metadata: {} },
    });
    const health = await recordLizzyFeedHealth(db, NOW);
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('LIZZY_FEED_STALE_WITH_BACKLOG');
    expect(updates[0].status).toBe('error');
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ type: 'lizzy_feed_stale', idempotency_key: 'lizzy-feed-stale:2026-12-23' });
  });

  it('reports recorded:false instead of papering over a missing agent row', async () => {
    const { db } = fakeDb({ agent: null });
    const health = await recordLizzyFeedHealth(db, NOW);
    expect(health.recorded).toBe(false);
  });
});

/**
 * Lane feed health for ELLIE + ZORA (Jan 1, 2027): before this
 * module the two lanes drained real work with no watchdog at all —
 * their ai_agents status was the static seed value ('idle') while
 * they completed tasks, and a lane stop would have been silent.
 * These tests pin the evaluator's derived status (error / active /
 * idle from execution evidence) and the heartbeat recording,
 * including the shared drain-eligibility definition of "claimable".
 */
import { describe, expect, it, vi } from 'vitest';
import {
  evaluateLaneFeedHealth,
  recordLaneFeedHealth,
} from '@/lib/ai/lanes/feed-health';

vi.mock('server-only', () => ({}));

const NOW = new Date('2027-01-01T14:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

describe('evaluateLaneFeedHealth', () => {
  it('derives active from a recent completion with a fresh heartbeat', () => {
    const health = evaluateLaneFeedHealth('ZORA', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: minutesAgo(4),
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('active');
  });

  it('derives idle standby when healthy but nothing completed inside the window', () => {
    const health = evaluateLaneFeedHealth('ELLIE', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: null,
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('idle');
  });

  it('flags a missing drain heartbeat as error — the silent-stop shape', () => {
    const health = evaluateLaneFeedHealth('ELLIE', {
      now: NOW, lastDrainAt: hoursAgo(9 * 24), lastCompletedAt: hoursAgo(9 * 24),
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('ELLIE_DRAIN_HEARTBEAT_MISSING');
    expect(health.operationalStatus).toBe('error');
  });

  it('flags eligible work stranded past the window', () => {
    const health = evaluateLaneFeedHealth('ZORA', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: hoursAgo(1),
      claimableCount: 2, oldestClaimableAt: hoursAgo(72),
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('ZORA_BACKLOG_STALE');
  });
});

describe('recordLaneFeedHealth', () => {
  function fakeDb({ claimable = [] as any[], completed = [] as any[], agent = { id: 'agent-zora', metadata: {} } as any } = {}) {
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
            select: () => q, eq: () => q, order: () => q, limit: () => q,
            in: () => { q.__claimable = true; return q; },
            then: (resolve: any) => {
              resolve({ data: q.__claimable ? claimable : completed, error: null });
            },
          };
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

  it('records the heartbeat, derives active, and stays quiet when the lane is working', async () => {
    const { db, updates, notifications } = fakeDb({
      claimable: [],
      completed: [{ completed_at: minutesAgo(4) }],
      agent: { id: 'agent-zora', metadata: { zora_feed: { last_drain_at: minutesAgo(5) } } },
    });
    const health = await recordLaneFeedHealth(db, 'ZORA', NOW);
    expect(health.recorded).toBe(true);
    expect(health.stale).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0].status).toBe('active');
    expect(updates[0].metadata.zora_feed).toMatchObject({ claimable: 0, stale: false, operational_status: 'active' });
    expect(notifications).toHaveLength(0);
  });

  it('does not charge the lane with rows its drain may not claim', async () => {
    const { db, updates } = fakeDb({
      claimable: [
        { id: 't1', created_at: hoursAgo(72), status: 'queued', agent_type: 'ELLIE', studio_run_id: 'run-1' },
        { id: 't2', created_at: hoursAgo(72), status: 'queued', agent_type: 'ELLIE', tool_input: { __executionMode: 'automatic' } },
      ],
      completed: [{ completed_at: hoursAgo(1) }],
      agent: { id: 'agent-ellie', metadata: { ellie_feed: { last_drain_at: minutesAgo(5) } } },
    });
    const health = await recordLaneFeedHealth(db, 'ELLIE', NOW);
    expect(health.claimableCount).toBe(0);
    expect(health.stale).toBe(false);
    expect(updates[0].metadata.ellie_feed).toMatchObject({ claimable: 0, ineligible_waiting: 2 });
  });

  it('alarms once a day when eligible work is stranded', async () => {
    const { db, updates, notifications } = fakeDb({
      claimable: [{ id: 't1', created_at: hoursAgo(72), status: 'queued', agent_type: 'ZORA' }],
      completed: [{ completed_at: hoursAgo(72) }],
      agent: { id: 'agent-zora', metadata: { zora_feed: { last_drain_at: minutesAgo(5) } } },
    });
    const health = await recordLaneFeedHealth(db, 'ZORA', NOW);
    expect(health.stale).toBe(true);
    expect(updates[0].status).toBe('error');
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ type: 'alert', idempotency_key: 'zora-feed-stale:2027-01-01' });
    expect(notifications[0].metadata).toMatchObject({ kind: 'zora_feed_stale' });
  });

  it('reports recorded:false instead of papering over a missing agent row', async () => {
    const { db } = fakeDb({ agent: null });
    const health = await recordLaneFeedHealth(db, 'ELLIE', NOW);
    expect(health.recorded).toBe(false);
  });
});

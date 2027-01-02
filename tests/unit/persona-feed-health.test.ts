/**
 * Builder-persona feed health (Jan 2, 2027, Crew 3 item 2): before
 * this module the ten Dev Studio builder personas executed real
 * work (ai_tasks.agent_id) with no watchdog at all — their
 * ai_agents status was the static seed value ('idle') regardless of
 * what they had actually done, and a persona stop would have been
 * silent. These tests pin the evaluator's derived status and the
 * agent_id-keyed heartbeat recording.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  BUILDER_PERSONA_SLUGS,
  evaluatePersonaFeedHealth,
  recordPersonaFeedHealth,
} from '@/lib/ai/personas/feed-health';

vi.mock('server-only', () => ({}));

const NOW = new Date('2027-01-02T05:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

describe('evaluatePersonaFeedHealth', () => {
  it('covers exactly the ten builder personas from the census', () => {
    expect(BUILDER_PERSONA_SLUGS).toHaveLength(10);
    expect(BUILDER_PERSONA_SLUGS).toContain('ai-developer');
    expect(BUILDER_PERSONA_SLUGS).toContain('ai-architect');
  });

  it('derives active from a fresh completion with a fresh heartbeat', () => {
    const health = evaluatePersonaFeedHealth('ai-developer', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: minutesAgo(4),
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('active');
  });

  it('derives idle standby when healthy but nothing completed inside the window', () => {
    const health = evaluatePersonaFeedHealth('ai-qa-tester', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: null,
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('idle');
  });

  it('flags the ai-developer shape: an old last completion is not activity', () => {
    // ai-developer's real record on Jan 2, 2027: 319 tasks, last
    // completed Dec 29, 2026 — outside the 24h window, so a fresh
    // heartbeat alone derives idle, never active.
    const health = evaluatePersonaFeedHealth('ai-developer', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: '2026-12-29T08:00:46.264Z',
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(false);
    expect(health.operationalStatus).toBe('idle');
  });

  it('flags a missing drain heartbeat as error — the silent-stop shape', () => {
    const health = evaluatePersonaFeedHealth('ai-lms-builder', {
      now: NOW, lastDrainAt: null, lastCompletedAt: null,
      claimableCount: 0, oldestClaimableAt: null,
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('AI_LMS_BUILDER_DRAIN_HEARTBEAT_MISSING');
    expect(health.operationalStatus).toBe('error');
  });

  it('flags waiting work stranded past the window', () => {
    const health = evaluatePersonaFeedHealth('ai-developer', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: hoursAgo(1),
      claimableCount: 3, oldestClaimableAt: hoursAgo(72),
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('AI_DEVELOPER_BACKLOG_STALE');
    expect(health.operationalStatus).toBe('error');
  });

  it('flags a backlog whose persona never completed anything', () => {
    const health = evaluatePersonaFeedHealth('ai-debugger', {
      now: NOW, lastDrainAt: minutesAgo(5), lastCompletedAt: null,
      claimableCount: 1, oldestClaimableAt: minutesAgo(10),
    });
    expect(health.stale).toBe(true);
    expect(health.reasons).toContain('AI_DEBUGGER_FEED_STALE_WITH_BACKLOG');
  });
});

describe('recordPersonaFeedHealth', () => {
  function fakeDb({ waiting = [] as any[], completed = [] as any[], agent = { id: 'agent-ai-developer', metadata: {} } as any } = {}) {
    const updates: any[] = [];
    const notifications: any[] = [];
    const taskQueries: any[] = [];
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
            select: () => q,
            eq: (col: string, val: any) => { q.__eq = { ...(q.__eq ?? {}), [col]: val }; return q; },
            in: () => { q.__waiting = true; return q; },
            order: () => q, limit: () => q,
            then: (resolve: any) => {
              taskQueries.push(q.__eq);
              resolve({ data: q.__waiting ? waiting : completed, error: null });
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
    return { db, updates, notifications, taskQueries };
  }

  it('keys its facts on ai_tasks.agent_id and writes the derived status + feed heartbeat', async () => {
    const { db, updates, taskQueries } = fakeDb({
      completed: [{ completed_at: minutesAgo(30) }],
      agent: { id: 'agent-ai-developer', metadata: { 'ai-developer_feed': { last_drain_at: minutesAgo(5) } } },
    });
    const health = await recordPersonaFeedHealth(db as never, 'ai-developer', NOW);
    expect(health.recorded).toBe(true);
    expect(health.operationalStatus).toBe('active');
    // Both task reads are keyed on the persona's agent_id, never agent_type.
    expect(taskQueries.length).toBe(2);
    for (const eq of taskQueries) {
      expect(eq.agent_id).toBe('agent-ai-developer');
      expect(eq.agent_type).toBeUndefined();
    }
    expect(updates).toHaveLength(1);
    expect(updates[0].status).toBe('active');
    expect(updates[0].metadata['ai-developer_feed'].operational_status).toBe('active');
    expect(updates[0].metadata['ai-developer_feed'].last_completed_at).toBe(minutesAgo(30));
  });

  it('raises the daily stale alarm only when stale with work waiting', async () => {
    const { db, notifications } = fakeDb({
      waiting: [{ id: 't1', created_at: hoursAgo(72) }],
      completed: [{ completed_at: hoursAgo(1) }],
      agent: { id: 'agent-ai-developer', metadata: { 'ai-developer_feed': { last_drain_at: minutesAgo(5) } } },
    });
    const health = await recordPersonaFeedHealth(db as never, 'ai-developer', NOW);
    expect(health.stale).toBe(true);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe('alert');
    expect(notifications[0].metadata.kind).toBe('ai-developer_feed_stale');
    expect(notifications[0].idempotency_key).toBe('ai-developer-feed-stale:2027-01-02');
  });

  it('reports a missing ai_agents row as recorded:false and writes nothing', async () => {
    const { db, updates } = fakeDb({ agent: null });
    const health = await recordPersonaFeedHealth(db as never, 'ai-website-manager', NOW);
    expect(health.recorded).toBe(false);
    expect(updates).toHaveLength(0);
  });
});

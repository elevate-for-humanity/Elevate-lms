import { expect, it, vi } from 'vitest';
import {
  evaluateParisFeedHealth,
  recordParisFeedHealth,
  PARIS_TICK_STALE_AFTER_MS,
} from '@/lib/ai/paris/feed-health';

vi.mock('server-only', () => ({}));

const NOW = new Date('2026-12-23T12:00:00.000Z');
const fresh = new Date(NOW.getTime() - 5 * 60 * 1000).toISOString();
const stale = new Date(NOW.getTime() - (PARIS_TICK_STALE_AFTER_MS + 60 * 1000)).toISOString();

it('evaluator: a fresh tick with execution activity is healthy', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: fresh, waitingCount: 3, lastExecutionAt: fresh,
  });
  expect(health.stale).toBe(false);
  expect(health.reasons).toEqual([]);
});

it('evaluator: status derivation — fresh tick with a recent execution claim reads active (Jan 1, 2027 cure)', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: fresh, waitingCount: 3, lastExecutionAt: fresh,
  });
  expect(health.operationalStatus).toBe('active');
});

it('evaluator: status derivation — fresh tick, nothing waiting, no recent execution reads idle standby, not error', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: fresh, waitingCount: 0, lastExecutionAt: stale,
  });
  expect(health.stale).toBe(false);
  expect(health.operationalStatus).toBe('idle');
});

it('evaluator: status derivation — stale evidence reads error', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: stale, waitingCount: 0, lastExecutionAt: fresh,
  });
  expect(health.operationalStatus).toBe('error');
});

it('evaluator: a tick older than three missed cadences is stale even with nothing waiting', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: stale, waitingCount: 0, lastExecutionAt: fresh,
  });
  expect(health.stale).toBe(true);
  expect(health.reasons).toContain('PARIS_TICK_STALE');
});

it('evaluator: no tick ever recorded is stale', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: null, waitingCount: 0, lastExecutionAt: null,
  });
  expect(health.stale).toBe(true);
  expect(health.reasons).toContain('PARIS_TICK_STALE');
});

it('evaluator: waiting repairs with no execution ever is the diseased pattern', () => {
  const health = evaluateParisFeedHealth({
    now: NOW, lastTickAt: fresh, waitingCount: 129, lastExecutionAt: null,
  });
  expect(health.stale).toBe(true);
  expect(health.reasons).toContain('PARIS_WAITING_WITHOUT_EXECUTION');
  expect(health.reasons).not.toContain('PARIS_TICK_STALE');
});

function fixtureDb(state: {
  lastTickAt: string | null;
  waiting: number;
  lastExecutionAt: string | null;
  priorFeed?: Record<string, unknown> | null;
}) {
  const agent: any = { id: 'agent-paris', metadata: state.priorFeed ? { paris_feed: state.priorFeed } : {} };
  const updates: any[] = [];
  const notifications: any[] = [];
  const db = {
    from(table: string) {
      const q: any = {
        _mode: 'select',
        select() { return q; },
        eq() { return q; },
        in() { return q; },
        order() { return q; },
        limit() { return q; },
        maybeSingle: async () => ({ data: table === 'ai_agents' ? agent : null, error: null }),
        update(values: any) { q._mode = 'update'; q._values = values; return q; },
        upsert(values: any) { notifications.push(values); return Promise.resolve({ error: null }); },
        then(resolve: any) {
          if (q._mode === 'update') {
            updates.push(q._values);
            Object.assign(agent, q._values);
            return Promise.resolve(resolve({ data: null, error: null }));
          }
          if (table === 'ai_agents') return Promise.resolve(resolve({ data: [agent], error: null }));
          if (table === 'paris_autopilot_policy') {
            return Promise.resolve(resolve({ data: state.lastTickAt ? [{ last_tick_at: state.lastTickAt }] : [], error: null }));
          }
          if (table === 'paris_code_repairs') {
            return Promise.resolve(resolve({ data: Array.from({ length: state.waiting }, (_, i) => ({ id: `r${i}` })), error: null }));
          }
          if (table === 'paris_execution_runs') {
            return Promise.resolve(resolve({ data: state.lastExecutionAt ? [{ claimed_at: state.lastExecutionAt }] : [], error: null }));
          }
          return Promise.resolve(resolve({ data: [], error: null }));
        },
      };
      return q;
    },
  };
  return { db, agent, updates, notifications };
}

it('record: healthy tick with execution activity persists the heartbeat, reads active, and stays silent', async () => {
  const { db, agent, updates, notifications } = fixtureDb({ lastTickAt: fresh, waiting: 2, lastExecutionAt: fresh });
  const health = await recordParisFeedHealth(db as any, NOW);
  expect(health.stale).toBe(false);
  expect(health.recorded).toBe(true);
  expect(health.refired).toBe(false);
  expect(notifications).toHaveLength(0);
  expect(updates).toHaveLength(1);
  // Jan 1, 2027 derivation cure: a PARIS that ticked AND executed
  // inside the window reports 'active' — the pre-cure contract
  // wrote 'idle' here, indistinguishable from a stopped PARIS.
  expect(agent.status).toBe('active');
  expect(agent.metadata.paris_feed).toMatchObject({ stale: false, waiting: 2, last_tick_at: fresh, operational_status: 'active' });
});

it('record: a killed tick is detected and surfaced as a defect — and NO tick is dispatched (owner order, Dec 26, 2026)', async () => {
  const { db, agent, notifications } = fixtureDb({ lastTickAt: stale, waiting: 129, lastExecutionAt: null });
  const health = await recordParisFeedHealth(db as any, NOW);
  expect(health.stale).toBe(true);
  expect(health.reasons).toEqual(expect.arrayContaining(['PARIS_TICK_STALE', 'PARIS_WAITING_WITHOUT_EXECUTION']));
  // The watchdog reports; it never mints another queued run. The
  // workflow's own 10-minute schedule is the only tick source.
  expect(health.refired).toBe(false);
  expect(agent.status).toBe('error');
  expect(agent.metadata.paris_feed).toMatchObject({ stale: true, last_refire_at: null });
  expect(notifications).toHaveLength(1);
  expect(notifications[0]).toMatchObject({ type: 'paris_feed_stale', idempotency_key: 'paris-feed-stale:2026-12-23' });
  expect(notifications[0].message).toContain('does not dispatch extra ticks');
});

it('record: a prior refire stamp is carried forward as history, never advanced', async () => {
  const prior = new Date(NOW.getTime() - 5 * 60 * 1000).toISOString();
  const { db, agent } = fixtureDb({
    lastTickAt: stale, waiting: 5, lastExecutionAt: null,
    priorFeed: { last_refire_at: prior },
  });
  const health = await recordParisFeedHealth(db as any, NOW);
  expect(health.stale).toBe(true);
  expect(health.refired).toBe(false);
  expect(agent.metadata.paris_feed.last_refire_at).toBe(prior);
});

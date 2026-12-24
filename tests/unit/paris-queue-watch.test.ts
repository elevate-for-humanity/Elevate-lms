import { expect, it, vi } from 'vitest';
import {
  evaluateQueueWatch,
  recordQueueWatch,
  QUEUE_STUCK_AFTER_MS,
  DEPLOY_STALE_AFTER_MS,
  type QueueRunFact,
} from '@/lib/ai/paris/queue-watch';

vi.mock('server-only', () => ({}));

const NOW = new Date('2026-12-24T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const run = (over: Partial<QueueRunFact>): QueueRunFact => ({
  id: 1,
  workflow: 'paris-code-repair.yml',
  status: 'queued',
  conclusion: null,
  createdAt: ago(60 * 1000),
  event: 'schedule',
  ...over,
});

it('evaluator: a fresh queue is healthy', () => {
  const v = evaluateQueueWatch({ now: NOW, runs: [run({})], liveSha: null });
  expect(v.incidents).toEqual([]);
});

it('evaluator: a critical run queued past the threshold is an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ createdAt: ago(QUEUE_STUCK_AFTER_MS + 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toHaveLength(1);
  expect(v.incidents[0]).toMatchObject({ kind: 'queue_stuck', runId: 1, key: 'queue-stuck:1' });
});

it('evaluator: a non-critical workflow can sit without an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ workflow: 'some-experiment.yml', createdAt: ago(60 * 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toEqual([]);
});

it('evaluator: a started run is never an incident however old', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ status: 'in_progress', createdAt: ago(120 * 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toEqual([]);
});

it('evaluator: live lagging the main tip past the deploy threshold is an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ id: 9, workflow: 'CI', status: 'completed', conclusion: 'success', event: 'push', headSha: 'abc123', createdAt: ago(DEPLOY_STALE_AFTER_MS + 60_000) })],
    liveSha: 'old999',
  });
  expect(v.mainSha).toBe('abc123');
  expect(v.incidents).toEqual([
    expect.objectContaining({ kind: 'deploy_stale', key: 'deploy-stale:abc123' }),
  ]);
});

it('evaluator: live equal to the tip is healthy; unknown live is not an incident', () => {
  const push = run({ id: 9, workflow: 'CI', status: 'completed', conclusion: 'success', event: 'push', headSha: 'abc123', createdAt: ago(DEPLOY_STALE_AFTER_MS + 60_000) });
  expect(evaluateQueueWatch({ now: NOW, runs: [push], liveSha: 'abc123' }).incidents).toEqual([]);
  expect(evaluateQueueWatch({ now: NOW, runs: [push], liveSha: null }).incidents).toEqual([]);
});

function fixtureDb(priorWatch?: Record<string, unknown> | null) {
  const agent: any = { id: 'agent-paris', metadata: priorWatch ? { queue_watch: priorWatch } : {} };
  const updates: any[] = [];
  const notifications: any[] = [];
  const db = {
    from(table: string) {
      const q: any = {
        _mode: 'select',
        select() { return q; },
        eq() { return q; },
        maybeSingle: async () => ({ data: table === 'ai_agents' ? agent : null, error: null }),
        update(values: any) { q._mode = 'update'; q._values = values; return q; },
        upsert(values: any) { notifications.push(values); return Promise.resolve({ error: null }); },
        then(resolve: any) {
          if (q._mode === 'update') {
            updates.push(q._values);
            Object.assign(agent, q._values);
            return Promise.resolve(resolve({ data: null, error: null }));
          }
          return Promise.resolve(resolve({ data: [], error: null }));
        },
      };
      return q;
    },
  };
  return { db, agent, updates, notifications };
}

it('record: a stuck tick run is cancelled, re-dispatched, woken, and notified once', async () => {
  const { db, agent, notifications } = fixtureDb();
  const calls: string[] = [];
  const stuck = run({ createdAt: ago(QUEUE_STUCK_AFTER_MS + 5 * 60_000) });
  const verdict = await recordQueueWatch(db as any, NOW, {
    listRuns: async () => [stuck],
    fetchLiveSha: async () => null,
    cancelRun: async (id) => { calls.push(`cancel:${id}`); },
    dispatch: async (file) => { calls.push(`dispatch:${file}`); },
    listJobs: async () => [{ id: 555, status: 'queued' }],
    wake: async (jobId) => { calls.push(`wake:${jobId}`); },
  });
  expect(verdict.remedied).toEqual(['queue-stuck:1']);
  expect(calls).toEqual(['cancel:1', 'dispatch:paris-code-repair.yml', 'wake:555']);
  expect(notifications).toHaveLength(1);
  expect(notifications[0]).toMatchObject({ type: 'queue_watch_stuck', idempotency_key: 'queue-stuck:1' });
  expect(agent.metadata.queue_watch.remedied).toEqual(['queue-stuck:1']);
});

it('record: the remedy guard suppresses a second remedy inside the window', async () => {
  const { db, notifications } = fixtureDb({ remedies: { 'queue-stuck:1': ago(5 * 60_000) } });
  let acted = 0;
  const verdict = await recordQueueWatch(db as any, NOW, {
    listRuns: async () => [run({ createdAt: ago(QUEUE_STUCK_AFTER_MS + 5 * 60_000) })],
    fetchLiveSha: async () => null,
    cancelRun: async () => { acted++; },
    dispatch: async () => { acted++; },
    listJobs: async () => [],
    wake: async () => { acted++; },
  });
  expect(verdict.incidents).toHaveLength(1);
  expect(verdict.remedied).toEqual([]);
  expect(acted).toBe(0);
  expect(notifications).toHaveLength(0);
});

it('record: a stale deploy re-dispatches coordination only', async () => {
  const { db } = fixtureDb();
  const calls: string[] = [];
  const verdict = await recordQueueWatch(db as any, NOW, {
    listRuns: async () => [run({ id: 9, workflow: 'CI', status: 'completed', conclusion: 'success', event: 'push', headSha: 'abc123', createdAt: ago(DEPLOY_STALE_AFTER_MS + 60_000) })],
    fetchLiveSha: async () => 'old999',
    cancelRun: async () => { calls.push('cancel'); },
    dispatch: async (file) => { calls.push(`dispatch:${file}`); },
    listJobs: async () => [],
    wake: async () => { calls.push('wake'); },
  });
  expect(verdict.remedied).toEqual(['deploy-stale:abc123']);
  expect(calls).toEqual(['dispatch:google-unified-deploy.yml']);
});

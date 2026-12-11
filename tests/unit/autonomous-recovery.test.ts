import { describe, expect, it } from 'vitest';
// @ts-ignore -- plain .mjs modules under test
import { QUEUE_POLICIES, backoffMs, classifyRecord, normalizeStatus } from '@/lib/recovery/autonomous-recovery.mjs';
// @ts-ignore -- plain .mjs modules under test
import { sweepAllQueues, sweepQueue } from '@/lib/recovery/autonomous-recovery-sweeper.mjs';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const H = 3_600_000;
const D = 24 * H;

/**
 * In-memory adapter with the same semantics as the Supabase adapter:
 * claim is a CAS on (status, updated_at); recordEvent dedupes on the
 * disposition signature; retry/reclaim preserves worker counters and
 * requeues with backoff; escalate fails the row with a reason where
 * the queue has a failure state, and is visibility-only for
 * awaiting-approval rows and for Paris repairs.
 */
function makeStore(rowsByQueue: Record<string, any[]>) {
  const store = new Map<string, Map<string, any>>();
  for (const [q, rows] of Object.entries(rowsByQueue)) {
    store.set(q, new Map(rows.map((r) => [r.id, { ...r }])));
  }
  const events: any[] = [];
  const adapter = {
    events,
    store,
    async listCandidates(queue: string) {
      return [...(store.get(queue)?.values() ?? [])].map((r) => ({ ...r }));
    },
    async recordEvent(event: any) {
      if (events.some((e) => e.signature === event.signature)) return false;
      events.push({ ...event });
      return true;
    },
    async claim(queue: string, row: any, sweeperId: string) {
      const current = store.get(queue)?.get(row.id);
      if (!current || current.status !== row.status || current.updated_at !== row.updated_at) return false;
      current.updated_at = new Date(NOW).toISOString();
      current._claimedBy = sweeperId;
      return true;
    },
    async applyDisposition(queue: string, row: any, disposition: any) {
      const current = store.get(queue)!.get(row.id);
      const policy = QUEUE_POLICIES[queue];
      if (disposition.action === 'escalate' && (disposition.kind === 'awaiting' || queue === 'paris_code_repairs')) return;
      if (disposition.action === 'retry' || disposition.action === 'reclaim') {
        current.status = policy.queuedStatus;
        if (queue === 'ultimate_course_builds') current.recovery_attempts += 1;
        current.lease_owner = null;
        current.lease_expires_at = null;
      } else {
        current.status = policy.failedStatus;
        if (policy.failureReasonField) current[policy.failureReasonField] = disposition.reason;
        if (queue === 'ultimate_course_builds') current.recovery_attempts += 1;
      }
      current.updated_at = new Date(NOW).toISOString();
    },
  };
  return adapter;
}

const strandFixtures = () => ({
  ai_tasks: [
    // 19 LIZZY tasks queued since Oct (live baseline §6)
    { id: 'ai-q1', status: 'queued', attempts: 0, max_attempts: 3, created_at: iso(40 * D), updated_at: iso(40 * D) },
    // gateway spelling of the same strand
    { id: 'ai-q2', status: 'QUEUED', attempts: 1, max_attempts: 3, created_at: iso(30 * D), updated_at: iso(30 * D) },
    // 2024 spelling, no attempts column at all
    { id: 'ai-q3', status: 'pending', _attemptsVirtual: true, created_at: iso(20 * D), updated_at: iso(20 * D) },
    // 4 running stuck since Nov 23-24
    { id: 'ai-r1', status: 'running', attempts: 1, max_attempts: 3, created_at: iso(13 * D), updated_at: iso(13 * D), started_at: iso(13 * D) },
    { id: 'ai-r2', status: 'IN_PROGRESS', attempts: 0, max_attempts: 3, created_at: iso(12 * D), updated_at: iso(12 * D) },
  ],
  ultimate_build_jobs: [
    // 70 queued, queue frozen since Nov 9
    { id: 'uj-q1', status: 'queued', attempts: 0, max_attempts: 5, available_at: iso(30 * D), created_at: iso(30 * D), updated_at: iso(30 * D) },
    // running with an expired lease
    { id: 'uj-r1', status: 'running', attempts: 2, max_attempts: 5, lease_owner: 'dead-worker', lease_expires_at: iso(2 * D), heartbeat_at: iso(2 * D), created_at: iso(10 * D), updated_at: iso(2 * D) },
  ],
  ultimate_course_builds: [
    // 6 running since Oct 13 - Nov 6
    { id: 'ub-r1', status: 'running', recovery_attempts: 0, findings: [], created_at: iso(50 * D), updated_at: iso(50 * D) },
  ],
  agentic_build_tasks: [
    // 12 queued since Sep 22
    { id: 'ag-q1', status: 'queued', attempt_count: 0, max_attempts: 3, next_attempt_at: iso(70 * D), created_at: iso(70 * D) },
    { id: 'ag-r1', status: 'running', attempt_count: 1, max_attempts: 3, lease_owner: 'gone', lease_expires_at: iso(3 * D), heartbeat_at: iso(3 * D), created_at: iso(60 * D), started_at: iso(3 * D) },
  ],
  paris_code_repairs: [
    // the 1 queued repair the idle monitor never dispatched
    { id: 'pr-q1', status: 'queued', attempt_count: 0, created_at: iso(2 * D), updated_at: iso(2 * D) },
    { id: 'pr-r1', status: 'patching', attempt_count: 1, created_at: iso(10 * D), updated_at: iso(10 * D), dispatched_at: iso(10 * D) },
  ],
});

describe('status normalisation across both ai_tasks definitions', () => {
  it('maps gateway, 2024 and live Dev Studio spellings to the same states', () => {
    expect(normalizeStatus('QUEUED')).toBe('queued');
    expect(normalizeStatus('pending')).toBe('queued');
    expect(normalizeStatus('IN_PROGRESS')).toBe('running');
    expect(normalizeStatus('PENDING_APPROVAL')).toBe('awaiting');
    expect(normalizeStatus('awaiting_approval')).toBe('awaiting');
    expect(normalizeStatus('blocked')).toBe('blocked');
    expect(normalizeStatus('verified')).toBe('terminal');
  });
  it('backs off exponentially and caps at 6h', () => {
    expect(backoffMs(0)).toBe(300_000);
    expect(backoffMs(2)).toBe(1_200_000);
    expect(backoffMs(99)).toBe(6 * H);
  });
});

describe('fixture strands of every class are dispositioned per policy', () => {
  it('sweeps all five queues', async () => {
    const adapter = makeStore(strandFixtures());
    const result = await sweepAllQueues(adapter, { now: NOW, sweeperId: 'test-1' });
    const byQueue = Object.fromEntries(result.queues.map((q) => [q.queue, q]));

    // Only legacy tasks have a separate, event-derived retry budget.
    expect(byQueue.ai_tasks.retried).toBe(1);
    expect(byQueue.ai_tasks.reclaimed).toBe(0);
    expect(byQueue.ai_tasks.escalated).toBe(4);
    expect(adapter.store.get('ai_tasks')!.get('ai-q1').status).toBe('queued');
    expect(adapter.store.get('ai_tasks')!.get('ai-q1').attempts).toBe(0);
    expect(adapter.store.get('ai_tasks')!.get('ai-r1').status).toBe('running');

    // ultimate jobs: queued unchanged, expired lease reclaimed
    expect(byQueue.ultimate_build_jobs.retried).toBe(0);
    expect(byQueue.ultimate_build_jobs.escalated).toBe(1);
    expect(byQueue.ultimate_build_jobs.reclaimed).toBe(1);
    expect(adapter.store.get('ultimate_build_jobs')!.get('uj-r1').lease_owner).toBeNull();

    // course builds: one reclaim (ceiling is 1), back to running/claimable
    expect(byQueue.ultimate_course_builds.reclaimed).toBe(1);
    expect(adapter.store.get('ultimate_course_builds')!.get('ub-r1').recovery_attempts).toBe(1);

    // agentic: queued since Sep retried, expired lease reclaimed
    expect(byQueue.agentic_build_tasks.retried).toBe(0);
    expect(byQueue.agentic_build_tasks.escalated).toBe(1);
    expect(byQueue.agentic_build_tasks.reclaimed).toBe(1);

    // paris: escalate-only — events written, statuses untouched
    expect(byQueue.paris_code_repairs.escalated).toBe(2);
    expect(adapter.store.get('paris_code_repairs')!.get('pr-q1').status).toBe('queued');
    expect(adapter.store.get('paris_code_repairs')!.get('pr-r1').status).toBe('patching');
    const parisEvents = adapter.events.filter((e) => e.queue_name === 'paris_code_repairs');
    expect(parisEvents).toHaveLength(2);
    expect(parisEvents[0].reason).toMatch(/RECOVERY_BLOCKER/);

    // every disposition across every queue produced an event record
    expect(adapter.events.length).toBe(result.totals.retried + result.totals.reclaimed + result.totals.escalated);
    expect(adapter.events.length).toBe(12);
  });
});

describe('healthy in-flight work is never touched', () => {
  it('leaves live leases, fresh heartbeats, fresh queued and recent approvals alone', async () => {
    const adapter = makeStore({
      ai_tasks: [
        { id: 'h1', status: 'running', attempts: 0, max_attempts: 3, created_at: iso(10 * D), updated_at: iso(60_000) },
        { id: 'h2', status: 'queued', attempts: 0, max_attempts: 3, created_at: iso(60_000), updated_at: iso(60_000) },
        { id: 'h3', status: 'awaiting_approval', attempts: 0, max_attempts: 3, created_at: iso(2 * D), updated_at: iso(2 * D) },
        { id: 'h4', status: 'completed', attempts: 1, max_attempts: 3, created_at: iso(90 * D), updated_at: iso(90 * D) },
      ],
      ultimate_build_jobs: [
        { id: 'h5', status: 'running', attempts: 1, max_attempts: 5, lease_owner: 'live', lease_expires_at: new Date(NOW + H).toISOString(), heartbeat_at: iso(30_000), created_at: iso(5 * D), updated_at: iso(30_000) },
      ],
      ultimate_course_builds: [
        { id: 'h6', status: 'running', recovery_attempts: 0, findings: [], created_at: iso(2 * H), updated_at: iso(2 * H) },
        { id: 'h7', status: 'blocked', recovery_attempts: 0, findings: [], created_at: iso(90 * D), updated_at: iso(90 * D) },
      ],
      agentic_build_tasks: [
        { id: 'h8', status: 'running', attempt_count: 1, max_attempts: 3, lease_owner: 'live', lease_expires_at: new Date(NOW + H).toISOString(), created_at: iso(40 * D) },
      ],
      paris_code_repairs: [
        { id: 'h9', status: 'patching', attempt_count: 0, created_at: iso(30 * 60_000), updated_at: iso(30 * 60_000) },
        { id: 'h10', status: 'blocked', attempt_count: 2, created_at: iso(90 * D), updated_at: iso(90 * D) },
      ],
    });
    const result = await sweepAllQueues(adapter, { now: NOW, sweeperId: 'test-healthy' });
    expect(result.totals).toEqual({ scanned: 10, stale: 0, retried: 0, reclaimed: 0, escalated: 0 });
    expect(adapter.events).toHaveLength(0);
  });
});

describe('attempt ceilings hold', () => {
  it('exhausted rows are escalated, never retried or recharged', async () => {
    const adapter = makeStore({
      ai_tasks: [
        { id: 'x1', status: 'queued', attempts: 3, max_attempts: 3, created_at: iso(40 * D), updated_at: iso(40 * D) },
        { id: 'x2', status: 'running', attempts: 3, max_attempts: 3, created_at: iso(40 * D), updated_at: iso(40 * D) },
      ],
      ultimate_build_jobs: [
        { id: 'x3', status: 'running', attempts: 5, max_attempts: 5, lease_expires_at: iso(D), created_at: iso(40 * D), updated_at: iso(40 * D) },
      ],
      ultimate_course_builds: [
        { id: 'x4', status: 'running', recovery_attempts: 1, findings: [], created_at: iso(40 * D), updated_at: iso(40 * D) },
      ],
      agentic_build_tasks: [
        { id: 'x5', status: 'queued', attempt_count: 3, max_attempts: 3, created_at: iso(40 * D) },
      ],
      paris_code_repairs: [],
    });
    const result = await sweepAllQueues(adapter, { now: NOW, sweeperId: 'test-ceiling' });
    expect(result.totals.escalated).toBe(5);
    expect(result.totals.retried + result.totals.reclaimed).toBe(0);
    expect(adapter.store.get('ai_tasks')!.get('x1').status).toBe('queued');
    expect(adapter.events.find((e) => e.record_id === 'x1').reason).toMatch(/attempts exhausted/);
    expect(adapter.store.get('ultimate_build_jobs')!.get('x3').status).toBe('failed');
    expect(adapter.store.get('ultimate_course_builds')!.get('x4').status).toBe('blocked');
    expect(adapter.store.get('agentic_build_tasks')!.get('x5').status).toBe('queued');
    // and a second sweep finds nothing left to do
    const again = await sweepAllQueues(adapter, { now: NOW, sweeperId: 'test-ceiling-2' });
    expect(again.totals.stale).toBe(3);
    expect(again.queues.reduce((n, q) => n + q.skippedDuplicate, 0)).toBe(3);
    expect(adapter.events).toHaveLength(5);
  });
});

describe('awaiting approval escalates for visibility only', () => {
  it('creates an escalation record without changing the gated row', async () => {
    const adapter = makeStore({
      ai_tasks: [
        { id: 'a1', status: 'awaiting_approval', attempts: 0, max_attempts: 3, created_at: iso(10 * D), updated_at: iso(10 * D) },
      ],
      ultimate_build_jobs: [], ultimate_course_builds: [], agentic_build_tasks: [], paris_code_repairs: [],
    });
    const summary = await sweepQueue(adapter, 'ai_tasks', { now: NOW, sweeperId: 'test-appr' });
    expect(summary.escalated).toBe(1);
    expect(adapter.store.get('ai_tasks')!.get('a1').status).toBe('awaiting_approval');
    expect(adapter.events[0].action).toBe('escalate');
    expect(adapter.events[0].reason).toMatch(/not auto-approved/);
  });
});

describe('concurrent sweepers and idempotent re-sweeps', () => {
  it('two racing sweepers disposition each stranded row exactly once', async () => {
    const adapter = makeStore(strandFixtures());
    const [r1, r2] = await Promise.all([
      sweepAllQueues(adapter, { now: NOW, sweeperId: 'racer-1' }),
      sweepAllQueues(adapter, { now: NOW, sweeperId: 'racer-2' }),
    ]);
    const dispositions = r1.totals.retried + r1.totals.reclaimed + r1.totals.escalated
      + r2.totals.retried + r2.totals.reclaimed + r2.totals.escalated;
    expect(dispositions).toBe(12);
    expect(adapter.events).toHaveLength(12);
    expect(new Set(adapter.events.map((e) => e.signature)).size).toBe(12);
  });

  it('re-sweeping an unchanged escalate-only strand is a no-op', async () => {
    const adapter = makeStore({
      ai_tasks: [], ultimate_build_jobs: [], ultimate_course_builds: [], agentic_build_tasks: [],
      paris_code_repairs: [
        { id: 'p1', status: 'queued', attempt_count: 0, created_at: iso(2 * D), updated_at: iso(2 * D) },
      ],
    });
    const first = await sweepQueue(adapter, 'paris_code_repairs', { now: NOW, sweeperId: 's1' });
    const second = await sweepQueue(adapter, 'paris_code_repairs', { now: NOW, sweeperId: 's2' });
    expect(first.escalated).toBe(1);
    expect(second.escalated).toBe(0);
    expect(second.skippedDuplicate).toBe(1);
    expect(adapter.events).toHaveLength(1);
  });

  it('classifyRecord ignores terminal, blocked and unknown rows', () => {
    expect(classifyRecord('ai_tasks', { id: 't', status: 'failed', created_at: iso(100 * D) }, NOW)).toBeNull();
    expect(classifyRecord('ai_tasks', { id: 't', status: 'blocked', created_at: iso(100 * D), updated_at: iso(100 * D) }, NOW)).toBeNull();
    expect(classifyRecord('ai_tasks', { id: 't', status: 'mystery', created_at: iso(100 * D) }, NOW)).toBeNull();
  });
});

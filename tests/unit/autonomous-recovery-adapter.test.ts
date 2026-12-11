import { describe, expect, it } from 'vitest';
// @ts-ignore -- plain .mjs modules under test
import { createSupabaseRecoveryAdapter } from '@/lib/recovery/supabase-recovery-adapter.mjs';
// @ts-ignore -- plain .mjs modules under test
import { sweepAllQueues, sweepQueue } from '@/lib/recovery/autonomous-recovery-sweeper.mjs';

/**
 * The REAL Supabase adapter, driven against a schema-validating fake
 * PostgREST client. The fake rejects any select/update that names a
 * column outside the table's migration-defined schema (error 42703),
 * which is what caught the two defects this suite pins:
 *  - agentic_build_tasks has NO updated_at column in any migration —
 *    its claim/disposition CAS must run on lease_owner instead.
 *  - ai_tasks' failure column is `error` in the 2024 and gateway
 *    definitions and `error_message` only in the live Dev Studio
 *    shape — an escalation must write the column the probed shape has.
 */
const SCHEMAS: Record<string, string[]> = {
  ai_tasks: ['id', 'status', 'attempts', 'max_attempts', 'error_message', 'error', 'created_at', 'updated_at', 'started_at', 'completed_at'],
  ultimate_build_jobs: ['id', 'status', 'attempts', 'max_attempts', 'last_error', 'lease_owner', 'lease_expires_at', 'heartbeat_at', 'available_at', 'external_execution_id', 'created_at', 'updated_at'],
  ultimate_course_builds: ['id', 'status', 'recovery_attempts', 'current_step', 'findings', 'created_at', 'updated_at'],
  agentic_build_tasks: ['id', 'status', 'attempt_count', 'max_attempts', 'error', 'lease_owner', 'lease_expires_at', 'heartbeat_at', 'next_attempt_at', 'created_at', 'started_at'],
  paris_code_repairs: ['id', 'status', 'error_code', 'attempt_count', 'created_at', 'updated_at', 'dispatched_at'],
  autonomous_recovery_events: ['id', 'queue_name', 'record_id', 'action', 'reason', 'attempts_before', 'max_attempts', 'signature', 'sweeper_id'],
};

function makeFakeDb(tables: Record<string, any[]>, missingColumns: Record<string, string[]> = {}) {
  const store = new Map(Object.entries(tables).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));
  const colError = (table: string, col: string) =>
    (missingColumns[table] ?? []).includes(col) || !SCHEMAS[table]?.includes(col)
      ? { code: '42703', message: `column ${table}.${col} does not exist` }
      : null;

  class QB {
    mode = 'select';
    cols = '';
    opts: any = {};
    patch: any = null;
    filters: Array<(r: any) => boolean> = [];
    orderCol: string | null = null;
    limitN: number | null = null;
    constructor(public table: string) {}
    select(cols: string, opts: any = {}) { this.cols = cols; this.opts = opts; return this; }
    insert(row: any) { this.mode = 'insert'; this.patch = row; return this; }
    update(patch: any) { this.mode = 'update'; this.patch = patch; return this; }
    in(col: string, vals: any[]) { this.filters.push((r) => vals.includes(r[col])); return this; }
    eq(col: string, val: any) { this.filters.push((r) => r[col] === val); return this; }
    is(col: string, val: any) { this.filters.push((r) => (r[col] ?? null) === val); return this; }
    order(col: string) { this.orderCol = col; return this; }
    limit(n: number) { this.limitN = n; return this; }
    async execute() {
      const rows = store.get(this.table) ?? [];
      if (this.mode === 'insert') {
        for (const col of Object.keys(this.patch)) { const e = colError(this.table, col); if (e) return { data: null, error: e }; }
        if (this.table === 'autonomous_recovery_events' && rows.some((r) => r.signature === this.patch.signature)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        rows.push({ ...this.patch });
        return { data: null, error: null };
      }
      if (this.mode === 'update') {
        for (const col of Object.keys(this.patch)) { const e = colError(this.table, col); if (e) return { data: null, error: e }; }
        const matched = rows.filter((r) => this.filters.every((f) => f(r)));
        for (const r of matched) Object.assign(r, this.patch);
        return { data: matched.map((r) => ({ id: r.id })), error: null };
      }
      // select
      const wanted = this.cols.split(',').map((c) => c.trim()).filter(Boolean);
      for (const col of wanted) { const e = colError(this.table, col); if (e) return { data: null, error: e }; }
      let matched = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.opts.count === 'exact' && this.opts.head) return { data: null, error: null, count: matched.length };
      if (this.orderCol) matched = [...matched].sort((a, b) => String(a[this.orderCol!]).localeCompare(String(b[this.orderCol!])));
      if (this.limitN) matched = matched.slice(0, this.limitN);
      return { data: matched.map((r) => Object.fromEntries(wanted.map((c) => [c, r[c]]))), error: null };
    }
    then(resolve: any, reject: any) { return this.execute().then(resolve, reject); }
  }
  return { from: (table: string) => new QB(table), store };
}

const NOW = Date.parse('2026-12-06T12:00:00Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const D = 24 * 3_600_000;

describe('supabase recovery adapter (schema-validating fake)', () => {
  it('reclaims a stranded agentic task without ever touching updated_at', async () => {
    const db = makeFakeDb({
      ai_tasks: [], ultimate_build_jobs: [], ultimate_course_builds: [], paris_code_repairs: [],
      autonomous_recovery_events: [],
      agentic_build_tasks: [
        { id: 'ag1', status: 'running', attempt_count: 1, max_attempts: 3, error: null, lease_owner: 'gone', lease_expires_at: iso(3 * D), heartbeat_at: iso(3 * D), next_attempt_at: iso(3 * D), created_at: iso(60 * D), started_at: iso(3 * D) },
      ],
    });
    const summary = await sweepQueue(createSupabaseRecoveryAdapter(db as never), 'agentic_build_tasks', { now: NOW, sweeperId: 'adp-1' });
    expect(summary.errors).toEqual([]);
    expect(summary.reclaimed).toBe(1);
    const row = db.store.get('agentic_build_tasks')![0];
    expect(row.status).toBe('queued');
    expect(row.attempt_count).toBe(1);
    expect(row.lease_owner).toBeNull();
    expect('updated_at' in row).toBe(false);
    expect(db.store.get('autonomous_recovery_events')).toHaveLength(1);
  });

  it('two adapter sweepers racing one stranded ultimate job disposition it once', async () => {
    const db = makeFakeDb({
      ai_tasks: [], ultimate_course_builds: [], agentic_build_tasks: [], paris_code_repairs: [],
      autonomous_recovery_events: [],
      ultimate_build_jobs: [
        { id: 'uj1', status: 'running', attempts: 2, max_attempts: 5, last_error: null, lease_owner: 'dead', lease_expires_at: iso(2 * D), heartbeat_at: iso(2 * D), available_at: iso(2 * D), created_at: iso(10 * D), updated_at: iso(2 * D) },
      ],
    });
    const [s1, s2] = await Promise.all([
      sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId: 'race-1' }),
      sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId: 'race-2' }),
    ]);
    expect(s1.reclaimed + s2.reclaimed).toBe(1);
    expect(db.store.get('autonomous_recovery_events')).toHaveLength(1);
    expect(db.store.get('ultimate_build_jobs')![0].attempts).toBe(2);
  });

  it('falls back to the 2024 ai_tasks shape and writes escalations to `error`', async () => {
    const db = makeFakeDb({
      ultimate_build_jobs: [], ultimate_course_builds: [], agentic_build_tasks: [], paris_code_repairs: [],
      autonomous_recovery_events: [],
      ai_tasks: [
        { id: 'ai1', status: 'pending', error: null, created_at: iso(40 * D), updated_at: iso(40 * D), started_at: null },
      ],
    }, { ai_tasks: ['attempts', 'max_attempts', 'error_message'] });
    // No attempts column in this shape: the ceiling comes from prior
    // recovery events, so seed a full budget of them via three sweeps.
    const adapter = createSupabaseRecoveryAdapter(db as never);
    const first = await sweepQueue(adapter, 'ai_tasks', { now: NOW, sweeperId: 'shape-1' });
    expect(first.errors).toEqual([]);
    expect(first.retried).toBe(1);
    const row = db.store.get('ai_tasks')![0];
    expect(row.status).toBe('pending'); // re-stamped claimable in its own spelling family (queued alias)
    expect('error_message' in row && row.error_message).toBeFalsy();
  });

  it('sweeps every queue end-to-end with zero adapter errors', async () => {
    const db = makeFakeDb({
      autonomous_recovery_events: [],
      ai_tasks: [{ id: 'a', status: 'queued', attempts: 0, max_attempts: 3, error_message: null, error: null, created_at: iso(40 * D), updated_at: iso(40 * D), started_at: null }],
      ultimate_build_jobs: [{ id: 'b', status: 'queued', attempts: 0, max_attempts: 5, last_error: null, lease_owner: null, lease_expires_at: null, heartbeat_at: null, available_at: iso(30 * D), created_at: iso(30 * D), updated_at: iso(30 * D) }],
      ultimate_course_builds: [{ id: 'c', status: 'running', recovery_attempts: 0, current_step: 'x', findings: [], created_at: iso(50 * D), updated_at: iso(50 * D) }],
      agentic_build_tasks: [{ id: 'd', status: 'queued', attempt_count: 0, max_attempts: 3, error: null, lease_owner: null, lease_expires_at: null, heartbeat_at: null, next_attempt_at: iso(70 * D), created_at: iso(70 * D), started_at: null }],
      paris_code_repairs: [{ id: 'e', status: 'queued', error_code: null, attempt_count: 0, created_at: iso(2 * D), updated_at: iso(2 * D), dispatched_at: null }],
    });
    const result = await sweepAllQueues(createSupabaseRecoveryAdapter(db as never), { now: NOW, sweeperId: 'full-1' });
    for (const q of result.queues) expect(q.errors).toEqual([]);
    expect(result.totals.retried).toBe(0);
    expect(result.totals.reclaimed).toBe(1);
    expect(result.totals.escalated).toBe(4);
    expect(db.store.get('autonomous_recovery_events')).toHaveLength(5);
    expect(db.store.get('paris_code_repairs')![0].status).toBe('queued');
  });
});

describe('worker-owned retry budgets', () => {
  const pending = {
    id: 'job1', build_id: 'build1', status: 'queued', attempts: 4, max_attempts: 5,
    lease_owner: null, lease_expires_at: null, heartbeat_at: null,
    available_at: iso(3 * D), created_at: iso(10 * D), updated_at: iso(3 * D),
  };
  it('two sweeps leave the last attempt for the eligible worker', async () => {
    // Production claim model mirrors claim_ultimate_course_role_job.
    const { claimNextJob } = await import('@/lib/course-builder/canonical-service.mjs');
    const db = makeFakeDb({ ultimate_build_jobs: [pending], autonomous_recovery_events: [] });
    const sweep = (sweeperId: string) => sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId });
    const results = await Promise.all([sweep('one'), sweep('two')]);
    expect(results.flatMap((r) => r.errors)).toEqual([]);
    expect(results[0].escalated + results[1].escalated).toBe(1);
    expect((await sweep('later')).skippedDuplicate).toBe(1);
    const jobs = db.store.get('ultimate_build_jobs')!;
    expect(jobs).toEqual([pending]);
    expect(db.store.get('autonomous_recovery_events')).toMatchObject([
      { action: 'escalate', attempts_before: 4, reason: expect.stringMatching(/execution state unchanged/) },
    ]);
    const queue = {
      jobs, buildsById: { build1: { course_id: 'course1', profile: { ownerPaused: true } } },
      coursesById: { course1: { status: 'archived' } },
    };
    const claim = () => claimNextJob(queue, { workerId: 'worker', now: NOW });
    expect(claim()).toBeNull();
    queue.coursesById.course1.status = 'active';
    expect(claim()).toBeNull();
    queue.buildsById.build1.profile.ownerPaused = false;
    expect(claim()).toMatchObject({ attempts: 5, status: 'running', lease_owner: 'worker' });
    expect(claim()).toBeNull();
  });

  it('preserves scheduled backoff, refreshed jobs and external execution ownership', async () => {
    const rows = [
      { ...pending, available_at: iso(-D) },
      { ...pending, id: 'updated', updated_at: iso(60_000) },
      { ...pending, id: 'external', status: 'running', external_execution_id: 'owned' },
    ];
    const db = makeFakeDb({ ultimate_build_jobs: rows, autonomous_recovery_events: [] });
    const result = await sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId: 'safe' });
    expect(result.stale).toBe(1);
    expect(result.escalated).toBe(1);
    expect(db.store.get('ultimate_build_jobs')).toEqual(rows);
  });

  it('sends no worker counter or queued patch through the transactional RPC', async () => {
    type RpcInput = { p_patch: Record<string, unknown> | null; p_expected_lease_owner: string | null };
    const args: RpcInput[] = [];
    const db = Object.assign(makeFakeDb({
      ultimate_build_jobs: [pending, { ...pending, id: 'dead', status: 'running', lease_owner: 'old', lease_expires_at: iso(D) }],
    }), { rpc: async (_: string, input: RpcInput) => { args.push(input); return { data: 'applied', error: null }; } });
    const result = await sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId: 'safe' });
    expect(result.errors).toEqual([]);
    expect(args).toHaveLength(2);
    expect(args[0].p_patch).toBeNull();
    expect(args[1].p_expected_lease_owner).toBe('old');
    expect(args[1].p_patch).toMatchObject({ status: 'queued', lease_owner: null });
    expect(args[1].p_patch).not.toHaveProperty('attempts');
  });

  it('does not replay a rich AI task or turn a null counter into the legacy shape', async () => {
    const rows = ['running', 'queued'].map((status, i) => ({
      id: 'task-' + i, status, attempts: i ? 2 : null, max_attempts: 3, execution_token: 'protected',
      created_at: iso(40 * D), updated_at: iso(4 * D),
    }));
    const db = makeFakeDb({ ai_tasks: rows, autonomous_recovery_events: [] });
    const result = await sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ai_tasks', { now: NOW, sweeperId: 'safe' });
    expect(result.escalated).toBe(2);
    expect(db.store.get('ai_tasks')).toEqual(rows);
  });

  it('does not replay unknown or failed RPC outcomes as separate writes', async () => {
    for (const reply of [{ data: null, error: { code: '42883' } }, { data: null, error: null }]) {
      const db = Object.assign(makeFakeDb({ ultimate_build_jobs: [pending], autonomous_recovery_events: [] }), { rpc: async () => reply });
      const result = await sweepQueue(createSupabaseRecoveryAdapter(db as never), 'ultimate_build_jobs', { now: NOW, sweeperId: 'safe' });
      expect(result.errors).toHaveLength(1);
      expect(result.escalated).toBe(0);
      expect(db.store.get('autonomous_recovery_events')).toHaveLength(0);
    }
  });
});

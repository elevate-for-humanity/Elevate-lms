/**
 * Item 3 — Lizzy engine + stranded-task recovery disposition.
 *
 * Before this change there was NO Lizzy engine: 'LIZZY' was the fallback
 * label in lib/devstudio/os/task-runner.ts and nothing claimed its
 * tasks (live baseline Dec 6, 2026: 107 failed / 21 blocked / 19 queued
 * stranded / 4 running stuck / 27 awaiting_approval). These tests fail
 * on the pre-fix tree because lib/ai/lizzy/* does not exist there.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createSupabaseLizzyStore,
  drainLizzyQueue,
  executeLizzyTask,
  type LizzyExecutor,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from '@/lib/ai/lizzy/engine';
import {
  applyLizzyRecovery,
  classifyLizzyRecovery,
} from '@/lib/ai/lizzy/recovery';

class MemoryStore implements LizzyTaskStore {
  rows: LizzyTaskRow[];
  writes = 0;
  constructor(rows: LizzyTaskRow[]) {
    this.rows = rows.map((r) => ({ ...r }));
  }
  async fetchTasks(statuses: readonly string[]) {
    return this.rows
      .filter((r) => r.agent_type === 'LIZZY' && statuses.includes(r.status))
      .map((r) => ({ ...r }));
  }
  async updateTask(
    id: string,
    patch: Record<string, unknown>,
    guard: { expectedStatus: string; expectedAttempts?: number | null },
  ) {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.agent_type !== 'LIZZY' || row.status !== guard.expectedStatus) return false;
    if (guard.expectedAttempts !== undefined && (row.attempts ?? null) !== guard.expectedAttempts) {
      return false;
    }
    Object.assign(row, patch);
    this.writes += 1;
    return true;
  }
  get(id: string) {
    return this.rows.find((r) => r.id === id)!;
  }
}

const NOW = new Date('2026-12-07T12:00:00.000Z');
const makeOkExecutor = (): LizzyExecutor => vi.fn(async (command: string) => ({
  ok: true,
  executed: true,
  status: 'completed' as const,
  message: `Produced: ${command}`,
  tool: 'courses.generate',
  payload: { artifact: 'course-draft' },
  traceId: 'trace-lizzy-1',
}));
const okExecutor = makeOkExecutor();

function baseRow(overrides: Partial<LizzyTaskRow>): LizzyTaskRow {
  return {
    id: 'task-1',
    agent_type: 'LIZZY',
    status: 'queued',
    title: 'Generate the HVAC EPA 608 course outline',
    command: 'generate a course for HVAC EPA 608',
    tool_name: 'courses.generate',
    tool_input: { goal: 'HVAC EPA 608' },
    attempts: 0,
    created_at: '2026-12-07T11:00:00.000Z',
    requested_by: 'admin-1',
    ...overrides,
  };
}

describe('Lizzy engine', () => {
  it('(1) executes a queued LIZZY task end-to-end and records the result on the row', async () => {
    const store = new MemoryStore([baseRow({})]);
    const summary = await drainLizzyQueue(store, { execute: okExecutor, now: () => NOW });

    expect(summary.claimed).toBe(1);
    expect(summary.completed).toBe(1);
    const row = store.get('task-1');
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
    expect(row.started_at).toBe(NOW.toISOString());
    expect(row.result_json).toMatchObject({
      ok: true,
      engine: 'lizzy-engine-v1',
      agent: 'LIZZY',
      role: 'LOGISTICS',
      tool: 'courses.generate',
    });
    expect(row.tool_output).toEqual({ artifact: 'course-draft' });
    expect(okExecutor).toHaveBeenCalledWith(
      'generate a course for HVAC EPA 608',
      expect.objectContaining({ agent: 'LIZZY', actorId: 'admin-1' }),
    );
  });

  it('(1b) never dispatches openhands.execute — fails honestly with the retired reason', async () => {
    const execute = makeOkExecutor();
    const store = new MemoryStore([
      baseRow({ id: 'oh-1', tool_name: 'openhands.execute', command: 'fix the login page' }),
    ]);
    const outcome = await executeLizzyTask(store, store.get('oh-1'), {
      execute: execute as LizzyExecutor,
      now: () => NOW,
    });
    expect(outcome).toMatchObject({ outcome: 'failed' });
    expect(execute).not.toHaveBeenCalled();
    const row = store.get('oh-1');
    expect(row.status).toBe('failed');
    expect(row.error_message).toContain('LIZZY_OWN_ENGINE_RETIRED');
  });

  it('(1c) does not claim awaiting_approval, terminal, or other-agent rows', async () => {
    const store = new MemoryStore([
      baseRow({ id: 'a', status: 'awaiting_approval' }),
      baseRow({ id: 'b', status: 'completed' }),
      baseRow({ id: 'c', agent_type: 'PARIS' }),
    ]);
    const fresh = makeOkExecutor();
    const summary = await drainLizzyQueue(store, { execute: fresh, now: () => NOW });
    expect(summary.claimed).toBe(0);
    expect(fresh).not.toHaveBeenCalled();
  });

  it('(1f) claims a pending LIZZY task with attempts=0 — the Dec 18 builder-queue root fix', async () => {
    // `pending` is the ai_tasks DEFAULT status and an explicit insert
    // status, but no claimer included it before this fix: 71 production
    // rows (58 at attempts=0) were never touched by any drain.
    const store = new MemoryStore([baseRow({ id: 'p-1', status: 'pending', attempts: 0 })]);
    const fresh = makeOkExecutor();
    const summary = await drainLizzyQueue(store, { execute: fresh, now: () => NOW });

    expect(summary.claimed).toBe(1);
    expect(summary.completed).toBe(1);
    const row = store.get('p-1');
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
    expect(row.started_at).toBe(NOW.toISOString());
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('(1g) pending fix does not unblock blocked rows or bypass approval gates', async () => {
    const store = new MemoryStore([
      baseRow({ id: 'p-blocked', status: 'blocked', attempts: 0 }),
      baseRow({ id: 'p-awaiting', status: 'awaiting_approval', attempts: 0 }),
      baseRow({ id: 'p-approval-flag', status: 'pending', attempts: 0, requires_approval: true }),
      baseRow({ id: 'p-approval-status', status: 'pending', attempts: 0, approval_status: 'pending' }),
      baseRow({ id: 'p-exhausted', status: 'pending', attempts: 3, max_attempts: 3 }),
    ]);
    const before = JSON.stringify(store.rows);
    const fresh = makeOkExecutor();
    const summary = await drainLizzyQueue(store, { execute: fresh, now: () => NOW });
    expect(summary.claimed).toBe(0);
    expect(fresh).not.toHaveBeenCalled();
    expect(store.writes).toBe(0);
    expect(JSON.stringify(store.rows)).toBe(before);
  });

  it('(1d) records an honest failure when the executor fails', async () => {
    const failing: LizzyExecutor = async () => ({
      ok: false,
      executed: false,
      status: 'failed',
      message: 'Course Builder rejected the build request',
    });
    const store = new MemoryStore([baseRow({})]);
    const outcome = await executeLizzyTask(store, store.get('task-1'), {
      execute: failing,
      now: () => NOW,
    });
    expect(outcome).toMatchObject({ outcome: 'failed' });
    expect(store.get('task-1').status).toBe('failed');
    expect(store.get('task-1').error_message).toContain('Course Builder rejected');
  });

  it('(1e) supabase store only ever reads/writes agent_type=LIZZY rows', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const m of ['select', 'eq', 'in', 'order', 'update', 'is']) chain[m] = vi.fn(self);
    chain.maybeSingle = vi.fn(async () => ({ data: { id: 'x' }, error: null }));
    (chain.in as ReturnType<typeof vi.fn>).mockImplementation((...args: unknown[]) => {
      calls.push({ in: args });
      return chain;
    });
    (chain.eq as ReturnType<typeof vi.fn>).mockImplementation((...args: unknown[]) => {
      calls.push({ eq: args });
      return chain;
    });
    const db = { from: vi.fn(() => chain) };
    const store = createSupabaseLizzyStore(db as never);
    await store.fetchTasks(['queued']);
    await store.updateTask('x', { status: 'running' }, { expectedStatus: 'queued', expectedAttempts: 0 });
    expect(calls).toContainEqual({ eq: ['agent_type', 'LIZZY'] });
  });
});

// --- Recovery disposition fixtures: one row per baseline class ---
function fixtureRows(): LizzyTaskRow[] {
  const old = '2026-10-15T00:00:00.000Z';
  return [
    baseRow({ id: 'f-openhands', status: 'failed', tool_name: 'openhands.execute', created_at: old }),
    baseRow({ id: 'f-browser', status: 'failed', tool_name: 'browser.execute', created_at: old }),
    baseRow({ id: 'f-courses', status: 'failed', tool_name: 'courses.generate', created_at: old }),
    baseRow({ id: 'f-engineering', status: 'failed', tool_name: 'studio.engineering.execute', created_at: old }),
    baseRow({ id: 'f-exhausted', status: 'failed', tool_name: 'courses.generate', attempts: 3, created_at: old }),
    baseRow({ id: 'f-unknown', status: 'failed', tool_name: 'nope.unregistered', created_at: old }),
    baseRow({ id: 'b-1', status: 'blocked', tool_name: 'courses.generate', created_at: old }),
    baseRow({ id: 'q-courses', status: 'queued', tool_name: 'courses.generate', created_at: '2026-10-10T00:00:00.000Z' }),
    baseRow({ id: 'q-openhands', status: 'queued', tool_name: 'openhands.execute', created_at: '2026-10-10T00:00:00.000Z' }),
    baseRow({ id: 'q-browser', status: 'queued', tool_name: 'browser.execute', created_at: '2026-10-10T00:00:00.000Z' }),
    // The 4 stuck production running rows are all openhands.execute, Nov 23–24.
    baseRow({ id: 'r-stuck', status: 'running', tool_name: 'openhands.execute', started_at: '2026-11-23T00:00:00.000Z', created_at: '2026-11-23T00:00:00.000Z' }),
    baseRow({ id: 'r-fresh', status: 'running', tool_name: 'courses.generate', started_at: '2026-12-07T11:30:00.000Z' }),
    baseRow({ id: 'ap-1', status: 'awaiting_approval', tool_name: 'openhands.execute', created_at: old }),
    baseRow({ id: 'ap-2', status: 'awaiting_approval', tool_name: 'courses.generate', created_at: old }),
    baseRow({ id: 'done-1', status: 'completed', tool_name: 'courses.generate', created_at: old }),
  ];
}

describe('Lizzy recovery disposition', () => {
  it('(2) classifies every baseline class into the right bucket', () => {
    const byId = new Map(fixtureRows().map((r) => [r.id, classifyLizzyRecovery(r, NOW)]));
    expect(byId.get('f-openhands')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'OWN_ENGINE_RETIRED' });
    expect(byId.get('f-browser')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'BROWSER_SESSION_NOT_REPLAYABLE' });
    expect(byId.get('f-courses')).toMatchObject({ bucket: 'REQUEUE', reason: 'FAILED_SUPPORTED_TOOL' });
    expect(byId.get('f-engineering')).toMatchObject({ bucket: 'REQUEUE', reason: 'FAILED_SUPPORTED_TOOL' });
    expect(byId.get('f-exhausted')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'RETRY_BUDGET_EXHAUSTED' });
    expect(byId.get('f-unknown')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'UNSUPPORTED_TOOL' });
    expect(byId.get('b-1')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'BLOCKED_CAPABILITY_UNAVAILABLE' });
    expect(byId.get('q-courses')).toMatchObject({ bucket: 'REQUEUE', reason: 'STRANDED_QUEUE_SUPPORTED_TOOL' });
    expect(byId.get('q-openhands')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'OWN_ENGINE_RETIRED' });
    expect(byId.get('q-browser')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'BROWSER_SESSION_NOT_REPLAYABLE' });
    expect(byId.get('r-stuck')).toMatchObject({ bucket: 'WRITE_OFF', reason: 'STALE_RUNNING_OWN_ENGINE_RETIRED' });
    expect(byId.get('r-fresh')).toMatchObject({ bucket: 'LEAVE', reason: 'RUNNING_WITHIN_STALE_WINDOW' });
    expect(byId.get('done-1')).toMatchObject({ bucket: 'LEAVE', reason: 'TERMINAL' });
  });

  it('(3) awaiting_approval rows are never mutated by recovery', async () => {
    const store = new MemoryStore(fixtureRows());
    const before = JSON.stringify([store.get('ap-1'), store.get('ap-2')]);
    const summary = await applyLizzyRecovery(store, { now: NOW });
    expect(JSON.stringify([store.get('ap-1'), store.get('ap-2')])).toBe(before);
    expect(summary.byReason['LEAVE:AWAITING_HUMAN_APPROVAL']).toBe(2);
  });

  it('(2b) applied recovery requeues recoverable rows and writes off the rest, with reasons on the rows', async () => {
    const store = new MemoryStore(fixtureRows());
    const summary = await applyLizzyRecovery(store, { now: NOW });
    expect(summary.scanned).toBe(15);
    expect(summary.requeued).toBe(3); // f-courses, f-engineering, q-courses
    expect(summary.writtenOff).toBe(8); // f-openhands, f-browser, f-exhausted, f-unknown, b-1, q-openhands, q-browser, r-stuck
    expect(summary.left).toBe(4); // ap-1, ap-2, r-fresh, done-1
    expect(store.get('f-courses').status).toBe('queued');
    expect(store.get('f-courses').result_json).toMatchObject({
      lizzy_recovery: { disposition: 'REQUEUE', reason: 'FAILED_SUPPORTED_TOOL', from_status: 'failed' },
    });
    expect(store.get('r-stuck').status).toBe('cancelled');
    expect(store.get('r-stuck').error_message).toContain('STALE_RUNNING_OWN_ENGINE_RETIRED');
  });

  it('(4) recovery is idempotent — a second run changes nothing', async () => {
    const store = new MemoryStore(fixtureRows());
    await applyLizzyRecovery(store, { now: NOW });
    const snapshot = JSON.stringify(store.rows);
    const writesAfterFirst = store.writes;
    const second = await applyLizzyRecovery(store, { now: NOW });
    expect(second.requeued).toBe(0);
    expect(second.writtenOff).toBe(0);
    expect(store.writes).toBe(writesAfterFirst);
    expect(JSON.stringify(store.rows)).toBe(snapshot);
  });

  it('(4b) dry run reports the disposition without writing', async () => {
    const store = new MemoryStore(fixtureRows());
    const summary = await applyLizzyRecovery(store, { now: NOW, dryRun: true });
    expect(summary.dryRun).toBe(true);
    expect(summary.requeued).toBe(3);
    expect(store.writes).toBe(0);
  });
});

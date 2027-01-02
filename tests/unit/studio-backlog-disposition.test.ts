import { describe, expect, it } from 'vitest';
import {
  cancelRetiredProviderApprovals,
  runStudioBacklogDisposition,
  STUDIO_DISPOSITION_REASONS,
} from '@/lib/devstudio/studio-backlog-disposition';

/**
 * Studio backlog disposition proofs (Dec 23, 2026), against the exact
 * cluster shapes the production census found: chat bookkeeping graphs
 * (checkpoint-less planning runs), orphaned steps under a failed run,
 * blocked steps bound to retired-provider approvals, a stale
 * projection whose task already cancelled, a dead dependency chain in
 * a checkpointed run — and the two shapes that must NOT be touched: a
 * live human approval wait and a dispatchable checkpointed step.
 * Every closure must be recorded (reason on the row + run event);
 * nothing is deleted.
 */

type Row = Record<string, any>;

class FakeQuery implements PromiseLike<{ data: any; error: any }> {
  private mode: 'select' | 'insert' | 'update' = 'select';
  private payload: Row | null = null;
  private filters: Array<(row: Row) => boolean> = [];
  private orderColumn: string | null = null;
  private limitCount: number | null = null;

  constructor(private db: FakeDb, private table: string) {}

  select(): this { return this; }
  insert(payload: Row): this { this.mode = 'insert'; this.payload = payload; return this; }
  update(payload: Row): this { this.mode = 'update'; this.payload = payload; return this; }
  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  order(column: string): this { this.orderColumn = column; return this; }
  limit(count: number): this { this.limitCount = count; return this; }

  private matching(): Row[] {
    let rows = (this.db.tables[this.table] ?? []).filter((row) =>
      this.filters.every((filter) => filter(row)));
    if (this.orderColumn) {
      const column = this.orderColumn;
      rows = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column])));
    }
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
    return rows;
  }

  private execute(): { data: any; error: any } {
    if (this.mode === 'insert') {
      this.db.tables[this.table] = [...(this.db.tables[this.table] ?? []), { ...this.payload }];
      return { data: null, error: null };
    }
    if (this.mode === 'update') {
      const matched = this.matching();
      for (const row of matched) Object.assign(row, this.payload);
      return { data: matched, error: null };
    }
    return { data: this.matching(), error: null };
  }

  maybeSingle(): Promise<{ data: any; error: any }> {
    const { data } = this.execute();
    return Promise.resolve({ data: Array.isArray(data) ? (data[0] ?? null) : data, error: null });
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

class FakeDb {
  tables: Record<string, Row[]>;
  rpcCalls: Array<{ name: string; args: Row }> = [];
  constructor(tables: Record<string, Row[]>) { this.tables = tables; }
  from(table: string) { return new FakeQuery(this, table); }
  rpc(name: string, args: Row) {
    this.rpcCalls.push({ name, args });
    return Promise.resolve({ data: true, error: null });
  }
}

const NOW = new Date('2026-12-23T15:00:00.000Z');

function buildDb() {
  return new FakeDb({
    studio_runs: [
      { id: 'run-a', status: 'planning', created_at: '2026-10-01T00:00:00.000Z', context: { plan_id: 'plan-a' }, user_id: 'owner-1' },
      { id: 'run-b', status: 'failed', created_at: '2026-10-07T00:00:00.000Z', context: { plan_id: 'plan-b' }, user_id: 'owner-1' },
      { id: 'run-c', status: 'blocked', created_at: '2026-09-29T00:00:00.000Z', context: { plan_id: 'plan-c' }, user_id: 'owner-1' },
      { id: 'run-d', status: 'planning', created_at: '2026-11-24T00:00:00.000Z', context: { plan_id: 'plan-d' }, user_id: 'owner-1' },
    ],
    studio_run_steps: [
      { id: 'a1', run_id: 'run-a', status: 'pending', specialist: 'ZORA', name: 'Run system audit', output: {}, created_at: '2026-10-01T00:00:00.000Z' },
      { id: 'a2', run_id: 'run-a', status: 'pending', specialist: 'ROUTER', name: 'Run QA scan', output: {}, created_at: '2026-10-01T00:00:01.000Z' },
      { id: 'b1', run_id: 'run-b', status: 'pending', specialist: 'ZORA', name: 'Inspect auth gaps', output: {}, created_at: '2026-10-07T00:00:00.000Z' },
      { id: 'c1', run_id: 'run-c', status: 'blocked', specialist: 'openhands', name: 'Implement repository outcome', output: {}, created_at: '2026-09-29T00:00:00.000Z' },
      { id: 'c2', run_id: 'run-c', status: 'blocked', specialist: 'ELLIE', name: 'Execute requested outcome', output: {}, created_at: '2026-09-29T00:00:01.000Z' },
      { id: 'c3', run_id: 'run-c', status: 'blocked', specialist: 'ROUTER', name: 'Full QA scan', output: {}, created_at: '2026-09-29T00:00:02.000Z' },
      { id: 'd0', run_id: 'run-d', status: 'failed', specialist: 'ROUTER', name: 'Create snapshot', output: {}, created_at: '2026-11-24T00:00:00.000Z' },
      { id: 'd1', run_id: 'run-d', status: 'pending', specialist: 'ZORA', name: 'Auth gap check', output: {}, created_at: '2026-11-24T00:00:01.000Z' },
      { id: 'd2', run_id: 'run-d', status: 'pending', specialist: 'LIZZY', name: 'Execute approved deployment', output: {}, created_at: '2026-11-24T00:00:02.000Z' },
    ],
    studio_run_step_dependencies: [
      { step_id: 'd1', depends_on_step_id: 'd0' },
    ],
    ai_memory: [
      { key: 'plan:plan-b', scope: 'plan' },
      { key: 'plan:plan-c', scope: 'plan' },
      { key: 'plan:plan-d', scope: 'plan' },
    ],
    ai_tasks: [
      { id: 't1', status: 'awaiting_approval', tool_name: 'openhands.execute', user_id: 'owner-1', tenant_id: null, studio_run_id: 'run-c', studio_run_step_id: 'c1', result_json: null, tool_output: null, error_message: null },
      { id: 't2', status: 'cancelled', tool_name: 'studio.engineering.execute', user_id: 'owner-1', tenant_id: null, studio_run_id: 'run-c', studio_run_step_id: 'c2', result_json: null, tool_output: null, error_message: 'cancelled by owner', attempts: 1, execution_token: null, updated_at: '2026-09-30T00:00:00.000Z' },
      { id: 't3', status: 'awaiting_approval', tool_name: 'deployments.autopilot', user_id: 'owner-1', tenant_id: null, studio_run_id: 'run-c', studio_run_step_id: 'c3', result_json: null, tool_output: null, error_message: null },
      { id: 't9', status: 'awaiting_approval', tool_name: 'openhands.execute', user_id: 'owner-1', tenant_id: null, studio_run_id: null, studio_run_step_id: null },
      { id: 't10', status: 'awaiting_approval', tool_name: 'devstudio.health', user_id: 'owner-1', tenant_id: null, studio_run_id: null, studio_run_step_id: null },
    ],
    ai_approvals: [
      { id: 'ap1', task_id: 't1', status: 'pending' },
      { id: 'ap3', task_id: 't3', status: 'pending' },
      { id: 'ap9', task_id: 't9', status: 'pending' },
      { id: 'ap10', task_id: 't10', status: 'pending' },
    ],
    studio_run_events: [],
    ai_task_logs: [],
  });
}

function step(db: FakeDb, id: string) {
  return db.tables.studio_run_steps.find((row) => row.id === id)!;
}
function task(db: FakeDb, id: string) {
  return db.tables.ai_tasks.find((row) => row.id === id)!;
}

describe('studio backlog disposition', () => {
  it('closes every dead cluster with a recorded reason and leaves live work untouched', async () => {
    const db = buildDb();
    const summary = await runStudioBacklogDisposition(db as never, 60, NOW);

    expect(summary.examined).toBe(8);
    expect(summary.closedSteps).toBe(5);
    expect(summary.closedRuns).toBe(1);
    expect(summary.cancelledTasks).toBe(1);
    expect(summary.reconciledSteps).toBe(1);
    expect(summary.leftForHuman).toBe(1);
    expect(summary.leftForDrain).toBe(1);
    expect(summary.byReason).toEqual({
      [STUDIO_DISPOSITION_REASONS.chatRecordedPlanNotQueued]: 2,
      [STUDIO_DISPOSITION_REASONS.parentRunTerminal]: 1,
      [STUDIO_DISPOSITION_REASONS.retiredProvider]: 1,
      [STUDIO_DISPOSITION_REASONS.taskAlreadyTerminal]: 1,
      [STUDIO_DISPOSITION_REASONS.dependencyFailed]: 1,
    });

    // Chat bookkeeping graph: steps skipped with the reason recorded,
    // and the run itself closed as canceled with the reason on it.
    expect(step(db, 'a1').status).toBe('skipped');
    expect(step(db, 'a1').output.disposition).toBe('chat_recorded_plan_not_queued');
    expect(step(db, 'a2').status).toBe('skipped');
    const runA = db.tables.studio_runs.find((row) => row.id === 'run-a')!;
    expect(runA.status).toBe('canceled');
    expect(runA.failure.reason).toBe('chat_recorded_plan_not_queued');

    // Orphan under a failed run.
    expect(step(db, 'b1').status).toBe('skipped');
    expect(step(db, 'b1').output.disposition).toBe('parent_run_terminal');

    // Retired provider: task cancelled with the reason on the task,
    // its pending approval closed as cancelled, step skipped.
    expect(task(db, 't1').status).toBe('cancelled');
    expect(task(db, 't1').error_message).toContain('OWN_ENGINE_EXECUTION_RETIRED');
    expect(db.tables.ai_approvals.find((row) => row.id === 'ap1')!.status).toBe('cancelled');
    expect(step(db, 'c1').status).toBe('skipped');
    expect(step(db, 'c1').output.disposition).toBe('retired_provider_openhands');

    // Stale projection: the reconciler re-ran for the cancelled task.
    expect(db.rpcCalls).toContainEqual(expect.objectContaining({
      name: 'reconcile_studio_task_snapshot_v1',
      args: expect.objectContaining({ p_task_id: 't2', p_step_status: 'failed' }),
    }));

    // Dead dependency chain in a checkpointed run.
    expect(step(db, 'd1').status).toBe('skipped');
    expect(step(db, 'd1').output.disposition).toBe('dependency_failed');

    // Untouched: the live approval wait and the dispatchable step.
    expect(step(db, 'c3').status).toBe('blocked');
    expect(task(db, 't3').status).toBe('awaiting_approval');
    expect(step(db, 'd2').status).toBe('pending');

    // Every closure left an event on its run; nothing was deleted.
    const dispositionEvents = db.tables.studio_run_events.filter(
      (row) => row.event_type === 'step.dispositioned',
    );
    expect(dispositionEvents).toHaveLength(5);
    expect(db.tables.studio_run_steps).toHaveLength(9);
  });

  it('is idempotent: a second pass finds nothing left to close', async () => {
    const db = buildDb();
    await runStudioBacklogDisposition(db as never, 60, NOW);
    const second = await runStudioBacklogDisposition(db as never, 60, NOW);
    expect(second.closedSteps).toBe(0);
    expect(second.cancelledTasks).toBe(0);
    expect(second.closedRuns).toBe(0);
  });

  it('cancels retired-provider approvals on the task queue and never touches live approvals', async () => {
    const db = buildDb();
    const result = await cancelRetiredProviderApprovals(db as never);
    expect(result).toEqual({ cancelled: 2, examined: 2 });
    expect(task(db, 't1').status).toBe('cancelled');
    expect(task(db, 't9').status).toBe('cancelled');
    expect(db.tables.ai_approvals.find((row) => row.id === 'ap9')!.status).toBe('cancelled');
    expect(task(db, 't10').status).toBe('awaiting_approval');
    expect(db.tables.ai_approvals.find((row) => row.id === 'ap10')!.status).toBe('pending');
    expect(task(db, 't3').status).toBe('awaiting_approval');
  });
});

import { describe, expect, it } from 'vitest';
import { AIAgent } from '@/lib/ai/types';
import { runAgentQueueDrain, type AgentQueueDrainResult } from '@/lib/autopilot/agent-queue-drain';
import { createAgentQueueTrigger } from '@/lib/autopilot/agent-queue-trigger';
import type { UnifiedCommandRunner, UnifiedEngineDeps } from '@/lib/ai/unified/executors';
import type { LizzyExecutor } from '@/lib/ai/lizzy/engine';

/**
 * Agent queue event-trigger proofs (2026-12-13): the queue no longer
 * waits for any schedule. Creating a task fires the drain
 * (lib/autopilot/agent-queue-trigger.ts); these tests prove, over
 * the production drain runner and the production Supabase
 * shared-memory adapter:
 *   (a) a UNIFIED row created the way production creates it settles
 *       completed from the fire alone — no cron, no tick;
 *   (b) concurrent drains claim the row exactly once (the claim
 *       fence), and concurrent fires coalesce into one extra pass;
 *   (c) a trigger whose drain explodes leaves the insert successful
 *       and the row queued, claimable by the backstop path;
 *   (d) firing on an empty queue is a cheap, clean no-op.
 * Only the outer I/O (database transport, model runtime, secrets)
 * is faked — the same harness as tests/unit/agent-queue-drain.test.ts.
 */

type Row = Record<string, any>;

function resolveColumn(row: Row, column: string): unknown {
  const arrow = column.indexOf('->>');
  if (arrow > 0) {
    const base = row[column.slice(0, arrow)] as Row | null | undefined;
    return base?.[column.slice(arrow + 3)] ?? null;
  }
  return row[column];
}

interface FetchFault {
  table: string;
  tags: string[];
  message: string;
}

class FakeQuery implements PromiseLike<{ data: any; error: any }> {
  private mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  private payload: Row | null = null;
  private conflictKeys: string[] = [];
  private filters: Array<(row: Row) => boolean> = [];
  private tags: string[] = [];
  private limitCount: number | null = null;

  constructor(
    private tableName: string,
    private rows: Row[],
    private nextId: () => string,
    private fault: FetchFault | null,
  ) {}

  select(): this { return this; }

  insert(payload: Row): this { this.mode = 'insert'; this.payload = payload; return this; }

  update(payload: Row): this { this.mode = 'update'; this.payload = payload; return this; }

  upsert(payload: Row, opts?: { onConflict?: string }): this {
    this.mode = 'upsert';
    this.payload = payload;
    this.conflictKeys = (opts?.onConflict ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return this;
  }

  eq(column: string, value: unknown): this {
    this.tags.push(`eq:${column}=${String(value)}`);
    this.filters.push((row) => resolveColumn(row, column) === value);
    return this;
  }

  is(column: string, value: unknown): this {
    this.tags.push(`is:${column}`);
    this.filters.push((row) => (resolveColumn(row, column) ?? null) === value);
    return this;
  }

  not(column: string, _operator: string, value: unknown): this {
    this.tags.push(`not:${column}`);
    this.filters.push((row) => (resolveColumn(row, column) ?? null) !== value);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.tags.push(`in:${column}`);
    this.filters.push((row) => values.includes(resolveColumn(row, column)));
    return this;
  }

  lt(column: string, value: unknown): this {
    this.tags.push(`lt:${column}`);
    this.filters.push((row) => {
      const v = resolveColumn(row, column);
      return v != null && String(v) < String(value);
    });
    return this;
  }

  or(): this { return this; }

  order(): this { return this; }

  limit(count: number): this { this.limitCount = count; return this; }

  private execute(): { data: any; error: any } {
    if (
      this.mode === 'select' && this.fault && this.fault.table === this.tableName
      && this.fault.tags.every((t) => this.tags.includes(t))
    ) {
      return { data: null, error: { message: this.fault.message } };
    }
    if (this.mode === 'insert') {
      const row: Row = {
        id: this.nextId(),
        created_at: '2026-12-13T00:00:00.000Z',
        updated_at: '2026-12-13T00:00:00.000Z',
        ...(this.payload ?? {}),
      };
      this.rows.push(row);
      return { data: row, error: null };
    }
    if (this.mode === 'upsert') {
      const payload = this.payload ?? {};
      const existing = this.rows.find((row) => this.conflictKeys.every((k) => row[k] === payload[k]));
      if (existing) {
        Object.assign(existing, payload);
        return { data: existing, error: null };
      }
      const row: Row = { id: this.nextId(), ...payload };
      this.rows.push(row);
      return { data: row, error: null };
    }
    const matched = this.rows.filter((row) => this.filters.every((f) => f(row)));
    if (this.mode === 'update') {
      for (const row of matched) Object.assign(row, this.payload ?? {});
      return { data: matched, error: null };
    }
    // Selects return snapshot copies, like a real PostgREST response:
    // a concurrent drain's claim must not rewrite the status/attempts
    // values another drain already fetched (that snapshot semantics
    // is exactly what makes the optimistic claim fence meaningful).
    const snapshot = matched.map((row) => ({ ...row }));
    const data = this.limitCount != null ? snapshot.slice(0, this.limitCount) : snapshot;
    return { data, error: null };
  }

  async single(): Promise<{ data: any; error: any }> {
    const { data, error } = this.execute();
    if (Array.isArray(data)) {
      return data.length === 1
        ? { data: data[0], error: null }
        : { data: null, error: { message: `Results contain ${data.length} rows` } };
    }
    return { data, error };
  }

  async maybeSingle(): Promise<{ data: any; error: any }> {
    const { data, error } = this.execute();
    if (Array.isArray(data)) return { data: data[0] ?? null, error: null };
    return { data, error };
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onFulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    const { data, error } = this.execute();
    const value = this.mode === 'update' ? { data: null, error } : { data, error };
    return Promise.resolve(value).then(onFulfilled, onRejected);
  }
}

function makeFakeDb(seed: Record<string, Row[]> = {}, fault: FetchFault | null = null) {
  const tables = new Map<string, Row[]>();
  let counter = 0;
  const nextId = () => `row-${++counter}`;
  const table = (name: string): Row[] => {
    if (!tables.has(name)) tables.set(name, [...(seed[name] ?? [])]);
    return tables.get(name)!;
  };
  const db = {
    from(name: string) { return new FakeQuery(name, table(name), nextId, fault); },
    async rpc() { return { data: null, error: null }; },
  };
  return { db: db as any, tables, table };
}

const ellieSeed = {
  profiles: [{ id: 'user-a', full_name: 'Ada Student', email: 'ada@example.com' }],
  program_enrollments: [{
    id: 'enr-1', user_id: 'user-a', status: 'active', progress_percent: 0,
    course_id: 'course-1', program_id: 'prog-1', programs: { name: 'HVAC', slug: 'hvac' },
  }],
  applications: [{ id: 'app-1', user_id: 'user-a', status: 'pending', programs: { name: 'HVAC' } }],
  program_completion_certificates: [],
  exam_bookings: [],
};

const ZORA_TEST_SECRET = 'test-zora-signing-secret';

function wiredDeps(db: any): UnifiedEngineDeps {
  const parisRunner: UnifiedCommandRunner = async () => ({
    ok: true, executed: true, status: 'completed',
    message: 'Paris executed the repair through the canonical runtime.',
    tool: 'test.repair.tool', provider: 'test-provider', traceId: 'trace-paris-1',
    payload: { repaired: true },
  });
  const lizzyExecutor: LizzyExecutor = async () => ({
    ok: true, executed: true, status: 'completed',
    message: 'Produced the orientation packet.',
    tool: null, payload: { artifact: 'orientation-packet', pages: 12 },
  });
  return {
    db,
    executeCommand: parisRunner,
    lizzyExecute: lizzyExecutor,
    zoraSecret: async () => ZORA_TEST_SECRET,
  };
}

/** Insert a UNIFIED row exactly the way production creation does. */
async function insertUnifiedTask(db: any): Promise<Row> {
  const { data, error } = await db
    .from('ai_tasks')
    .insert({
      agent_type: 'UNIFIED',
      status: 'queued',
      title: 'Prepare the orientation packet',
      description: null,
      tenant_id: 'tenant-1',
      user_id: 'user-a',
      requested_by: 'user-a',
      tool_input: { proof: 'event-trigger' },
      attempts: 0,
      max_attempts: 3,
      studio_run_id: null,
      studio_run_step_id: null,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`insert failed: ${error?.message ?? 'no row'}`);
  return data as Row;
}

const emptyDrainResult: AgentQueueDrainResult = {
  lizzy: null,
  unified: null,
  staleRecovered: 0,
  errors: [],
};

describe('agent queue event trigger (fire on create, never on a schedule)', () => {
  it('(a) creating a UNIFIED row and firing the trigger settles it completed — fire-and-forget, no schedule involved', async () => {
    const { db, table } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    const trigger = createAgentQueueTrigger();

    const created = await insertUnifiedTask(db);
    trigger.fire(db, wiredDeps(db));

    // Fire-and-forget: fire() returned without draining — the row is
    // still queued at this synchronous moment; the creator never
    // waited for the engines.
    const fresh = table('ai_tasks').find((r) => r.id === created.id)!;
    expect(fresh.status).toBe('queued');
    expect(fresh.attempts).toBe(0);
    expect(trigger.state().running).toBe(true);

    await trigger.whenIdle();

    expect(trigger.state()).toEqual({ running: false, rerunRequested: false, drainsCompleted: 1 });
    const row = table('ai_tasks').find((r) => r.id === created.id)!;
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
    expect(row.result_json.engine).toBe('unified-surface-v1');
    expect(Object.keys(row.result_json.consolidated.contributions).sort())
      .toEqual(['check', 'produce', 'repair', 'verify']);
    expect(row.result_json.consolidated.contributions.verify.verdict).toBe('pass');

    const memory = table('agent_memory');
    expect(memory.find((r) => r.memory_key === `check:${created.id}`)?.written_by).toBe(AIAgent.ELLIE);
    expect(memory.find((r) => r.memory_key === `verify:${created.id}`)?.written_by).toBe(AIAgent.ZORA);
  });

  it('(b) two drains running truly concurrently claim the row exactly once — the claim fence, not the trigger, is the guard', async () => {
    const { db, table } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    const created = await insertUnifiedTask(db);

    // Bypass the trigger's coalescing on purpose: two full drains in
    // flight at the same time, as happens when the in-process fire
    // races the database webhook's HTTP drain.
    const [first, second] = await Promise.all([
      runAgentQueueDrain(db, wiredDeps(db)),
      runAgentQueueDrain(db, wiredDeps(db)),
    ]);

    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    expect((first.unified?.claimed ?? 0) + (second.unified?.claimed ?? 0)).toBe(1);
    expect((first.unified?.completed ?? 0) + (second.unified?.completed ?? 0)).toBe(1);

    const row = table('ai_tasks').find((r) => r.id === created.id)!;
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
    // Exactly one Lizzy produce child was created across both drains.
    expect(table('ai_tasks').filter((r) => r.agent_type === 'LIZZY')).toHaveLength(1);
  });

  it('(b) repeated fires during an in-flight drain coalesce into exactly one extra pass', async () => {
    const { db } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    let calls = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const trigger = createAgentQueueTrigger({
      runDrain: async () => {
        calls += 1;
        if (calls === 1) await firstGate;
        return emptyDrainResult;
      },
    });

    trigger.fire(db);
    expect(calls).toBe(1);
    // Three more inserts land while the first drain is still running.
    trigger.fire(db);
    trigger.fire(db);
    trigger.fire(db);
    expect(trigger.state().rerunRequested).toBe(true);

    releaseFirst();
    await trigger.whenIdle();

    // Initial pass + exactly one coalesced rerun — never one drain
    // per insert.
    expect(calls).toBe(2);
    expect(trigger.state()).toEqual({ running: false, rerunRequested: false, drainsCompleted: 2 });
  });

  it('(c) a drain that explodes inside the trigger leaves the insert successful and the row queued for the backstop', async () => {
    const { db, table } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    const logged: Array<{ message: string; meta: Record<string, unknown> }> = [];
    const trigger = createAgentQueueTrigger({
      runDrain: async () => { throw new Error('drain exploded'); },
      logError: (message, meta) => { logged.push({ message, meta }); },
    });

    const created = await insertUnifiedTask(db);
    expect(() => trigger.fire(db, wiredDeps(db))).not.toThrow();
    await trigger.whenIdle();

    // The failure was logged loudly, not swallowed…
    expect(logged).toHaveLength(1);
    expect(logged[0].message).toMatch(/drain runner threw/);
    expect(logged[0].meta.error).toMatch(/drain exploded/);
    // …and the created row is untouched: still queued, never claimed.
    const row = table('ai_tasks').find((r) => r.id === created.id)!;
    expect(row.status).toBe('queued');
    expect(row.attempts).toBe(0);

    // The backstop path (the same runner the daily tick and the
    // manual dispatch call) still claims and settles it.
    const backstop = await runAgentQueueDrain(db, wiredDeps(db));
    expect(backstop.unified?.completed).toBe(1);
    expect(table('ai_tasks').find((r) => r.id === created.id)!.status).toBe('completed');
  });

  it('(d) firing on an empty queue is a clean no-op drain', async () => {
    const { db } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    const logged: unknown[] = [];
    const trigger = createAgentQueueTrigger({
      logError: (message, meta) => { logged.push({ message, meta }); },
    });
    trigger.fire(db, wiredDeps(db));
    trigger.fire(db, wiredDeps(db));
    await trigger.whenIdle();
    expect(logged).toEqual([]);
    expect(trigger.state().drainsCompleted).toBeGreaterThanOrEqual(1);
    expect(trigger.state().running).toBe(false);
  });
});

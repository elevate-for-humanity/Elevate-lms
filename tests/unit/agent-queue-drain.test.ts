import { zoraTaskFinality } from '../../lib/ai/runtime/zora-verification.mjs';
import { describe, expect, it } from 'vitest';
import { AIAgent } from '@/lib/ai/types';
import { runAgentQueueDrain } from '@/lib/autopilot/agent-queue-drain';
import type { UnifiedCommandRunner, UnifiedEngineDeps } from '@/lib/ai/unified/executors';
import type { LizzyExecutor } from '@/lib/ai/lizzy/engine';

/**
 * Agent queue drain proofs (2026-12-13): the runner behind
 * /api/cron/agent-queue-drain — extracted after the engines
 * production proof failed because the drains were reachable only
 * inside the daily autopilot tick, and now fired by insert events
 * (lib/autopilot/agent-queue-trigger.ts + the ai_tasks database
 * trigger) rather than by any schedule. These tests prove the
 * production invocation path itself: a queued UNIFIED row is
 * claimed and drained by runAgentQueueDrain (not just by calling
 * drainUnifiedTasks directly), all four engines contribute through
 * the production Supabase shared-memory adapter, and one stage's
 * failure never strands the others. Only the outer I/O (database
 * transport, model runtime, secrets) is faked.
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
    const data = this.limitCount != null ? matched.slice(0, this.limitCount) : matched;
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
  // No `memory` override on purpose: the drain must run through the
  // production SupabaseSharedMemory adapter over agent_memory, exactly
  // as the deployed route does.
  return {
    db,
    executeCommand: parisRunner,
    lizzyExecute: lizzyExecutor,
    zoraSecret: async () => ZORA_TEST_SECRET,
  };
}

const unifiedProofRow = {
  id: 'unified-1', agent_type: 'UNIFIED', status: 'queued',
  title: 'Prepare the orientation packet', description: null,
  tenant_id: 'tenant-1', user_id: 'user-a', requested_by: 'user-a',
  attempts: 0, max_attempts: 3, studio_run_id: null, studio_run_step_id: null, tool_input: {},
};

describe('runAgentQueueDrain (the /api/cron/agent-queue-drain path)', () => {
  it('claims a queued UNIFIED row and drains it: all four engines contribute, memory is written, the row settles completed', async () => {
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [{ ...unifiedProofRow }],
      agent_memory: [],
    });
    const result = await runAgentQueueDrain(db, wiredDeps(db));

    expect(result.errors).toEqual([]);
    expect(result.lizzy?.claimed).toBe(0);
    expect(result.unified?.claimed).toBe(1);
    expect(result.unified?.completed).toBe(1);
    expect(result.staleRecovered).toBe(0);

    const row = table('ai_tasks').find((r) => r.id === 'unified-1')!;
    expect(row.status).toBe('completed');
    expect(zoraTaskFinality(row, ZORA_TEST_SECRET).final).toBe(true);
    expect(zoraTaskFinality({ ...row, tool_output: { artifact: 'changed' } }, ZORA_TEST_SECRET).final).toBe(false);
    expect(row.attempts).toBe(1);
    expect(row.result_json.engine).toBe('unified-surface-v1');
    expect(Object.keys(row.result_json.consolidated.contributions).sort())
      .toEqual(['check', 'produce', 'repair', 'verify']);
    expect(row.result_json.consolidated.contributions.verify.verdict).toBe('pass');

    // Ellie's check and Zora's signed verdict landed in the real
    // agent_memory table through the production adapter.
    const memory = table('agent_memory');
    const check = memory.find((r) => r.memory_key === 'check:unified-1');
    const verify = memory.find((r) => r.memory_key === 'verify:unified-1');
    expect(check?.written_by).toBe(AIAgent.ELLIE);
    expect(verify?.written_by).toBe(AIAgent.ZORA);
    expect((verify?.value as any)?.verdict).toBe('verified');
    expect(typeof (verify?.value as any)?.signature).toBe('string');

    // Lizzy's produce step ran as its own row in the one queue.
    const lizzyRow = table('ai_tasks').find((r) => r.agent_type === 'LIZZY');
    expect(lizzyRow?.status).toBe('completed');
  });

  it('claims a pending UNIFIED row with attempts=0 — the Dec 18 builder-queue root fix', async () => {
    // `pending` is the ai_tasks DEFAULT status; before this fix neither
    // the lane engines nor the unified drain claimed it, so pending
    // rows at attempts=0 were never touched.
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [{ ...unifiedProofRow, status: 'pending' }],
      agent_memory: [],
    });
    const result = await runAgentQueueDrain(db, wiredDeps(db));

    expect(result.errors).toEqual([]);
    expect(result.unified?.claimed).toBe(1);
    expect(result.unified?.completed).toBe(1);
    const row = table('ai_tasks').find((r) => r.id === 'unified-1')!;
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
  });

  it('pending fix leaves blocked and awaiting-approval UNIFIED rows untouched', async () => {
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [
        { ...unifiedProofRow, id: 'unified-blocked', status: 'blocked' },
        { ...unifiedProofRow, id: 'unified-awaiting', status: 'awaiting_approval' },
        { ...unifiedProofRow, id: 'unified-pending-gated', status: 'pending', approval_status: 'pending' },
      ],
      agent_memory: [],
    });
    const result = await runAgentQueueDrain(db, wiredDeps(db));

    expect(result.unified?.claimed).toBe(0);
    expect(table('ai_tasks').find((r) => r.id === 'unified-blocked')?.status).toBe('blocked');
    expect(table('ai_tasks').find((r) => r.id === 'unified-awaiting')?.status).toBe('awaiting_approval');
    const gated = table('ai_tasks').find((r) => r.id === 'unified-pending-gated')!;
    expect(gated.status).toBe('pending');
    expect(gated.attempts).toBe(0);
  });

  it('isolates a stage failure: a broken unified fetch is recorded and the other stages still run', async () => {
    const fault: FetchFault = {
      table: 'ai_tasks',
      tags: ['eq:agent_type=UNIFIED', 'in:status'],
      message: 'simulated unified fetch failure',
    };
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [{ ...unifiedProofRow }],
      agent_memory: [],
    }, fault);
    const result = await runAgentQueueDrain(db, wiredDeps(db));

    expect(result.unified).toBeNull();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].stage).toBe('unified');
    expect(result.errors[0].message).toMatch(/UNIFIED_FETCH_FAILED/);
    // The stages around the failure still executed.
    expect(result.lizzy?.claimed).toBe(0);
    expect(result.staleRecovered).toBe(0);
    // The row was never claimed by the failed stage.
    const row = table('ai_tasks').find((r) => r.id === 'unified-1')!;
    expect(row.status).toBe('queued');
    expect(row.attempts).toBe(0);
  });

  it.each(['paris', 'ellie', 'lizzy', 'zora', 'lost-claim'])('never counts an unverified %s run as complete', async stage => {
    const {db, table} = makeFakeDb({ ...ellieSeed, profiles: stage === 'ellie' ? [] : ellieSeed.profiles,
      ai_tasks: [{ ...unifiedProofRow }], agent_memory: [] });
    const deps = wiredDeps(db);
    if (stage === 'paris') deps.executeCommand = async () => ({ok: false, executed: false, status: 'blocked', message: 'pending'});
    if (stage === 'lizzy') deps.lizzyExecute = async () => ({ok: false, executed: false, status: 'failed', message: 'failed'});
    if (stage === 'zora') deps.zoraSecret = async () => '';
    if (stage === 'lost-claim') deps.zoraSecret = async () => {
      table('ai_tasks')[0].attempts = 2;
      return ZORA_TEST_SECRET;
    };
    const result = await runAgentQueueDrain(db, deps);
    expect(result.unified?.completed).toBe(0);
    expect(table('ai_tasks')[0].status).toBe(stage === 'lost-claim' ? 'running' : 'blocked');
    if (stage === 'lost-claim') expect(result.unified?.failed).toBe(1);
  });

  it('measures a service health check without inventing a learner or executing a business command',async()=>{
    const goal='PROOF (engines release abcde123): Write a one-line status confirmation stating that the unified agent surface executed this proof task.';
    const {db,table}=makeFakeDb({ai_tasks:[{...unifiedProofRow,tool_input:{proof:'engines-release-abcde123'},command:goal,title:goal}],agent_memory:[]});
    const result=await runAgentQueueDrain(db,{zoraSecret:async()=>ZORA_TEST_SECRET});
    const row=table('ai_tasks')[0];
    expect(result.errors).toEqual([]);
    expect(row.error_message).toBeNull();
    expect(result.unified?.completed).toBe(1);
    expect(row.tool_output).toMatch(/^Unified agent task unified-1 executed on attempt 1\./);
    expect(table('agent_memory').map(r=>r.written_by)).toEqual([AIAgent.PARIS,AIAgent.ELLIE,AIAgent.ZORA]);
    expect(zoraTaskFinality(row,ZORA_TEST_SECRET).final).toBe(true);
    expect(zoraTaskFinality({...row,command:'do something else'},ZORA_TEST_SECRET).final).toBe(false);
    expect(zoraTaskFinality(row,'wrong-key').final).toBe(false);
    expect((await runAgentQueueDrain(db,{zoraSecret:async()=>ZORA_TEST_SECRET})).unified?.claimed).toBe(0);
  });

  it('a diagnostic marker cannot exempt a learner task from profile checks',async()=>{
    const {db,table}=makeFakeDb({...ellieSeed,profiles:[],ai_tasks:[{...unifiedProofRow,tool_input:{kind:'unified.health'}}],agent_memory:[]});
    const result=await runAgentQueueDrain(db,wiredDeps(db));
    expect(result.unified?.completed).toBe(0);
    expect(table('ai_tasks')).toHaveLength(1);
    expect(table('ai_tasks')[0].error_message).toContain('UNIFIED_ELLIE_PROFILE_UNAVAILABLE');
  });

  it.each([{requires_approval:true},{approval_status:'pending'},{studio_run_id:'another-run'},{attempts:3}])('leaves protected rows untouched %j',async guard=>{
    const {db,table}=makeFakeDb({ai_tasks:[{...unifiedProofRow,...guard}],agent_memory:[]});
    const result=await runAgentQueueDrain(db,wiredDeps(db));
    expect(result.unified?.claimed).toBe(0);
    expect(table('ai_tasks')[0].status).toBe('queued');
  });

  it('an empty queue drains cleanly with zero claims and no errors', async () => {
    const { db } = makeFakeDb({ ...ellieSeed, ai_tasks: [], agent_memory: [] });
    const result = await runAgentQueueDrain(db, wiredDeps(db));
    expect(result.errors).toEqual([]);
    expect(result.lizzy?.claimed).toBe(0);
    expect(result.unified?.claimed).toBe(0);
    expect(result.staleRecovered).toBe(0);
  });
});

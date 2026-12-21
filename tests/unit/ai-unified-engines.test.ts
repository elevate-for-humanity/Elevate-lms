import { describe, expect, it } from 'vitest';
import { AIAgent } from '@/lib/ai/types';
import {
  DelegationRouter,
  InMemorySharedMemory,
  SharedChatSurface,
  createUnifiedSurface,
  drainUnifiedTasks,
  ellieCheckExecutor,
  isComplete,
  lizzyProduceExecutor,
  parisRepairExecutor,
  zoraVerifyExecutor,
  type UnifiedCommandRunner,
  type UnifiedEngineDeps,
} from '@/lib/ai/unified';
import { LIZZY_ENGINE_ID, type LizzyExecutor } from '@/lib/ai/lizzy/engine';
// Plain .mjs verifier, used here to authenticate Zora's record independently.
import { zoraSignatureValid, zoraTaskFinality, verifyProducedOutput } from '@/lib/ai/runtime/zora-verification.mjs';

/**
 * Items 1-4 wiring proofs (2026-12-13): each unified agent's registered
 * executor runs that agent's REAL engine code — Paris through the
 * canonical runtime seam, Ellie through buildStudentEllieContext, Lizzy
 * through executeLizzyTask against the production Supabase store
 * adapter, Zora through verifyProducedOutput — with only the outer I/O
 * (database transport, model runtime, secrets) faked. A stub
 * contribution (seam-pending) or a fabricated output fails these tests.
 */

const scope = { tenantId: 'tenant-1', userId: 'user-a' };
const ZORA_TEST_SECRET = 'test-zora-signing-secret';

// ---------------------------------------------------------------------------
// Fake chainable Supabase transport over in-memory tables. Supports the
// exact chains the production code under test issues: select/eq/in/is/
// order/limit with single/maybeSingle/await terminals, insert+select,
// and guarded update+select.
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

function resolveColumn(row: Row, column: string): unknown {
  const arrow = column.indexOf('->>');
  if (arrow > 0) {
    const base = row[column.slice(0, arrow)] as Row | null | undefined;
    return base?.[column.slice(arrow + 3)] ?? null;
  }
  return row[column];
}

class FakeQuery implements PromiseLike<{ data: any; error: any }> {
  private mode: 'select' | 'insert' | 'update' = 'select';
  private payload: Row | null = null;
  private filters: Array<(row: Row) => boolean> = [];
  private limitCount: number | null = null;

  constructor(private rows: Row[], private nextId: () => string) {}

  select(): this { return this; }

  insert(payload: Row): this { this.mode = 'insert'; this.payload = payload; return this; }

  update(payload: Row): this { this.mode = 'update'; this.payload = payload; return this; }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => resolveColumn(row, column) === value);
    return this;
  }

  is(column: string, value: unknown): this {
    this.filters.push((row) => (resolveColumn(row, column) ?? null) === value);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(resolveColumn(row, column)));
    return this;
  }

  order(): this { return this; }

  limit(count: number): this { this.limitCount = count; return this; }

  private execute(): { data: any; error: any } {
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

function makeFakeDb(seed: Record<string, Row[]> = {}) {
  const tables = new Map<string, Row[]>();
  let counter = 0;
  const nextId = () => `row-${++counter}`;
  const table = (name: string): Row[] => {
    if (!tables.has(name)) tables.set(name, [...(seed[name] ?? [])]);
    return tables.get(name)!;
  };
  const db = {
    from(name: string) { return new FakeQuery(table(name), nextId); },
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

const fakeParisRunner = (calls: Array<{ command: string; context: any }>): UnifiedCommandRunner =>
  async (command, context) => {
    calls.push({ command, context });
    return {
      ok: true, executed: true, status: 'completed',
      message: 'Paris executed the repair through the canonical runtime.',
      tool: 'test.repair.tool', provider: 'test-provider', traceId: 'trace-paris-1',
      payload: { repaired: true },
    };
  };

const fakeLizzyExecutor = (calls: string[]): LizzyExecutor =>
  async (command) => {
    calls.push(command);
    return {
      ok: true, executed: true, status: 'completed',
      message: 'Produced the orientation packet.',
      tool: null, payload: { artifact: 'orientation-packet', pages: 12 },
    };
  };

function wiredDeps(overrides: Partial<UnifiedEngineDeps> = {}):
  UnifiedEngineDeps & { parisCalls: any[]; lizzyCalls: string[]; table: (name: string) => Row[] } {
  const parisCalls: any[] = [];
  const lizzyCalls: string[] = [];
  const fake = makeFakeDb({ ...ellieSeed, ai_tasks: [] });
  return {
    db: fake.db,
    memory: new InMemorySharedMemory(),
    executeCommand: fakeParisRunner(parisCalls),
    lizzyExecute: fakeLizzyExecutor(lizzyCalls),
    zoraSecret: async () => ZORA_TEST_SECRET,
    parisCalls,
    lizzyCalls,
    table: fake.table,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Per-agent execution proofs — routed through the DelegationRouter's
// surface exactly as production runs them.
// ---------------------------------------------------------------------------

describe('PARIS executor (repair)', () => {
  it('routes through the delegation router and executes via the canonical runtime as PARIS', async () => {
    const deps = wiredDeps();
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    surface.registerExecutor(AIAgent.PARIS, parisRepairExecutor(deps));
    expect(new DelegationRouter().delegate('repair').agent).toBe(AIAgent.PARIS);

    const result = await surface.runUnifiedTask('task-paris', scope, 'Repair the enrollment banner');
    const contribution = result.contributions.repair;
    expect(contribution?.status).toBe('contributed');
    expect(contribution?.agent).toBe(AIAgent.PARIS);
    // The canonical runtime was actually invoked, as PARIS, with the task as its command.
    expect(deps.parisCalls).toHaveLength(1);
    expect(deps.parisCalls[0].command).toBe('Repair the enrollment banner');
    expect(deps.parisCalls[0].context.agent).toBe('PARIS');
    const output = contribution?.output as any;
    expect(output.engine).toBe('paris-canonical-runtime');
    expect(output.executed).toBe(true);
    expect(output.tool).toBe('test.repair.tool');
    expect(output.traceId).toBe('trace-paris-1');
  });
});

describe('ELLIE executor (check)', () => {
  it('runs buildStudentEllieContext over the scoped student records and writes her check to shared memory', async () => {
    const deps = wiredDeps();
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    surface.registerExecutor(AIAgent.ELLIE, ellieCheckExecutor(deps));
    expect(new DelegationRouter().delegate('check').agent).toBe(AIAgent.ELLIE);

    const result = await surface.runUnifiedTask('task-ellie', scope, 'Check Ada before orientation');
    const contribution = result.contributions.check;
    expect(contribution?.status).toBe('contributed');
    expect(contribution?.agent).toBe(AIAgent.ELLIE);
    const output = contribution?.output as any;
    expect(output.engine).toBe('ellie-student-records');
    expect(output.studentFound).toBe(true);
    expect(output.enrollments).toEqual([
      { id: 'enr-1', status: 'active', progressPercent: 0, program: 'HVAC' },
    ]);
    expect(output.flags).toContain('enrollment_not_started:enr-1');
    expect(output.flags).toContain('application_open:app-1:pending');
    // Her check is in shared memory, written under her own identity.
    const entry = await surface.memory.read(scope, 'check:task-ellie');
    expect(entry?.writtenBy).toBe(AIAgent.ELLIE);
    expect((entry?.value as any)?.engine).toBe('ellie-student-records');
  });
});

describe('LIZZY executor (produce)', () => {
  it('executes through her real queue engine: the ai_tasks row is claimed, run, and recorded completed', async () => {
    const deps = wiredDeps();
    const surface = createUnifiedSurface(deps);
    expect(new DelegationRouter().delegate('produce').agent).toBe(AIAgent.LIZZY);

    const result = await surface.runUnifiedTask('task-lizzy', scope, 'Prepare the orientation packet');
    const contribution = result.contributions.produce;
    expect(contribution?.status).toBe('contributed');
    expect(contribution?.agent).toBe(AIAgent.LIZZY);
    const output = contribution?.output as any;
    expect(output.engine).toBe(LIZZY_ENGINE_ID);
    expect(output.outcome).toBe('completed');
    expect(output.status).toBe('completed');
    expect(output.toolOutput).toEqual({ artifact: 'orientation-packet', pages: 12 });
    expect(deps.lizzyCalls).toEqual(['Prepare the orientation packet']);
    // The engine's own record on the queue row proves the run: claimed
    // (attempts fence advanced), completed, stamped with her engine id.
    const row = deps.table('ai_tasks').find((r) => r.agent_type === 'LIZZY');
    expect(row?.status).toBe('completed');
    expect(row?.attempts).toBe(1);
    expect(row?.result_json?.engine).toBe(LIZZY_ENGINE_ID);
    expect(row?.result_json?.executed).toBe(true);
    expect(row?.tool_output).toEqual({ artifact: 'orientation-packet', pages: 12 });
  });
});

describe('ZORA executor (verify)', () => {
  it('issues a signed verdict over the produced artifact and records it in shared memory', async () => {
    const deps = wiredDeps();
    const surface = createUnifiedSurface(deps);
    expect(new DelegationRouter().delegate('verify').agent).toBe(AIAgent.ZORA);

    const result = await surface.runUnifiedTask('task-zora', scope, 'Prepare the orientation packet');
    const contribution = result.contributions.verify;
    expect(contribution?.status).toBe('contributed');
    expect(contribution?.agent).toBe(AIAgent.ZORA);
    expect(contribution?.verdict).toBe('pass');
    const record = (contribution?.output as any).record;
    expect(record.verifier).toBe('ZORA');
    expect(record.subjectType).toBe('ai_task');
    expect(record.subjectId).toBe('task-zora');
    expect(record.verdict).toBe('verified');
    expect(zoraSignatureValid(record, ZORA_TEST_SECRET)).toBe(true);
    const entry = await surface.memory.read(scope, 'verify:task-zora');
    expect(entry?.writtenBy).toBe(AIAgent.ZORA);
  });

  it('rejects when the goal declares bounded parts no artifact accounts for — and the other agents still stand', async () => {
    const deps = wiredDeps();
    const surface = createUnifiedSurface(deps);
    // A goal in the bounded-parts format PARIS goals are authored in
    // (see lib/devstudio/paris-goal-parts.mjs): two declared parts, and
    // the produce step yields no file artifacts to account for them.
    const goal = [
      'Goal: produce the orientation packet.',
      '',
      'FIX:',
      '1. Add a new migration revising claim_video_jobs in supabase/migrations.',
      '2. Add tests in tests/unit/orientation-packet.test.ts.',
    ].join('\n');
    const result = await surface.runUnifiedTask('task-zora-reject', scope, goal);
    // Paris, Ellie and Lizzy all executed; Zora's rejection is a
    // recorded QA signal, not a veto over their work (NO-BOTTLENECK).
    expect(result.contributions.repair?.status).toBe('contributed');
    expect(result.contributions.check?.status).toBe('contributed');
    expect(result.contributions.produce?.status).toBe('contributed');
    expect(result.contributions.verify?.status).toBe('contributed');
    expect(result.contributions.verify?.verdict).toBe('fail');
    const record = (result.contributions.verify?.output as any).record;
    expect(record.verdict).toBe('rejected');
    expect(record.reasons.join(' ')).toMatch(/GOAL_PARTS_UNVERIFIABLE_NO_ARTIFACT|GOAL_PART_\d+_UNADDRESSED/);
    expect(isComplete(result)).toBe(false);
  });

  it('fails closed without her signing secret — the contribution records failed, never a fabricated verdict', async () => {
    const deps = wiredDeps({ zoraSecret: async () => '' });
    const surface = createUnifiedSurface(deps);
    const result = await surface.runUnifiedTask('task-zora-nosecret', scope, 'Prepare the orientation packet');
    expect(result.contributions.verify?.status).toBe('failed');
    expect((result.contributions.verify?.output as any)?.error).toMatch(/ZORA_SIGNING_SECRET_REQUIRED/);
    expect(result.contributions.produce?.status).toBe('contributed');
  });
});

// ---------------------------------------------------------------------------
// All four together
// ---------------------------------------------------------------------------

describe('the four engines working together', () => {
  it('retains a durable asynchronous repair receipt without running Lizzy or passing Zora', async () => {
    const repairId = 'af36a9dc-7a0f-4638-a09b-ff31023a76ef';
    const deps = wiredDeps({executeCommand: async () => ({
      ok:true, executed:true, status:'running', tool:'studio.engineering.execute',
      message:'Accepted', payload:{repairId,status:'queued',executed:false},
    })});
    const {db,table} = makeFakeDb({...ellieSeed, ai_tasks:[{
      id:'unified-wait', agent_type:'UNIFIED', status:'queued',
      title:'Repair the platform', tenant_id:'tenant-1', user_id:'user-a', requested_by:'user-a',
      attempts:0, max_attempts:3, studio_run_id:null, studio_run_step_id:null, tool_input:{},
    }]});
    const summary = await drainUnifiedTasks(db, {...deps,db});
    const row = table('ai_tasks').find(r => r.id === 'unified-wait')!;
    expect(summary.completed).toBe(0);
    expect(row.status).toBe('blocked');
    expect(row.result_json.phase).toBe('awaiting_paris_certification');
    expect(row.result_json.unifiedRepairId).toBe(repairId);
    expect(row.result_json.consolidated.contributions.repair.status).toBe('pending');
    expect(row.result_json.consolidated.contributions.verify.verdict).toBe('fail');
    expect(table('ai_tasks').filter(r => r.agent_type === 'LIZZY')).toHaveLength(0);
    expect((await drainUnifiedTasks(db, {...deps,db})).claimed).toBe(0);
  });

  it('does not enqueue production or sign a success if upstream work is missing', async () => {
    const deps = wiredDeps();
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    surface.registerExecutor(AIAgent.LIZZY, lizzyProduceExecutor(deps));
    surface.registerExecutor(AIAgent.ZORA, zoraVerifyExecutor(deps));
    const result = await surface.runUnifiedTask('absent',scope,'Create a report');
    expect(result.contributions.produce?.status).toBe('failed');
    expect(result.contributions.verify?.verdict).toBe('fail');
    expect(deps.table('ai_tasks')).toHaveLength(0);
    expect(isComplete(result)).toBe(false);
  });

  it('one task, one consolidated result: repair -> check -> produce -> verify, complete', async () => {
    const deps = wiredDeps();
    const surface = createUnifiedSurface(deps);
    for (const agent of [AIAgent.PARIS, AIAgent.ELLIE, AIAgent.LIZZY, AIAgent.ZORA]) {
      expect(surface.hasExecutor(agent)).toBe(true);
    }
    const result = await surface.runUnifiedTask('task-all-four', scope, 'Prepare the orientation packet');
    expect(isComplete(result)).toBe(true);
    expect(result.contributions.repair?.agent).toBe(AIAgent.PARIS);
    expect(result.contributions.check?.agent).toBe(AIAgent.ELLIE);
    expect(result.contributions.produce?.agent).toBe(AIAgent.LIZZY);
    expect(result.contributions.verify?.agent).toBe(AIAgent.ZORA);
    expect(result.contributions.verify?.verdict).toBe('pass');
    // Each engine really ran: Paris hit the runtime, Lizzy hit her
    // executor, Ellie's check and Zora's verdict are both in shared
    // memory for any agent in the scope to recall.
    expect(deps.parisCalls).toHaveLength(1);
    expect(deps.lizzyCalls).toEqual(['Prepare the orientation packet']);
    expect(await surface.recall(scope, 'check:task-all-four')).toBeTruthy();
    expect(await surface.recall(scope, 'verify:task-all-four')).toBeTruthy();
    expect(surface.getResult(scope, 'task-all-four')).toEqual(result);
  });
});

// ---------------------------------------------------------------------------
// Queue drain — the production invocation path
// ---------------------------------------------------------------------------

describe('drainUnifiedTasks (autopilot tick path)', () => {
  it('claims a queued UNIFIED row, runs all four engines, and records the row completed with the consolidated result', async () => {
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [{
        id: 'unified-1', agent_type: 'UNIFIED', status: 'queued',
        title: 'Prepare the orientation packet', description: null,
        tenant_id: 'tenant-1', user_id: 'user-a', requested_by: 'user-a',
        attempts: 0, max_attempts: 3, studio_run_id: null, studio_run_step_id: null, tool_input: {},
      }],
    });
    const deps = wiredDeps({ db });
    const summary = await drainUnifiedTasks(db, deps, 5);
    expect(summary.claimed).toBe(1);
    expect(summary.completed).toBe(1);
    const row = table('ai_tasks').find((r) => r.id === 'unified-1')!;
    expect(row.status).toBe('completed');
    expect(row.result_json.engine).toBe('unified-surface-v1');
    expect(row.result_json.consolidated.taskId).toBe('unified-1');
    expect(zoraTaskFinality(row, ZORA_TEST_SECRET).final).toBe(true);
    const tampered = structuredClone(row);
    tampered.result_json.consolidated.contributions.repair.output.status = 'advisory';
    expect(zoraTaskFinality(tampered, ZORA_TEST_SECRET).final).toBe(false);
    const legacy = structuredClone(row);
    legacy.result_json.zoraVerification = verifyProducedOutput({taskId: row.id, goal: row.title, output:row.tool_output, secret:ZORA_TEST_SECRET});
    expect(zoraTaskFinality(legacy, ZORA_TEST_SECRET).final).toBe(false);
    const missing = structuredClone(row);
    delete missing.result_json.consolidated.contributions.check;
    expect(zoraTaskFinality(missing, ZORA_TEST_SECRET).final).toBe(false);
    expect(Object.keys(row.result_json.consolidated.contributions).sort())
      .toEqual(['check', 'produce', 'repair', 'verify']);
    // Lizzy's produce step landed in the same queue as its own row.
    const lizzyRow = table('ai_tasks').find((r) => r.agent_type === 'LIZZY');
    expect(lizzyRow?.status).toBe('completed');
    expect(lizzyRow?.result_json?.engine).toBe(LIZZY_ENGINE_ID);
  });

  it('stored result and shared memory agree on the canonical agent names (the Dec 14 ELLA/ELLIE proof wrinkle)', async () => {
    const { db, table } = makeFakeDb({
      ...ellieSeed,
      ai_tasks: [{
        id: 'unified-1', agent_type: 'UNIFIED', status: 'queued',
        title: 'Prepare the orientation packet', description: null,
        tenant_id: 'tenant-1', user_id: 'user-a', requested_by: 'user-a',
        attempts: 0, max_attempts: 3, studio_run_id: null, studio_run_step_id: null, tool_input: {},
      }],
    });
    const deps = wiredDeps({ db });
    const summary = await drainUnifiedTasks(db, deps, 5);
    expect(summary.completed).toBe(1);
    const row = table('ai_tasks').find((r) => r.id === 'unified-1')!;
    const contributions = row.result_json.consolidated.contributions;
    // Every contribution carries its role's canonical agent — in the
    // contribution field AND in any identity embedded in its output.
    expect(contributions.repair.agent).toBe('PARIS');
    expect(contributions.check.agent).toBe('ELLIE');
    expect(contributions.check.output.agent).toBe('ELLIE');
    expect(contributions.produce.agent).toBe('LIZZY');
    expect(contributions.produce.output.agent).toBe('LIZZY');
    expect(contributions.verify.agent).toBe('ZORA');
    expect(contributions.verify.output.agent).toBe('ZORA');
    expect(JSON.stringify(row.result_json)).not.toContain('ELLA');
    // The memory side of the same run: provenance and the value's own
    // embedded identity agree with the result above.
    const checkEntry = await deps.memory.read(scope, 'check:unified-1');
    expect(checkEntry?.writtenBy).toBe(AIAgent.ELLIE);
    expect((checkEntry?.value as any).agent).toBe('ELLIE');
    const verifyEntry = await deps.memory.read(scope, 'verify:unified-1');
    expect(verifyEntry?.writtenBy).toBe(AIAgent.ZORA);
    expect(JSON.stringify(checkEntry)).not.toContain('ELLA');
    expect(JSON.stringify(verifyEntry)).not.toContain('ELLA');
  });

  it('records an unscoped row as blocked instead of stranding it, and never claims Studio-bound rows', async () => {
    const { db, table } = makeFakeDb({
      ai_tasks: [
        {
          id: 'unified-unscoped', agent_type: 'UNIFIED', status: 'queued',
          title: 'Prepare the orientation packet', tenant_id: null, user_id: null,
          attempts: 0, studio_run_id: null, studio_run_step_id: null, tool_input: {},
        },
        {
          id: 'unified-studio', agent_type: 'UNIFIED', status: 'queued',
          title: 'Prepare the orientation packet', tenant_id: 'tenant-1', user_id: 'user-a',
          attempts: 0, studio_run_id: 'run-1', studio_run_step_id: null, tool_input: {},
        },
      ],
    });
    const summary = await drainUnifiedTasks(db, wiredDeps({ db }), 5);
    expect(summary.claimed).toBe(0);
    expect(summary.failed).toBe(1);
    expect(table('ai_tasks').find((r) => r.id === 'unified-unscoped')?.status).toBe('blocked');
    expect(table('ai_tasks').find((r) => r.id === 'unified-studio')?.status).toBe('queued');
  });
});

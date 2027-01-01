// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Invicta LIVE VIEW proofs (Dec 24, 2026) — Elizabeth's direction:
 * customers watch the work as it happens, Replit-style (steps, files,
 * output) and watch the browser agent's steps for browser jobs.
 *
 * These tests pin the three layers of that view against the REAL
 * record shapes the platform writes:
 *   1. Work-evidence extraction from studio_run_steps.output — the
 *      envelope the step drain settles from a bound ai_task
 *      ({ task_id, tool, result, evaluation }), with the engineering
 *      result shapes the platform actually produces (changed_files +
 *      summary + observations; own-engine files with content).
 *   2. The step drain's new ledger recording: a settling step appends
 *      step.completed / step.failed events carrying that evidence,
 *      and a dispatched step appends step.started — driven through
 *      the real drain with the checkpoint machinery mocked, in the
 *      style of tests/unit/studio-step-drain.test.ts.
 *   3. The customer feed (lib/invicta/live-feed.ts): owner-scoped
 *      (another customer's run is null → 404 at the route), cursor
 *      filtering on the event ledger, step work attached, and the
 *      browser narration shaped from the bound browser.execute
 *      task's persisted checkpoints (steps + history).
 */

// ─── Layer 1 + browser shaping: pure functions ─────────────────────

import {
  extractStepWorkEvidence,
  shapeBrowserNarration,
  stepWorkEventForOutcome,
} from '@/lib/devstudio/studio-work-evidence';

describe('extractStepWorkEvidence', () => {
  it('shapes the PARIS engineering result: changed files, summary, verdict', () => {
    const evidence = extractStepWorkEvidence({
      task_id: 'task-9',
      tool: 'studio.engineering.execute',
      result: {
        ok: true,
        status: 'running',
        branch: { name: 'paris/repair-1', sha: 'abc123' },
        changed_files: ['lib/invicta/live-feed.ts', 'tests/unit/invicta-live-feed.test.ts'],
        summary: 'Added the live feed endpoint and its tests.',
        observations: ['Inspected the jobs route before editing.'],
      },
      evaluation: { status: 'PASS', reasons: [] },
    });
    expect(evidence.taskId).toBe('task-9');
    expect(evidence.tool).toBe('studio.engineering.execute');
    expect(evidence.evaluationStatus).toBe('PASS');
    expect(evidence.summary).toBe('Added the live feed endpoint and its tests.');
    expect(evidence.files).toEqual([
      { path: 'lib/invicta/live-feed.ts', content: null, contentTruncated: false },
      { path: 'tests/unit/invicta-live-feed.test.ts', content: null, contentTruncated: false },
    ]);
    expect(evidence.observations).toEqual(['Inspected the jobs route before editing.']);
  });

  it('shapes the own-engine result: files carry content, bounded', () => {
    const big = 'x'.repeat(25_000);
    const evidence = extractStepWorkEvidence({
      task_id: 'task-2',
      tool: 'studio.engineering.execute',
      result: {
        files: [
          { path: 'lib/a.ts', content: 'export const a = 1;' },
          { path: 'lib/b.ts', content: big },
        ],
        summary: 'Wrote two files.',
      },
      evaluation: { status: 'PASS' },
    });
    expect(evidence.files[0]).toEqual({
      path: 'lib/a.ts',
      content: 'export const a = 1;',
      contentTruncated: false,
    });
    expect(evidence.files[1].path).toBe('lib/b.ts');
    expect(evidence.files[1].contentTruncated).toBe(true);
    expect(evidence.files[1].content?.length).toBe(20_000);
  });

  it('parses the drain-stringified envelope and the legacy_output wrapper', () => {
    const envelope = {
      task_id: 'task-3',
      tool: 'system.health',
      result: { output: 'All services healthy.' },
      evaluation: { status: 'PASS' },
    };
    const fromString = extractStepWorkEvidence(JSON.stringify(envelope));
    expect(fromString.outputExcerpt).toBe('All services healthy.');
    const fromLegacy = extractStepWorkEvidence({ legacy_output: JSON.stringify(envelope) });
    expect(fromLegacy.outputExcerpt).toBe('All services healthy.');
    expect(fromLegacy.taskId).toBe('task-3');
  });

  it('survives empty and malformed output without inventing work', () => {
    for (const value of [null, undefined, 42, {}, { result: null }]) {
      const evidence = extractStepWorkEvidence(value);
      expect(evidence.files).toEqual([]);
      expect(evidence.summary).toBeNull();
      expect(evidence.outputExcerpt).toBeNull();
    }
    const running = extractStepWorkEvidence({ task_id: 't', tool: 'x', status: 'running' });
    expect(running.taskId).toBe('t');
    expect(running.files).toEqual([]);
  });
});

describe('stepWorkEventForOutcome', () => {
  it('builds the step.completed ledger event with event-bounded evidence', () => {
    const event = stepWorkEventForOutcome({
      outcome: 'verified',
      stepTitle: 'Build the live feed',
      stepOutput: {
        task_id: 'task-9',
        tool: 'studio.engineering.execute',
        result: { changed_files: ['lib/x.ts'], summary: 'Done.' },
        evaluation: { status: 'PASS' },
      },
    });
    expect(event.eventType).toBe('step.completed');
    expect(event.level).toBe('info');
    expect(event.message).toContain('Build the live feed completed');
    expect(event.payload.files).toEqual([
      { path: 'lib/x.ts', content: null, contentTruncated: false },
    ]);
    expect(event.payload.evaluation).toBe('PASS');
  });

  it('builds step.failed with the failure message and reasons', () => {
    const event = stepWorkEventForOutcome({
      outcome: 'failed',
      stepTitle: 'Run the tests',
      stepOutput: {
        task_id: 'task-4',
        tool: 'shell.run',
        result: { output: '2 tests failed' },
        evaluation: { status: 'FAIL_BLOCKING', reasons: ['Tests did not pass.'] },
      },
      failureMessage: 'Tests did not pass.',
    });
    expect(event.eventType).toBe('step.failed');
    expect(event.level).toBe('error');
    expect(event.message).toContain('Tests did not pass.');
    expect(event.payload.reasons).toEqual(['Tests did not pass.']);
  });

  it('builds step.awaiting_approval as a warning', () => {
    const event = stepWorkEventForOutcome({
      outcome: 'awaiting_approval',
      stepTitle: 'Publish the change',
      stepOutput: 'Human approval required',
    });
    expect(event.eventType).toBe('step.awaiting_approval');
    expect(event.level).toBe('warning');
  });
});

describe('shapeBrowserNarration', () => {
  const runningTask = {
    id: 'btask-1',
    status: 'running',
    error_message: null,
    tool_output: null,
    result_json: {
      ok: true,
      status: 'running',
      steps: [
        {
          turn: 1,
          actions: 2,
          summary: 'Opened the supplier portal and went to the sign-in page.',
          url: 'https://supplier.example.com/login',
          provider: 'elevate',
          model: 'paris-browser',
          durationMs: 3200,
        },
        {
          turn: 2,
          actions: 1,
          summary: 'Signed in and opened the invoices list.',
          url: 'https://supplier.example.com/invoices',
          provider: 'elevate',
          model: 'paris-browser',
          durationMs: 2100,
        },
      ],
      history: [
        {
          actions: [{ type: 'navigate' }, { type: 'click_ref', ref: 'e3' }],
          summary: 'Opened the supplier portal and went to the sign-in page.',
          url: 'https://supplier.example.com/login',
        },
        {
          actions: [{ type: 'fill_ref', ref: 'e7' }],
          summary: 'Signed in and opened the invoices list.',
          url: 'https://supplier.example.com/invoices',
        },
      ],
      usage: { totalTokens: 1200 },
    },
  };

  it('zips checkpoints with their action records, newest page last', () => {
    const narration = shapeBrowserNarration(runningTask);
    expect(narration?.phase).toBe('running');
    expect(narration?.currentUrl).toBe('https://supplier.example.com/invoices');
    expect(narration?.turns).toHaveLength(2);
    expect(narration?.turns[0].actions).toEqual([
      { type: 'navigate', ref: null },
      { type: 'click_ref', ref: 'e3' },
    ]);
    expect(narration?.turns[1].actions).toEqual([{ type: 'fill_ref', ref: 'e7' }]);
    expect(narration?.turns[1].durationMs).toBe(2100);
  });

  it('surfaces the authentication pause with its reason', () => {
    const narration = shapeBrowserNarration({
      id: 'btask-2',
      status: 'queued',
      result_json: {
        ok: true,
        status: 'awaiting_authentication',
        authenticationRequired: true,
        reason: 'Sign in securely in the existing Studio browser to resume this task.',
        steps: [],
        history: [],
      },
      tool_output: null,
    });
    expect(narration?.phase).toBe('awaiting_authentication');
    expect(narration?.reason).toContain('Sign in securely');
    expect(narration?.turns).toEqual([]);
  });

  it('surfaces the completed output as the result', () => {
    const narration = shapeBrowserNarration({
      id: 'btask-3',
      status: 'completed',
      result_json: {
        ok: true,
        output: 'Found 3 overdue invoices: #1041, #1057, #1062.',
        steps: [{ turn: 1, actions: 1, summary: 'Read the invoices page.', url: 'https://supplier.example.com/invoices' }],
        history: [{ actions: [{ type: 'navigate' }], summary: 'Read the invoices page.', url: 'https://supplier.example.com/invoices' }],
      },
      tool_output: null,
    });
    expect(narration?.phase).toBe('completed');
    expect(narration?.output).toContain('3 overdue invoices');
  });

  it('returns null without a task', () => {
    expect(shapeBrowserNarration(null)).toBeNull();
    expect(shapeBrowserNarration({ status: 'running' })).toBeNull();
  });
});

// ─── Layer 2: the drain records step.started / step.completed ──────

const drainMocks = vi.hoisted(() => ({
  getSecret: vi.fn(),
  checkZoraSecret: vi.fn(),
  createAiTask: vi.fn(),
  runTaskExecution: vi.fn(),
  ensureRun: vi.fn(),
  startStep: vi.fn(),
  sync: vi.fn(),
  verify: vi.fn(),
  fail: vi.fn(),
  refresh: vi.fn(),
  appendEvent: vi.fn(),
  readCheckpoint: vi.fn(),
}));

vi.mock('@/lib/secrets', () => ({ getSecret: drainMocks.getSecret }));
vi.mock('@/lib/ai/zora-alarm', () => ({ checkZoraSecret: drainMocks.checkZoraSecret }));
vi.mock('@/lib/devstudio/os/task-runner', () => ({
  createAiTask: drainMocks.createAiTask,
  runTaskExecution: drainMocks.runTaskExecution,
}));
vi.mock('@/lib/ai/tools/registry', () => ({
  // Classifications mirror the real registry (studio.engineering.execute
  // is a registered write; everything else here reads).
  getAITool: (name: string) => ({
    classification: name === 'studio.engineering.execute' ? 'write' : 'read',
    idempotent: true,
  }),
}));
vi.mock('@/lib/ai/paris-identity', () => ({
  parisCapabilityRole: (value?: string | null) => {
    const upper = String(value ?? '').toUpperCase();
    return ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'].includes(upper) ? upper : undefined;
  },
}));
vi.mock('@/lib/devstudio/studio-run', () => ({
  ensureCanonicalStudioRun: drainMocks.ensureRun,
  startCanonicalStudioStep: drainMocks.startStep,
  syncCanonicalStudioRunCheckpoint: drainMocks.sync,
  readOwnedStudioCheckpoint: drainMocks.readCheckpoint,
  refreshCanonicalStudioTaskCheckpoint: drainMocks.refresh,
  verifyCanonicalStudioStep: drainMocks.verify,
  failCanonicalStudioStep: drainMocks.fail,
  appendStudioRunEvent: drainMocks.appendEvent,
}));
vi.mock('@/lib/devstudio/studio-checkpoint-snapshot', () => ({
  restoreCheckpointGraph: (plan: any, _run: any, snapshot: any) => {
    const byKey = new Map(snapshot.steps.map((s: any) => [s.plan_step_id, s]));
    for (const step of plan.steps) {
      const canonical = byKey.get(step.id);
      if (!canonical) continue;
      step.task_id = canonical.task_id ?? undefined;
      step.status = canonical.state === 'verified' ? 'done'
        : canonical.state === 'blocked' ? 'awaiting_approval'
        : canonical.state;
    }
  },
}));

import { drainStudioSteps } from '@/lib/devstudio/studio-step-drain';

const LIVE_PLAN = {
  id: 'plan-live',
  goal: 'Build the live feed',
  status: 'pending',
  created_at: '2026-12-24T00:00:00.000Z',
  steps: [
    { id: 's1', order: 1, title: 'Build the live feed', command: 'Build the live feed endpoint', runner: 'ROUTER', status: 'pending' },
  ],
};

function liveSnapshot() {
  return {
    content: JSON.stringify(structuredClone(LIVE_PLAN)),
    content_revision: 3,
    run_id: 'run-1',
    graph_revision: 7,
    run_state: 'planning',
    steps: [{ id: 'step-1', plan_step_id: 's1', state: 'pending', dispatch_state: null, task_id: null, task: null }],
  };
}

function drainFakeDb(taskSequence: Array<Record<string, unknown> | null>) {
  const queue = [...taskSequence];
  const tasksChain: Record<string, unknown> = {};
  tasksChain.eq = () => tasksChain;
  tasksChain.maybeSingle = async () => ({ data: queue.shift() ?? null, error: null });
  return {
    // Drain selection is one SQL contract (select_studio_drain_runs_v1,
    // migration 20261225230000); the fake serves runs through that RPC
    // only, mirroring tests/unit/studio-step-drain.test.ts.
    rpc: async (fn: string, _args: Record<string, unknown>) => {
      if (fn === 'select_studio_drain_runs_v1') {
        return {
          data: [{
            id: 'run-1', user_id: 'owner-1', organization_id: null,
            conversation_id: null, context: { plan_id: 'plan-live' },
            created_at: '2026-12-24T00:00:00.000Z', lane: 1,
          }],
          error: null,
        };
      }
      throw new Error(`Unexpected rpc ${fn}`);
    },
    from: (table: string) => {
      if (table === 'studio_run_steps') {
        const chain: Record<string, unknown> = {};
        chain.eq = () => chain;
        chain.in = () => chain;
        chain.limit = async () => ({ data: [{ id: 'step-1' }], error: null });
        return { select: () => chain };
      }
      if (table === 'ai_tasks') return { select: () => tasksChain };
      if (table === 'studio_run_events') {
        // The drain checks for an Invicta submission marker before
        // resuming a run; the platform runs in these tests have none.
        const chain: Record<string, unknown> = {};
        chain.eq = () => chain;
        chain.limit = async () => ({ data: [], error: null });
        return { select: () => chain };
      }
      if (table === 'execution_controls') {
        // The drain reads the emergency-stop control before starting
        // new steps (Dec 29, 2026); no stop is engaged in these tests.
        return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as never;
}

const BOUND_TASK = {
  id: 'task-1', status: 'planning', attempts: 0, approval_status: 'not_required',
  tool_name: 'studio.engineering.execute', tool_input: { __studioBoundBeforeDispatch: true },
};
const ENGINEERING_TASK_DONE = {
  id: 'task-1', status: 'completed', attempts: 1, approval_status: 'not_required',
  tool_name: 'studio.engineering.execute', tool_input: { __studioBoundBeforeDispatch: true },
  // The completed PARIS repair receipt — the exact durable-evidence
  // shape the platform evaluator requires of studio.engineering.execute
  // (repairId + executed + a verified live release at an exact SHA),
  // carrying the changed files the live view renders.
  tool_output: {
    repairId: 'repair-1',
    status: 'completed',
    executed: true,
    changed_files: ['lib/invicta/live-feed.ts'],
    summary: 'Added the live feed endpoint.',
    observations: ['Inspected the jobs route before editing.'],
    release: {
      sha: '3b297b20db9e4ce24346126a397bbbaf67ff175e',
      verifiedLive: true,
      exactRuntimeSha: true,
      tests: 'passed',
      deployments: 'passed',
      runtimeVerifiedAt: '2026-12-24T22:05:00.000Z',
    },
  },
  result_json: { status: 'completed', executed: true },
  error_message: null,
};

describe('studio step drain — live ledger recording', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drainMocks.ensureRun.mockResolvedValue({
      id: 'run-1', ownerId: 'owner-1', tenantId: null,
      checkpointVersion: 7, contentVersion: null,
      stepIds: new Map([['s1', 'step-1']]),
    });
    drainMocks.startStep.mockResolvedValue('step-1');
    drainMocks.sync.mockResolvedValue(undefined);
    drainMocks.refresh.mockResolvedValue(undefined);
    drainMocks.appendEvent.mockResolvedValue(undefined);
    drainMocks.checkZoraSecret.mockResolvedValue(undefined);
    drainMocks.createAiTask.mockResolvedValue({ id: 'task-1' });
    drainMocks.runTaskExecution.mockResolvedValue(undefined);
    drainMocks.readCheckpoint.mockResolvedValue(liveSnapshot());
  });

  it('appends step.started on dispatch and step.completed with the work evidence on settle', async () => {
    const summary = await drainStudioSteps(drainFakeDb([BOUND_TASK, ENGINEERING_TASK_DONE]));
    expect(summary.outcomes).toEqual([{ runId: 'run-1', outcome: 'dispatched', stepId: 's1' }]);
    expect(drainMocks.appendEvent).toHaveBeenCalledWith(
      expect.anything(), 'run-1', 'step.started', 'Build the live feed started',
      { task_id: 'task-1', tool: 'studio.engineering.execute', step_name: 'Build the live feed' },
      'step-1',
    );
    expect(drainMocks.appendEvent).toHaveBeenCalledWith(
      expect.anything(), 'run-1', 'step.completed',
      expect.stringContaining('Added the live feed endpoint.'),
      expect.objectContaining({
        task_id: 'task-1',
        tool: 'studio.engineering.execute',
        evaluation: 'PASS',
        summary: 'Added the live feed endpoint.',
        files: [{ path: 'lib/invicta/live-feed.ts', content: null, contentTruncated: false }],
        observations: ['Inspected the jobs route before editing.'],
      }),
      'step-1', 'info',
    );
    expect(drainMocks.verify).toHaveBeenCalledOnce();
  });
});

// ─── Layer 3: the customer feed ────────────────────────────────────

import { getInvictaLiveFeed } from '@/lib/invicta/live-feed';

type Row = Record<string, any>;

class FeedQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private orderSpec: { column: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private single = false;

  constructor(
    private rows: Row[],
  ) {}

  select() { return this; }
  or(filter: string) {
    // The same-owner PARIS and other non-Invicta rows remain visible in the
    // fake database; simulate the exact PostgREST scope predicate.
    expect(filter).toBe('context->>invicta_execution_kind.in.(workspace_inspection,candidate_patch,browser_job,general_job,platform_job),context->invicta_waiting->>reason.eq.workspace_connection');
    this.filters.push((row) =>
      ['workspace_inspection','candidate_patch','browser_job','general_job','platform_job'].includes(row.context?.invicta_execution_kind) ||
      row.context?.invicta_waiting?.reason === 'workspace_connection');
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  gt(column: string, value: unknown) {
    this.filters.push((row) => row[column] > (value as never));
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderSpec = { column, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  async then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    let rows = this.rows.filter((row) => this.filters.every((pass) => pass(row)));
    if (this.orderSpec) {
      const { column, ascending } = this.orderSpec;
      rows = [...rows].sort((a, b) => {
        const av = a[column];
        const bv = b[column];
        const cmp = av < bv ? -1 : av > bv ? 1 : 0;
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
    const data = this.single ? (rows[0] ?? null) : rows;
    return Promise.resolve({ data, error: null }).then(onfulfilled, onrejected);
  }
}

function feedDb(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => new FeedQuery(tables[table] ?? []),
  } as never;
}

const RUN_ROW: Row = {
  id: 'run-1', user_id: 'customer-1', context: {invicta_execution_kind:'candidate_patch'}, goal: 'Download my supplier invoices',
  status: 'executing', preview_url: null, active_step_id: 'step-1',
  started_at: '2026-12-24T22:00:00.000Z', completed_at: null,
  created_at: '2026-12-24T22:00:00.000Z', updated_at: '2026-12-24T22:01:00.000Z',
};

const STEP_ROW: Row = {
  id: 'step-1', run_id: 'run-1', ordinal: 0, name: 'Run the browser task',
  specialist: 'PARIS', tool_name: null, status: 'running', required: true,
  output: {}, error: null, attempts: 1, max_attempts: 3,
  started_at: '2026-12-24T22:00:30.000Z', completed_at: null,
};

const EVENT_ROWS: Row[] = [
  { id: 11, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Browser task submitted for supplier.example.com', payload: { job_kind: 'browser' }, created_at: '2026-12-24T22:00:00.000Z' },
  { id: 12, run_id: 'run-1', step_id: 'step-1', event_type: 'step.started', level: 'info', message: 'Run the browser task started', payload: { task_id: 'btask-1' }, created_at: '2026-12-24T22:00:30.000Z' },
  { id: 13, run_id: 'run-1', step_id: 'step-1', event_type: 'step.completed', level: 'info', message: 'Run the browser task completed', payload: {}, created_at: '2026-12-24T22:02:00.000Z' },
];

const BROWSER_TASK_ROW: Row = {
  id: 'btask-1', studio_run_id: 'run-1', requested_by: 'customer-1',
  tool_name: 'browser.execute', status: 'running', error_message: null,
  result_json: {
    ok: true, status: 'running',
    steps: [{ turn: 1, actions: 1, summary: 'Opened the invoices page.', url: 'https://supplier.example.com/invoices', durationMs: 1500 }],
    history: [{ actions: [{ type: 'navigate' }], summary: 'Opened the invoices page.', url: 'https://supplier.example.com/invoices' }],
  },
  tool_output: null,
  created_at: '2026-12-24T22:00:30.000Z', updated_at: '2026-12-24T22:01:00.000Z',
};

function browserFeedTables(): Record<string, Row[]> {
  return {
    studio_runs: [RUN_ROW],
    studio_run_steps: [STEP_ROW],
    studio_run_events: EVENT_ROWS,
    studio_run_artifacts: [],
    ai_tasks: [BROWSER_TASK_ROW],
    ai_task_logs: [
      { task_id: 'btask-1', level: 'info', message: 'Browser workflow started through the canonical task runtime.', created_at: '2026-12-24T22:00:31.000Z' },
      { task_id: 'btask-1', level: 'info', message: 'Browser checkpoint 1 persisted (1 actions).', created_at: '2026-12-24T22:01:00.000Z' },
    ],
  };
}

describe('getInvictaLiveFeed', () => {
  it('does not expose same-owner internal PARIS steps or artifacts', async () => {
    const tables=browserFeedTables();
    tables.studio_runs=[{...RUN_ROW,context:{plan_id:'internal-paris'}}];
    expect(await getInvictaLiveFeed(feedDb(tables),'customer-1','run-1')).toBeNull();
  });

  it('composes the browser live feed for the run owner: steps, events, narration, logs', async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserFeedTables()), 'customer-1', 'run-1', 0);
    expect(feed?.kind).toBe('browser');
    expect(feed?.terminal).toBe(false);
    expect(feed?.cursor).toBe(13);
    expect(feed?.events.map((event) => event.id)).toEqual([11, 12, 13]);
    expect(feed?.steps).toHaveLength(1);
    expect(feed?.steps[0].status).toBe('running');
    expect(feed?.browser?.currentUrl).toBe('https://supplier.example.com/invoices');
    expect(feed?.browser?.turns[0].actions).toEqual([{ type: 'navigate', ref: null }]);
    expect(feed?.browserLogs).toHaveLength(2);
  });

  it('composes the feed for a general_job run (the general lane is customer-visible)', async () => {
    const tables = browserFeedTables();
    tables.studio_runs = [{ ...RUN_ROW, context: { invicta_execution_kind: 'general_job' } }];
    tables.studio_run_events = [
      { id: 31, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Studio job submitted from the Invicta app', payload: { job_kind: 'studio' }, created_at: '2026-12-24T22:00:00.000Z' },
      { id: 32, run_id: 'run-1', step_id: 'step-1', event_type: 'step.started', level: 'info', message: 'Write the files started', payload: {}, created_at: '2026-12-24T22:00:30.000Z' },
    ];
    tables.ai_tasks = [];
    const feed = await getInvictaLiveFeed(feedDb(tables), 'customer-1', 'run-1', 0);
    expect(feed).not.toBeNull();
    expect(feed?.kind).toBe('studio');
    expect(feed?.run.id).toBe('run-1');
    expect(feed?.events.map((event) => event.id)).toEqual([31, 32]);
    expect(feed?.steps).toHaveLength(1);
    expect(feed?.browser).toBeNull();
  });

  it('honors the event cursor: only newer ledger events come back', async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserFeedTables()), 'customer-1', 'run-1', 12);
    expect(feed?.events.map((event) => event.id)).toEqual([13]);
    expect(feed?.cursor).toBe(13);
    // Kind stays correct even though the submission event is behind the cursor.
    expect(feed?.kind).toBe('browser');
  });

  it("returns null for another customer's run (the route answers 404)", async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserFeedTables()), 'customer-2', 'run-1', 0);
    expect(feed).toBeNull();
  });

  it('reports the preview block from the lane ledger: platform planned is building', async () => {
    const tables = browserFeedTables();
    tables.studio_runs = [{ ...RUN_ROW, context: { invicta_execution_kind: 'platform_job' } }];
    tables.studio_run_events = [
      { id: 41, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Studio job submitted from the Invicta app', payload: { job_kind: 'studio' }, created_at: '2026-12-24T22:00:00.000Z' },
    ];
    tables.ai_tasks = [];
    tables.invicta_platform_jobs = [
      { run_id: 'run-1', owner_id: 'customer-1', state: 'planned', result: null, checkpoint: { files: [] } },
    ];
    const feed = await getInvictaLiveFeed(feedDb(tables), 'customer-1', 'run-1', 0);
    expect(feed?.preview).toEqual({ state: 'building', url: '/api/apps/invicta/jobs/run-1/preview' });
  });

  it('reports the preview block: platform staged is staged at the run preview_url', async () => {
    const tables = browserFeedTables();
    tables.studio_runs = [{
      ...RUN_ROW,
      context: { invicta_execution_kind: 'platform_job' },
      status: 'completed',
      preview_url: '/api/apps/invicta/jobs/run-1/preview',
      completed_at: '2026-12-24T22:05:00.000Z',
    }];
    tables.studio_run_events = [
      { id: 42, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Studio job submitted from the Invicta app', payload: { job_kind: 'studio' }, created_at: '2026-12-24T22:00:00.000Z' },
    ];
    tables.ai_tasks = [];
    tables.invicta_platform_jobs = [
      { run_id: 'run-1', owner_id: 'customer-1', state: 'staged', result: {}, checkpoint: null },
    ];
    const feed = await getInvictaLiveFeed(feedDb(tables), 'customer-1', 'run-1', 0);
    expect(feed?.preview).toEqual({ state: 'staged', url: '/api/apps/invicta/jobs/run-1/preview' });
  });

  it('reports the preview block: general planned is building; a non-page run is none', async () => {
    const tables = browserFeedTables();
    tables.studio_runs = [{ ...RUN_ROW, context: { invicta_execution_kind: 'general_job' } }];
    tables.studio_run_events = [
      { id: 43, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Studio job submitted from the Invicta app', payload: { job_kind: 'studio' }, created_at: '2026-12-24T22:00:00.000Z' },
    ];
    tables.ai_tasks = [];
    tables.invicta_general_jobs = [
      { run_id: 'run-1', owner_id: 'customer-1', state: 'planned', result: null, scope: { repo: 'customer/site' } },
    ];
    const feed = await getInvictaLiveFeed(feedDb(tables), 'customer-1', 'run-1', 0);
    expect(feed?.preview).toEqual({ state: 'building', url: '/api/apps/invicta/jobs/run-1/preview' });

    const browserFeed = await getInvictaLiveFeed(feedDb(browserFeedTables()), 'customer-1', 'run-1', 0);
    expect(browserFeed?.preview).toEqual({ state: 'none', url: null });
  });

  it('attaches shaped work evidence to settled studio steps', async () => {
    const tables = browserFeedTables();
    tables.studio_runs = [{ ...RUN_ROW, status: 'completed', completed_at: '2026-12-24T22:05:00.000Z' }];
    tables.studio_run_events = [
      { id: 21, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Studio job submitted from the Invicta app', payload: { job_kind: 'studio' }, created_at: '2026-12-24T22:00:00.000Z' },
    ];
    tables.studio_run_steps = [{
      ...STEP_ROW,
      status: 'verified',
      completed_at: '2026-12-24T22:04:00.000Z',
      output: {
        task_id: 'task-1', tool: 'studio.engineering.execute',
        result: { changed_files: ['lib/invicta/live-feed.ts'], summary: 'Added the live feed endpoint.' },
        evaluation: { status: 'PASS', reasons: [] },
      },
    }];
    tables.ai_tasks = [];
    const feed = await getInvictaLiveFeed(feedDb(tables), 'customer-1', 'run-1', 0);
    expect(feed?.kind).toBe('studio');
    expect(feed?.terminal).toBe(true);
    expect(feed?.browser).toBeNull();
    expect(feed?.steps[0].work.files).toEqual([
      { path: 'lib/invicta/live-feed.ts', content: null, contentTruncated: false },
    ]);
    expect(feed?.steps[0].work.evaluationStatus).toBe('PASS');
  });
});

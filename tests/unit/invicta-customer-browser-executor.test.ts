// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  executeCustomerBrowserJob,
  type BrowserJob,
  type BrowserJobDeps,
  type BrowserTaskRecord,
} from '@/lib/invicta/customer-browser-executor';
import type { BrowserTurn } from '@/lib/devstudio/browser-planner';

/**
 * Customer browser lane executor proofs (Dec 26, 2026): the worker
 * drives the platform's browser machinery (owner-scoped session,
 * canonical planner turns, bound browser.execute task checkpoints) —
 * with every dependency faked at the lane's own boundaries. What is
 * pinned here: a job completes only from the bound task's own
 * terminal record; a pass that exhausts its budget checkpoints
 * 'continuing' and settles nothing; resume rebinds a fresh session to
 * the same task and continues from its checkpoint; a live task owned
 * by another driver is never settled or interfered with; and the
 * named stops (authentication, interaction, step budget) end the job
 * with their exact INVICTA_BROWSER_* reasons.
 */

const uid = (n: number) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const OWNER = uid(1);
const RUN = uid(2);
const RECEIPT = uid(3);
const TASK = uid(4);

const SNAPSHOT = {
  title: 'Supplier portal', url: 'https://supplier.example/invoices',
  visibleText: 'Invoices', headings: [{ level: 1, text: 'Invoices' }],
  controls: [{ ref: 'c1', role: 'link', name: 'Download' }],
};

function makeJob(extra: Partial<BrowserJob> = {}): BrowserJob {
  return {
    runId: RUN, ownerId: OWNER,
    scope: { user_id: OWNER, workspace_id: null },
    goal: 'Open the supplier invoices page and report the newest invoice total.',
    modelId: 'elevate', intensity: 'standard',
    creditReceiptId: RECEIPT, creditCost: 5, state: 'reserved',
    executionId: null, sessionId: null, taskId: null, result: null,
    tier: 'browse', vaultItemId: null,
    ...extra,
  };
}

function fixture(options: {
  job?: Partial<BrowserJob>;
  plannerTurns?: Array<BrowserTurn | Error>;
  configured?: boolean;
  identityOwner?: string | null;
  snapshotError?: string;
  startTask?: Partial<BrowserTaskRecord> | null;
} = {}) {
  const job = makeJob(options.job);
  const state = {
    job: structuredClone(job) as BrowserJob & { bound?: boolean },
    task: null as BrowserTaskRecord | null,
    calls: [] as string[],
    progress: [] as unknown[],
    completed: null as unknown,
    sessionSeq: 0,
  };
  if (options.startTask !== undefined && options.startTask !== null) {
    state.task = {
      id: TASK, status: 'queued', approval_status: 'not_required',
      tool_input: { task: job.goal, sessionId: 'sess-old' },
      result_json: null, tool_output: null, error_message: null,
      started_at: null, attempts: 0, updated_at: new Date(0).toISOString(),
      ...options.startTask,
    };
    state.job.taskId = TASK;
  }
  const turns = [...(options.plannerTurns ?? [])];
  let clock = 1_000_000;
  const deps: BrowserJobDeps = {
    store: {
      async load() { return structuredClone(state.job); },
      async verifyCredit() { return true; },
      async beginExecution(j) {
        if (state.job.state !== 'reserved') return null;
        state.job.state = 'executing'; state.job.executionId = 'exec-1';
        state.calls.push('begin');
        return 'exec-1';
      },
      async bindSession(j, sessionId, taskId) {
        state.job.sessionId = sessionId; state.job.taskId = taskId; state.job.bound = true;
        state.calls.push('bind');
        return true;
      },
      async recordProgress(j, progress) { state.progress.push(structuredClone(progress)); return true; },
      async recordCompleted(j, result) {
        state.job.state = 'completed'; state.completed = structuredClone(result);
        state.calls.push('complete');
        return true;
      },
      async refund() { return false; },
      async fail() { return true; },
    },
    runtime: {
      configured: () => options.configured !== false,
      async createSession() {
        state.sessionSeq += 1;
        state.calls.push('session');
        return { id: 'sess-' + state.sessionSeq, token: 'token-' + state.sessionSeq };
      },
      async identity() { return { ownerId: options.identityOwner === undefined ? OWNER : options.identityOwner }; },
      async snapshot() {
        if (options.snapshotError) {
          return { ok: false, status: 409, body: { ...SNAPSHOT, error: options.snapshotError } };
        }
        return { ok: true, status: 200, body: structuredClone(SNAPSHOT) };
      },
      async actions() { return { ok: true, status: 200, body: { url: SNAPSHOT.url, durationMs: 42 } }; },
    },
    planner: async () => {
      const next = turns.shift();
      if (!next) throw new Error('planner script exhausted');
      if (next instanceof Error) throw next;
      return next;
    },
    tasks: {
      async create(input) {
        state.calls.push('task-create');
        state.task = {
          id: TASK, status: 'queued', approval_status: 'not_required',
          tool_input: { task: input.command, sessionId: input.sessionId },
          result_json: null, tool_output: null, error_message: null,
          started_at: null, attempts: 0, updated_at: new Date(clock).toISOString(),
        };
        return { id: TASK };
      },
      async load() { return state.task ? structuredClone(state.task) : null; },
      async rebindSession(taskId, _ownerId, sessionId) {
        state.calls.push('rebind');
        if (state.task) state.task.tool_input = { ...state.task.tool_input, sessionId };
      },
      async update(taskId, _ownerId, updates) {
        if (!state.task) return;
        Object.assign(state.task, structuredClone(updates));
        state.task.updated_at = new Date(clock).toISOString();
      },
      async appendLog() { /* narration sink */ },
    },
    frames: { enable: () => undefined, sync: async () => undefined },
    tenantId: async () => null,
    now: () => clock,
  };
  return { deps, state, advance: (ms: number) => { clock += ms; } };
}

const actTurn: BrowserTurn = {
  status: 'act', actions: [{ type: 'click_ref', ref: 'c1' }],
  summary: 'Opened the newest invoice.', provider: 'elevate', model: 'elevate-admin-runtime',
  usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
};
const completeTurn: BrowserTurn = {
  status: 'complete', actions: [],
  summary: 'The newest invoice total is $120.00.', provider: 'elevate', model: 'elevate-admin-runtime',
  usage: { promptTokens: 8, completionTokens: 4, totalTokens: 12 },
};

describe('customer browser executor', () => {
  it('runs a job to a verified completion read back from the bound task record', async () => {
    const { deps, state } = fixture({ plannerTurns: [actTurn, completeTurn] });
    const outcome = await executeCustomerBrowserJob(deps, RUN, OWNER);
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') throw new Error('unreachable');
    expect(outcome.result).toMatchObject({
      runId: RUN, taskId: TASK, status: 'browser_completed', creditsRefunded: false,
      output: 'The newest invoice total is $120.00.', steps: 1, totalTokens: 27,
      provider: 'elevate', model: 'elevate-admin-runtime', finalUrl: SNAPSHOT.url,
    });
    expect(state.calls).toEqual(['begin', 'session', 'task-create', 'bind', 'complete']);
    expect(state.progress).toHaveLength(1);
    expect(state.task?.status).toBe('completed');
    expect(state.task?.result_json).toMatchObject({ ok: true, output: 'The newest invoice total is $120.00.' });
  });

  it('refuses to begin when the browser runtime is not configured — pre-execution, nothing bound', async () => {
    const { deps, state } = fixture({ configured: false });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_RUNTIME_UNAVAILABLE');
    expect(state.calls).toEqual([]);
  });

  it('fails with the authentication reason when the planner blocks on sign-in', async () => {
    const blocked: BrowserTurn = {
      status: 'blocked', actions: [], summary: 'A sign-in form is shown.',
      reason: 'The page requires the user to sign in with a password.',
      provider: 'elevate', model: 'elevate-admin-runtime',
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
    };
    const { deps, state } = fixture({ plannerTurns: [blocked] });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_AUTHENTICATION_REQUIRED');
    expect(state.task?.status).toBe('failed');
    expect(state.task?.error_message).toBe('INVICTA_BROWSER_AUTHENTICATION_REQUIRED');
    expect(state.completed).toBeNull();
  });

  it('fails with the authentication reason when the snapshot demands authentication', async () => {
    const { deps } = fixture({ snapshotError: 'authentication_required' });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_AUTHENTICATION_REQUIRED');
  });

  it('fails with the interaction reason when the page demands human verification', async () => {
    const { deps } = fixture({ snapshotError: 'human_verification_required' });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_INTERACTION_REQUIRED');
  });

  it('fails on a session owned by someone else and never binds it', async () => {
    const { deps, state } = fixture({ identityOwner: uid(9) });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_SESSION_OWNER_MISMATCH');
    expect(state.calls).not.toContain('bind');
  });

  it('checkpoints continuing when the pass budget ends, and settles nothing', async () => {
    const { deps, state, advance } = fixture({ plannerTurns: [actTurn, actTurn, actTurn] });
    // Each planner call is followed by a budget check; jump the clock
    // past the pass budget after the first turn by advancing inside a
    // wrapped planner.
    const basePlanner = deps.planner;
    let calls = 0;
    deps.planner = async (input) => {
      const turn = await basePlanner(input);
      calls += 1;
      if (calls === 1) advance(60_000);
      return turn;
    };
    const outcome = await executeCustomerBrowserJob(deps, RUN, OWNER);
    expect(outcome).toEqual({ status: 'continuing', steps: 1 });
    expect(state.job.state).toBe('executing');
    expect(state.completed).toBeNull();
    expect(state.task?.status).toBe('queued');
    expect(state.task?.result_json).toMatchObject({ status: 'continuing' });
  });

  it('resumes from the task checkpoint with a fresh rebound session and completes', async () => {
    const priorSteps = [{
      turn: 1, actions: 1, summary: 'Opened the invoices page.', url: SNAPSHOT.url,
      provider: 'elevate', model: 'elevate-admin-runtime', totalTokens: 15,
    }];
    const { deps, state } = fixture({
      job: { state: 'executing', executionId: 'exec-1', sessionId: 'sess-old', taskId: TASK },
      startTask: {
        status: 'queued',
        result_json: {
          ok: true, status: 'continuing', steps: priorSteps,
          history: [{ actions: [{ type: 'click_ref', ref: 'c1' }], summary: 'Opened the invoices page.', url: SNAPSHOT.url }],
          usage: { totalTokens: 15 },
        },
      },
      plannerTurns: [completeTurn],
    });
    const outcome = await executeCustomerBrowserJob(deps, RUN, OWNER);
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') throw new Error('unreachable');
    expect(outcome.result.steps).toBe(1); // the prior action step is counted from the record
    expect(outcome.result.totalTokens).toBe(27);
    expect(state.calls).toContain('rebind');
    expect(state.calls).not.toContain('task-create');
    expect(state.task?.tool_input?.sessionId).toBe('sess-1');
  });

  it('never interferes with a task another driver is actively running', async () => {
    const { deps, state } = fixture({
      job: { state: 'executing', executionId: 'exec-1', sessionId: 'sess-old', taskId: TASK },
      startTask: { status: 'running', updated_at: new Date(1_000_000).toISOString() },
    });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_EXECUTION_ACTIVE');
    expect(state.calls).toEqual([]); // no session created, nothing settled
  });

  it('fails with the step-budget reason when the checkpoint already holds the cap', async () => {
    const fullSteps = Array.from({ length: 100 }, (_, i) => ({
      turn: i + 1, actions: 1, summary: 'Step ' + (i + 1), url: SNAPSHOT.url,
      provider: 'elevate', model: 'elevate-admin-runtime', totalTokens: 1,
    }));
    const { deps } = fixture({
      job: { state: 'executing', executionId: 'exec-1', sessionId: 'sess-old', taskId: TASK },
      startTask: {
        status: 'queued',
        result_json: { ok: true, status: 'continuing', steps: fullSteps, history: [], usage: { totalTokens: 100 } },
      },
      plannerTurns: [completeTurn],
    });
    await expect(executeCustomerBrowserJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_BROWSER_STEP_BUDGET_EXHAUSTED');
  });

  it('reconciles a completed task whose settle was lost, without re-running', async () => {
    const { deps, state } = fixture({
      job: { state: 'executing', executionId: 'exec-1', sessionId: 'sess-old', taskId: TASK },
      startTask: {
        status: 'completed',
        result_json: {
          ok: true, output: 'The newest invoice total is $120.00.',
          steps: [{ turn: 1, actions: 1, summary: 'Opened it.', url: SNAPSHOT.url, provider: 'elevate', model: 'elevate-admin-runtime' }],
          history: [], provider: 'elevate', model: 'elevate-admin-runtime', usage: { totalTokens: 15 },
        },
      },
    });
    const outcome = await executeCustomerBrowserJob(deps, RUN, OWNER);
    expect(outcome.status).toBe('completed');
    expect(state.calls).toEqual(['complete']); // no session, no planner, no new task
  });
});

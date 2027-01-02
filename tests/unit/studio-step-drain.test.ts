import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Studio step drain proofs (Dec 23, 2026): the background driver for
 * studio_run_steps. Before it existed, the only step executor was the
 * /plan route's in-request loop, so any plan whose request ended
 * mid-loop stranded its remaining steps at 'pending' forever. These
 * tests pin the drain's contract at its boundaries (checkpoint
 * machinery, bound-task creation, secrets): a checkpointed run's next
 * step is dispatched and settled from its task's true state; a
 * checkpoint-less run is left for the disposition sweep; and a ZORA
 * step is gated on a live read of ZORA_VERIFICATION_SECRET through
 * getSecret — the read result is recorded on the run, and a missing
 * secret leaves the step pending with the alarm raised.
 */

const mocks = vi.hoisted(() => ({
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
  runInspection: vi.fn(),
  runGeneral: vi.fn(),
  runBrowser: vi.fn(),
}));

vi.mock('@/lib/secrets', () => ({ getSecret: mocks.getSecret }));
vi.mock('@/lib/ai/zora-alarm', () => ({ checkZoraSecret: mocks.checkZoraSecret }));
vi.mock('@/lib/devstudio/os/task-runner', () => ({
  createAiTask: mocks.createAiTask,
  runTaskExecution: mocks.runTaskExecution,
}));
vi.mock('@/lib/ai/tools/registry', () => ({
  getAITool: () => ({ classification: 'read', idempotent: true }),
}));
vi.mock('@/lib/ai/paris-identity', () => ({
  parisCapabilityRole: (value?: string | null) => {
    const upper = String(value ?? '').toUpperCase();
    return ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'].includes(upper) ? upper : undefined;
  },
}));
vi.mock('@/lib/devstudio/studio-run', () => ({
  ensureCanonicalStudioRun: mocks.ensureRun,
  startCanonicalStudioStep: mocks.startStep,
  syncCanonicalStudioRunCheckpoint: mocks.sync,
  readOwnedStudioCheckpoint: mocks.readCheckpoint,
  refreshCanonicalStudioTaskCheckpoint: mocks.refresh,
  verifyCanonicalStudioStep: mocks.verify,
  failCanonicalStudioStep: mocks.fail,
  appendStudioRunEvent: mocks.appendEvent,
}));
vi.mock('@/lib/invicta/workspace-inspection-worker', () => ({
  runInvictaWorkspaceInspection: mocks.runInspection,
}));
vi.mock('@/lib/invicta/customer-general-store', () => ({
  runCustomerGeneralJob: mocks.runGeneral,
}));
vi.mock('@/lib/invicta/customer-browser-store', () => ({
  runCustomerBrowserJob: mocks.runBrowser,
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
        : canonical.state === 'running' || canonical.state === 'verifying' ? 'running'
        : canonical.state;
    }
  },
}));

import { drainStudioSteps } from '@/lib/devstudio/studio-step-drain';

const PLAN = {
  id: 'plan-1',
  goal: 'Audit the platform',
  status: 'pending',
  created_at: '2026-12-20T00:00:00.000Z',
  steps: [
    { id: 's1', order: 1, title: 'Run system audit', command: 'Run full system audit', runner: 'ZORA', status: 'pending' },
    { id: 's2', order: 2, title: 'Get platform state', command: 'Get live platform state', runner: 'ROUTER', status: 'pending', depends_on: ['s1'] },
  ],
};

function snapshotWith(stepStates: Array<{ state: string; task_id?: string | null }>) {
  return {
    content: JSON.stringify(structuredClone(PLAN)),
    content_revision: 3,
    run_id: 'run-1',
    graph_revision: 7,
    run_state: 'planning',
    steps: PLAN.steps.map((step, index) => ({
      id: `step-${index + 1}`,
      plan_step_id: step.id,
      state: stepStates[index]?.state ?? 'pending',
      dispatch_state: null,
      task_id: stepStates[index]?.task_id ?? null,
      task: null,
    })),
  };
}

const PLATFORM_RUN = {
  id: 'run-1', user_id: 'owner-1', organization_id: null,
  conversation_id: null, context: { plan_id: 'plan-1' },
  created_at: '2026-12-20T00:00:00.000Z', lane: 1,
};

function fakeDb(
  taskSequence: Array<Record<string, unknown> | null>,
  runs: Array<Record<string, unknown>> = [PLATFORM_RUN],
) {
  const queue = [...taskSequence];
  const tasksChain: Record<string, unknown> = {};
  tasksChain.eq = () => tasksChain;
  tasksChain.maybeSingle = async () => ({ data: queue.shift() ?? null, error: null });
  return {
    // Drain selection is one SQL contract (select_studio_drain_runs_v1,
    // migration 20261225230000): the same definition the admit/claim
    // RPCs write and read. The fake serves the caller's runs through
    // that RPC only — a return to PostgREST table selection in the
    // drain fails these tests loudly instead of silently selecting
    // nothing in production, as the jsonb-expression filters did on
    // Dec 25, 2026.
    rpc: async (fn: string, _args: Record<string, unknown>) => {
      if (fn === 'select_studio_drain_runs_v1') return { data: runs, error: null };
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

const PROOF_TASK = {
  id: 'task-1', status: 'planning', attempts: 0, approval_status: 'not_required',
  tool_name: 'system.health', tool_input: { __studioBoundBeforeDispatch: true },
};
const COMPLETED_TASK = {
  id: 'task-1', status: 'completed', attempts: 1, approval_status: 'not_required',
  tool_name: 'system.health', tool_input: { __studioBoundBeforeDispatch: true },
  tool_output: { services: { database: { status: 'ok' }, api: { status: 'ok' } } },
  result_json: { status: 'completed', executed: true }, error_message: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureRun.mockResolvedValue({
    id: 'run-1', ownerId: 'owner-1', tenantId: null,
    checkpointVersion: 7, contentVersion: null,
    stepIds: new Map([['s1', 'step-1'], ['s2', 'step-2']]),
  });
  mocks.startStep.mockResolvedValue('step-1');
  mocks.sync.mockResolvedValue(undefined);
  mocks.refresh.mockResolvedValue(undefined);
  mocks.appendEvent.mockResolvedValue(undefined);
  mocks.checkZoraSecret.mockResolvedValue(undefined);
  mocks.createAiTask.mockResolvedValue({ id: 'task-1' });
  mocks.runTaskExecution.mockResolvedValue(undefined);
});

describe('studio step drain', () => {
  it('leaves a checkpoint-less run to the disposition sweep and dispatches nothing', async () => {
    mocks.readCheckpoint.mockResolvedValue(null);
    const summary = await drainStudioSteps(fakeDb([]));
    expect(summary.outcomes).toEqual([{ runId: 'run-1', outcome: 'no_checkpoint' }]);
    expect(mocks.createAiTask).not.toHaveBeenCalled();
  });

  it('gates a ZORA step on the secret read: missing secret leaves it pending, records the proof, raises the alarm', async () => {
    mocks.readCheckpoint.mockResolvedValue(snapshotWith([{ state: 'pending' }, { state: 'pending' }]));
    mocks.getSecret.mockResolvedValue(undefined);
    const summary = await drainStudioSteps(fakeDb([]));
    expect(summary.outcomes).toEqual([{ runId: 'run-1', outcome: 'zora_secret_missing', stepId: 's1' }]);
    expect(mocks.appendEvent).toHaveBeenCalledWith(
      expect.anything(), 'run-1', 'zora.secret_read_path', expect.any(String),
      { readable: false, step_id: 'step-1' }, 'step-1', 'warning',
    );
    expect(mocks.checkZoraSecret).toHaveBeenCalledOnce();
    expect(mocks.createAiTask).not.toHaveBeenCalled();
  });

  it('dispatches a ZORA step when the secret reads, executes its bound task, and verifies the step from the task state', async () => {
    mocks.readCheckpoint.mockResolvedValue(snapshotWith([{ state: 'pending' }, { state: 'pending' }]));
    mocks.getSecret.mockResolvedValue('test-secret-value');
    const summary = await drainStudioSteps(fakeDb([PROOF_TASK, COMPLETED_TASK]));
    expect(summary.outcomes).toEqual([{ runId: 'run-1', outcome: 'dispatched', stepId: 's1' }]);
    expect(mocks.appendEvent).toHaveBeenCalledWith(
      expect.anything(), 'run-1', 'zora.secret_read_path', expect.any(String),
      { readable: true, step_id: 'step-1' }, 'step-1', 'info',
    );
    expect(mocks.createAiTask).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        agentSlug: 'zora',
        studioRunId: 'run-1',
        studioRunStepId: 'step-1',
        traceId: 'plan-1:s1',
        requestedBy: 'owner-1',
      }),
      expect.anything(),
    );
    expect(mocks.runTaskExecution).toHaveBeenCalledOnce();
    expect(mocks.verify).toHaveBeenCalledOnce();
    expect(mocks.fail).not.toHaveBeenCalled();
  });

  it('routes an admitted Invicta workspace inspection to the inspection worker', async () => {
    mocks.runInspection.mockResolvedValue({ runId: 'run-insp', outcome: 'observed' });
    const inspectionRun = {
      id: 'run-insp', user_id: 'owner-1', organization_id: null,
      conversation_id: null,
      context: { plan_id: 'invicta-inspect:p1', invicta_execution_kind: 'workspace_inspection' },
      created_at: '2026-12-25T22:43:03.000Z', lane: 0,
    };
    const summary = await drainStudioSteps(fakeDb([], [inspectionRun]));
    expect(mocks.runInspection).toHaveBeenCalledWith(expect.anything(), 'run-insp');
    expect(summary.outcomes).toEqual([{ runId: 'run-insp', outcome: 'observed' }]);
    expect(mocks.createAiTask).not.toHaveBeenCalled();
  });

  it('routes an admitted Invicta general job to the general worker and selects the general_job kind', async () => {
    mocks.runGeneral.mockResolvedValue({ runId: 'run-gen', status: 'general_staged' });
    const generalRun = {
      id: 'run-gen', user_id: 'owner-1', organization_id: null,
      conversation_id: null,
      context: { plan_id: 'invicta-general:p1', invicta_execution_kind: 'general_job' },
      created_at: '2026-12-26T15:00:00.000Z', lane: 0,
    };
    let capturedKinds: unknown = null;
    const db = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'select_studio_drain_runs_v1') {
          capturedKinds = args.p_kinds;
          return { data: [generalRun], error: null };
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
        if (table === 'execution_controls') {
          return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as never;
    const summary = await drainStudioSteps(db);
    expect(mocks.runGeneral).toHaveBeenCalledWith(expect.anything(), 'run-gen', 'owner-1');
    expect(summary.outcomes).toEqual([{ runId: 'run-gen', outcome: 'observed' }]);
    expect(mocks.createAiTask).not.toHaveBeenCalled();
    expect(capturedKinds).toContain('general_job');
    expect(capturedKinds).toContain('workspace_inspection');
  });

  it('routes an admitted Invicta browser job to the browser worker and selects the browser_job kind', async () => {
    mocks.runBrowser.mockResolvedValue({ status: 'continuing', steps: 3 });
    const browserRun = {
      id: 'run-browser', user_id: 'owner-1', organization_id: null,
      conversation_id: null,
      context: { plan_id: 'invicta-browser:p1', invicta_execution_kind: 'browser_job' },
      created_at: '2026-12-26T16:00:00.000Z', lane: 0,
    };
    let capturedKinds: unknown = null;
    const db = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'select_studio_drain_runs_v1') {
          capturedKinds = args.p_kinds;
          return { data: [browserRun], error: null };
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
        if (table === 'execution_controls') {
          return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as never;
    const summary = await drainStudioSteps(db);
    expect(mocks.runBrowser).toHaveBeenCalledWith(expect.anything(), 'run-browser', 'owner-1');
    expect(summary.outcomes).toEqual([{ runId: 'run-browser', outcome: 'observed' }]);
    expect(mocks.createAiTask).not.toHaveBeenCalled();
    expect(capturedKinds).toContain('browser_job');
  });

  it('settles an already-dispatched step from its task without creating a second task', async () => {
    mocks.readCheckpoint.mockResolvedValue(snapshotWith([
      { state: 'running', task_id: 'task-1' }, { state: 'pending' },
    ]));
    const summary = await drainStudioSteps(fakeDb([COMPLETED_TASK]));
    expect(summary.outcomes).toEqual([{ runId: 'run-1', outcome: 'observed', stepId: 's1' }]);
    expect(mocks.createAiTask).not.toHaveBeenCalled();
    expect(mocks.verify).toHaveBeenCalledOnce();
  });
});

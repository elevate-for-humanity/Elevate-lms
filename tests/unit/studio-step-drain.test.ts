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

function fakeDb(taskSequence: Array<Record<string, unknown> | null>) {
  const queue = [...taskSequence];
  const tasksChain: Record<string, unknown> = {};
  tasksChain.eq = () => tasksChain;
  tasksChain.maybeSingle = async () => ({ data: queue.shift() ?? null, error: null });
  return {
    from: (table: string) => {
      if (table === 'studio_runs') {
        const chain: Record<string, unknown> = {};
        chain.in = () => chain;
        chain.not = () => chain;
        chain.order = () => chain;
        chain.limit = async () => ({
          data: [{
            id: 'run-1', user_id: 'owner-1', organization_id: null,
            conversation_id: null, context: { plan_id: 'plan-1' },
            created_at: '2026-12-20T00:00:00.000Z',
          }],
          error: null,
        });
        return { select: () => chain };
      }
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

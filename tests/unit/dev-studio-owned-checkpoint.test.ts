import { describe, expect, it } from 'vitest';
import type { Plan } from '@/lib/platform/planner';
import {
  parseOwnedCheckpointSnapshot, restoreCheckpointGraph, checkpointRevisionForTask, type OwnedCheckpointSnapshot,
} from '@/lib/devstudio/studio-checkpoint-snapshot';

const saved = (): Plan => ({
  id: 'plan', goal: 'Read the owned synthetic fixture', status: 'running', created_at: '2026-12-04T12:00:00Z',
  steps: [
    { id: 'step-1', order: 1, title: 'Read fixture', command: 'Inspect synthetic fixture', status: 'running', task_id: 'task-1', output: 'stale output' },
    { id: 'step-2', order: 2, title: 'Check fixture', command: 'Check synthetic fixture', status: 'pending' },
  ],
});
const graph = { id: 'run', stepIds: new Map([['step-1', 'canonical-1'], ['step-2', 'canonical-2']]), contentVersion: 4 };
const receipt = { id: 'task-1', status: 'completed', attempts: 2, execution_token: 'token-2', updated_at: '2026-12-04T13:00:00.001Z' };
const snapshot = (): OwnedCheckpointSnapshot => ({
  content: JSON.stringify(saved()), content_revision: 4, graph_revision: 6, run_id: 'run', run_state: 'executing',
  steps: [
    { id: 'canonical-1', plan_step_id: 'step-1', state: 'verifying', task_id: 'task-1', dispatch_state: 'ready', task: receipt },
    { id: 'canonical-2', plan_step_id: 'step-2', state: 'pending', task_id: null, dispatch_state: null, task: null },
  ],
});
const read = (data = snapshot()) => parseOwnedCheckpointSnapshot(data)!;

describe('owned checkpoint recovery', () => {
  it('reattaches the exact original task after a bind crash', () => {
    const plan = saved();
    plan.steps[0].task_id = undefined;
    plan.steps[0].status = 'pending';
    restoreCheckpointGraph(plan, graph, read());
    expect(plan.steps[0]).toMatchObject({ task_id: 'task-1', status: 'running' });
    expect(plan.steps[0].output).toBeUndefined();
  });

  it('recovers an unbound reservation only if the graph proves it', () => {
    const plan = saved();
    plan.steps[0].task_id = undefined;
    const s = snapshot();
    s.steps[0] = { ...s.steps[0], state: 'running', task_id: null, dispatch_state: 'reserved', task: null };
    restoreCheckpointGraph(plan, graph, read(s));
    expect(plan.steps[0].task_id).toBeUndefined();
    expect(plan.steps[0].status).toBe('running');
    expect(() => restoreCheckpointGraph(plan, graph, read({
      ...s, steps: [{ ...s.steps[0], dispatch_state: null }, s.steps[1]],
    }))).toThrow('STUDIO_CHECKPOINT_STALE');
  });

  it('refuses duplicate graph rows, a foreign run and an unattested original task', () => {
    const s = snapshot();
    expect(() => read({ ...s, steps: [s.steps[0], s.steps[0]] })).toThrow('STUDIO_CHECKPOINT_SNAPSHOT_INVALID');
    expect(() => restoreCheckpointGraph(saved(), graph, read({ ...s, run_id: 'other-run' }))).toThrow('STUDIO_CHECKPOINT_STALE');
    expect(() => read({ ...s, steps: [{ ...s.steps[0], task: null }, s.steps[1]] })).toThrow('STUDIO_CHECKPOINT_SNAPSHOT_INVALID');
  });

  it('allows a worker graph advance only for the exact current task receipt', () => {
    const plan = saved();
    expect(checkpointRevisionForTask(plan, graph, read(), plan.steps[0], receipt)).toBe(6);
    expect(() => checkpointRevisionForTask(plan, graph, read(), plan.steps[0], {
      ...receipt, attempts: 1, execution_token: 'stopped-worker',
    })).toThrow('STUDIO_CHECKPOINT_STALE');
    expect(() => checkpointRevisionForTask(plan, graph, read({ ...snapshot(), content_revision: 5 }), plan.steps[0], receipt))
      .toThrow('STUDIO_CHECKPOINT_STALE');
  });

  it('rejects an unrelated step changing across readback instead of attaching a fresh version', () => {
    const s = snapshot(), plan = saved();
    expect(() => checkpointRevisionForTask(plan, graph, read({
      ...s, steps: [s.steps[0], { ...s.steps[1], state: 'running', dispatch_state: 'reserved' }],
    }), plan.steps[0], receipt)).toThrow('STUDIO_CHECKPOINT_STALE');
  });

  it('does not invent a content revision for an older stored plan', () => {
    const s = { ...snapshot(), content: null, content_revision: null };
    const raw = parseOwnedCheckpointSnapshot(s);
    expect(raw?.content).toBeNull();
    expect(raw?.content_revision).toBeNull();
    expect(raw?.graph_revision).toBe(6);
    expect(parseOwnedCheckpointSnapshot(null)).toBeNull();
  });
});

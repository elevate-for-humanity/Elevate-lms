import type { Plan, PlanStep } from '@/lib/platform/planner';

export type TaskRevision = {
  id: string; status: string; attempts: number | null; execution_token: string | null; updated_at: string;
};
type CheckpointStep = {
  id: string; plan_step_id: string; state: string;
  dispatch_state: string | null; task_id: string | null; task: TaskRevision | null;
};
export type OwnedCheckpointSnapshot = {
  content: string | null; content_revision: number | null;
  run_id: string | null; graph_revision: number | null; run_state: string | null;
  steps: CheckpointStep[];
};
type KnownGraph = { id: string; stepIds: ReadonlyMap<string, string>; contentVersion: number | null };
const graphStates = new Set(['pending', 'ready', 'running', 'verifying', 'blocked', 'verified', 'failed', 'skipped']);
const object = (x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x));
const nullableString = (x: unknown): boolean => x === null || (typeof x === 'string' && x.length > 0);
const safeRevision = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

function isTaskRevision(x: unknown): x is TaskRevision {
  return object(x) && typeof x.id === 'string' && Boolean(x.id) && typeof x.status === 'string' &&
    (x.attempts === null || safeRevision(x.attempts)) && nullableString(x.execution_token) &&
    typeof x.updated_at === 'string' && Number.isFinite(Date.parse(x.updated_at));
}

export function parseOwnedCheckpointSnapshot(value: unknown): OwnedCheckpointSnapshot | null {
  if (value === null) return null;
  if (!object(value) || !(value.content === null || typeof value.content === 'string') ||
      !(value.content_revision === null || safeRevision(value.content_revision)) ||
      !nullableString(value.run_id) || !(value.graph_revision === null || safeRevision(value.graph_revision)) ||
      !nullableString(value.run_state) || !Array.isArray(value.steps) || value.steps.length > 250 ||
      ((value.run_id === null) !== (value.graph_revision === null)) ||
      ((value.run_id === null) !== (value.run_state === null)) ||
      (value.run_id === null && value.steps.length !== 0) ||
      (value.content_revision !== null &&
        (value.graph_revision === null || Number(value.content_revision) > Number(value.graph_revision)))) {
    throw new Error('STUDIO_CHECKPOINT_SNAPSHOT_INVALID');
  }
  const ids = new Set<string>(), keys = new Set<string>();
  for (const step of value.steps) {
    if (!object(step) || typeof step.id !== 'string' || !step.id ||
        typeof step.plan_step_id !== 'string' || !step.plan_step_id ||
        typeof step.state !== 'string' || !graphStates.has(step.state) ||
        ids.has(step.id) || keys.has(step.plan_step_id) ||
        !nullableString(step.task_id) || !nullableString(step.dispatch_state) ||
        (step.task_id === null ? step.task !== null : !isTaskRevision(step.task) || step.task.id !== step.task_id)) {
      throw new Error('STUDIO_CHECKPOINT_SNAPSHOT_INVALID');
    }
    ids.add(step.id);
    keys.add(step.plan_step_id);
  }
  return value as unknown as OwnedCheckpointSnapshot;
}

function checkpointSteps(plan: Plan, known: KnownGraph, snapshot: OwnedCheckpointSnapshot) {
  if (snapshot.run_id !== known.id || snapshot.graph_revision === null ||
      snapshot.content_revision !== known.contentVersion || snapshot.run_state === 'canceled' ||
      snapshot.steps.length !== plan.steps.length || snapshot.steps.length !== known.stepIds.size) {
    throw new Error('STUDIO_CHECKPOINT_STALE');
  }
  const steps = new Map(snapshot.steps.map(s => [s.plan_step_id, s]));
  const seen = new Set<string>();
  for (const step of plan.steps) {
    const canonical = steps.get(step.id);
    if (!canonical || seen.has(step.id) || canonical.id !== known.stepIds.get(step.id) ||
        (step.task_id && step.task_id !== canonical.task_id)) {
      throw new Error('STUDIO_CHECKPOINT_STALE');
    }
    seen.add(step.id);
  }
  return steps;
}

/** Restore only identities and statuses proven by one owner-scoped graph snapshot. */
export function restoreCheckpointGraph(plan: Plan, known: KnownGraph, snapshot: OwnedCheckpointSnapshot) {
  const graph = checkpointSteps(plan, known, snapshot);
  for (const canonical of graph.values()) {
    if ((['verifying', 'blocked', 'verified', 'failed'].includes(canonical.state) && !canonical.task_id) ||
        (canonical.state === 'running' && !canonical.task_id && canonical.dispatch_state !== 'reserved')) {
      throw new Error('STUDIO_CHECKPOINT_STALE');
    }
  }
  for (const step of plan.steps) {
    const canonical = graph.get(step.id)!;
    step.task_id = canonical.task_id ?? undefined;
    const authoritative = canonical.state === 'verified' ? 'done'
      : canonical.state === 'blocked' ? 'awaiting_approval'
        : canonical.state === 'verifying' ? 'running'
          : canonical.state === 'ready' ? 'pending' : canonical.state;
    if (step.status !== authoritative) {
      step.output = undefined;
      step.error = undefined;
      step.evaluation = undefined;
    }
    step.status = authoritative as PlanStep['status'];
  }
}

function phaseMatches(planStep: PlanStep, checkpoint: CheckpointStep) {
  if ((planStep.task_id ?? null) !== checkpoint.task_id) return false;
  switch (planStep.status) {
    case 'pending': return ['pending', 'ready'].includes(checkpoint.state);
    case 'running': return ['running', 'verifying'].includes(checkpoint.state);
    case 'awaiting_approval': return checkpoint.state === 'blocked';
    case 'done': return checkpoint.state === 'verified';
    case 'failed': return checkpoint.state === 'failed';
    case 'skipped':
      return checkpoint.state === 'skipped' ||
        (['pending', 'ready'].includes(checkpoint.state) && !checkpoint.task_id);
    default: return false;
  }
}

export function checkpointRevisionForTask(
  plan: Plan, known: KnownGraph, snapshot: OwnedCheckpointSnapshot,
  active: PlanStep, observed: Record<string, unknown>,
): number {
  const graph = checkpointSteps(plan, known, snapshot);
  const current = graph.get(active.id);
  const receipt = current?.task;
  if (!current?.task_id || current.task_id !== active.task_id || !receipt ||
      receipt.id !== observed.id || receipt.status !== observed.status ||
      receipt.attempts !== observed.attempts || receipt.execution_token !== observed.execution_token ||
      receipt.updated_at !== observed.updated_at ||
      plan.steps.some(s => s.id !== active.id && !phaseMatches(s, graph.get(s.id)!))) {
    throw new Error('STUDIO_CHECKPOINT_STALE');
  }
  return snapshot.graph_revision!;
}

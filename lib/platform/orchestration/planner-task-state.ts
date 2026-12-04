export type PlannerTaskPhase = 'awaiting_approval' | 'running' | 'completed' | 'failed';

/** Canonical task state takes precedence over stale or partial output. */
export function plannerTaskPhase(status: unknown): PlannerTaskPhase {
  if (status === 'awaiting_approval') return 'awaiting_approval';
  if (status === 'queued' || status === 'planning' || status === 'running') return 'running';
  if (status === 'completed') return 'completed';
  return 'failed';
}

export function hasOriginalDispatchProof(task: {
  status?: unknown; attempts?: unknown; approval_status?: unknown; tool_input?: unknown;
}) {
  const input = task.tool_input as { __studioBoundBeforeDispatch?: unknown } | null;
  return input?.__studioBoundBeforeDispatch === true &&
    task.status === 'planning' && task.attempts === 0 &&
    (task.approval_status === 'approved' || task.approval_status === 'not_required');
}

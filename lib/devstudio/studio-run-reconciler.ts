import 'server-only';

import { evaluateExecution } from '@/lib/platform/orchestration/evaluator';
import type { SupabaseClient } from '@supabase/supabase-js';

type TaskState = {
  id: string;
  status: string;
  studio_run_id?: string | null;
  studio_run_step_id?: string | null;
  tool_name?: string | null;
  result_json?: unknown;
  tool_output?: unknown;
  error_message?: string | null;
};

type StudioStepState = { status: string; required?: boolean | null; error?: unknown };

export function deriveStudioRunState(steps: StudioStepState[]): {
  status: 'executing' | 'blocked' | 'completed' | 'failed';
  failure: unknown | null;
} {
  const required = steps.filter((step) => step.required !== false);
  const failed = required.find((step) => step.status === 'failed');
  if (failed) {
    return {
      status: 'failed',
      failure: failed.error ?? { message: 'A required Studio step failed' },
    };
  }
  const blockedStep = required.find((step) => step.status === 'blocked');
  if (blockedStep) {
    // A blocked run must carry its reason (fix program A-23, Dec 30 2026):
    // this branch used to return failure: null, which is how 234 blocked
    // runs and 2,096 blocked steps accumulated in production with no
    // recorded reason anywhere on the run. Mirror the failed branch:
    // the step's own error wins; a named default stands in when the step
    // recorded none.
    return {
      status: 'blocked',
      failure: blockedStep.error ?? { message: 'A required Studio step is blocked' },
    };
  }
  if (required.some((step) => step.status === 'skipped')) {
    return {
      status: 'blocked',
      failure: { message: 'A required Studio step was skipped without verification' },
    };
  }
  if (
    required.length > 0 &&
    required.every((step) => step.status === 'verified')
  ) {
    return { status: 'completed', failure: null };
  }
  return { status: 'executing', failure: null };
}

export function evaluateCompletedStudioTask(task: TaskState) {
  const envelope = task.result_json && typeof task.result_json === 'object'
    ? task.result_json as Record<string, unknown> : null;
  const result = task.tool_output ?? envelope?.payload ?? task.result_json;
  return evaluateExecution({ tool: task.tool_name ?? 'advisory', result, error: task.error_message, executionReceipt: envelope ?? undefined });
}

function evidenceForTask(task: TaskState) {
  return [
    {
      source: 'ai_tasks',
      task_id: task.id,
      tool: task.tool_name ?? null,
      result: task.result_json ?? null,
      output: task.tool_output ?? null,
      reconciled_at: new Date().toISOString(),
    },
  ];
}

/**
 * Keep the canonical Studio run graph synchronized with the task executor.
 *
 * ai_tasks owns execution. studio_runs owns the durable, user-visible workflow.
 * Every terminal task transition must be projected here so the UI cannot show a
 * completed task while its parent run remains blocked/running forever.
 */
export async function reconcileStudioRunFromTask(db: SupabaseClient, task: TaskState) {
  if (!task.studio_run_id || !task.studio_run_step_id) return;

  // The hint can have arrived late. Read the authoritative task, then have
  // Postgres compare that exact revision while atomically projecting it.
  const { data: current, error: lookupError } = await db.from('ai_tasks')
    .select('id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message,attempts,execution_token,updated_at')
    .eq('id', task.id).maybeSingle();
  if (lookupError) throw lookupError;
  if (!current?.studio_run_id || !current.studio_run_step_id) return;
  let stepStatus: string | undefined;
  let failure: { message: string } | null = null;
  if (current.status === 'completed') {
    const evaluation = evaluateCompletedStudioTask(current);
    stepStatus = evaluation.status === 'PASS' ? 'verified' : 'failed';
    if (stepStatus === 'failed') failure = { message: evaluation.reasons.join(' | ') };
  } else if (['failed','canceled','cancelled','rolled_back'].includes(current.status)) {
    stepStatus = 'failed';
    failure = { message: current.error_message || `Task ${current.status}` };
  } else if (current.status === 'awaiting_approval' || current.status === 'blocked') {
    stepStatus = 'blocked';
    failure = { message: current.error_message || (current.status === 'awaiting_approval'
      ? 'Human approval required' : 'Required execution capability is unavailable') };
  } else if (current.status === 'running') {
    stepStatus = 'running';
  }
  if (!stepStatus) return;
  const { error } = await db.rpc('reconcile_studio_task_snapshot_v1', {
    p_task_id: current.id, p_expected_status: current.status,
    p_expected_attempt: current.attempts ?? null, p_expected_token: current.execution_token ?? null,
    p_expected_updated_at: current.updated_at ?? null, p_step_status: stepStatus,
    p_evidence: stepStatus === 'verified' ? evidenceForTask(current) : [],
    p_error: failure,
  });
  if (error) throw error;
}

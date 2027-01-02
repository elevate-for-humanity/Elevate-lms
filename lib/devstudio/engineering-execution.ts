import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  approveTask,
  createAiTask,
  runTaskExecution,
  type TaskApprovalOutcome,
  type TaskExecutionRuntimeContext,
} from '@/lib/devstudio/os/task-runner';
import { RETIRED_OPENHANDS_TOOL, type CreateTaskInput } from '@/lib/devstudio/os/types';

/**
 * lib/devstudio/engineering-execution.ts
 *
 * The shared in-house execution service for Dev Studio engineering work.
 *
 * OwnEngine was the external execution provider for Dev Studio tasks
 * (ai_tasks tool_name 'openhands.execute': 58 production rows, none ever
 * completed successfully). That execution path is removed: the provider
 * client, its dispatch runtime, and the Paris adapter that called them
 * are deleted, and no code path in this repo can dispatch to OwnEngine.
 *
 * Every Dev Studio task type now executes through this service, which is
 * the single seam callers use:
 * - Dev Studio task routes (create / execute / approve persisted ai_tasks)
 *   delegate to the canonical task runner, whose planner resolves every
 *   registered tool — engineering work always resolves to
 *   'studio.engineering.execute', served by the platform's own Paris code
 *   engineer (lib/devstudio/paris-code-engineer.ts) through
 *   lib/ai/runtime/code-repair.ts.
 * - Agent engines built on Dev Studio (e.g. Lizzy's engine) route their
 *   engineering execution through these same functions instead of any
 *   provider-specific path.
 *
 * Historical records are untouched: ai_tasks rows, logs, and checkpoints
 * that reference OwnEngine remain readable through the history
 * projections (lib/devstudio/own-engine/public-lifecycle.ts,
 * lib/devstudio/repair-dashboard.ts). Only execution was removed.
 */

export const IN_HOUSE_ENGINEERING_TOOL = 'studio.engineering.execute';
export { RETIRED_OPENHANDS_TOOL };

/**
 * Fail closed: a task pinned to the retired OwnEngine tool can never be
 * dispatched. Historical rows keep their tool_name for the record; they
 * are dispositioned by approval/recovery code, never executed.
 */
export function assertInHouseExecutionTool(toolName: string | null | undefined): void {
  if (toolName === RETIRED_OPENHANDS_TOOL) {
    throw new Error('OWN_ENGINE_EXECUTION_RETIRED');
  }
}

/** Create a persisted Dev Studio task and, for automatic tasks, execute it. */
export async function createStudioTask(
  db: SupabaseClient,
  input: CreateTaskInput,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
) {
  assertInHouseExecutionTool(input.toolName);
  return createAiTask(db, input, runtime);
}

/** Execute a persisted Dev Studio task end-to-end on the in-house path. */
export async function executeStudioTask(
  db: SupabaseClient,
  taskId: string,
  actorId: string,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
): Promise<void> {
  const { data: task } = await db
    .from('ai_tasks')
    .select('tool_name')
    .eq('id', taskId)
    .maybeSingle();
  assertInHouseExecutionTool(task?.tool_name);
  return runTaskExecution(db, taskId, actorId, runtime);
}

/**
 * Settle a pending Dev Studio task's approval; approval re-enters the
 * in-house path. A PARIS corrective repair has no human approval step:
 * its approval is granted automatically by policy and recorded with its
 * evidence, reported back as mode 'auto_approved'.
 */
export async function approveStudioTask(
  db: SupabaseClient,
  taskId: string,
  reviewerId: string,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
): Promise<TaskApprovalOutcome> {
  return approveTask(db, taskId, reviewerId, runtime);
}

export type EngineeringRepairInput = {
  actorId: string;
  goal: string;
  candidate?: unknown;
  fingerprint?: string;
  sourceJobId?: string;
};

/**
 * Enqueue a code repair on the owned Paris engineer. This is the only
 * engineering-repair entry point Dev Studio routes use; the repair is
 * staged by lib/devstudio/paris-code-engineer.ts and published through
 * the protected workflow in lib/ai/runtime/code-repair.ts.
 */
export async function enqueueEngineeringRepair(input: EngineeringRepairInput) {
  const { enqueueParisRepair } = await import('@/lib/ai/runtime/code-repair');
  return enqueueParisRepair(input);
}

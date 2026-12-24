import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { reconcileStudioRunFromTask } from '@/lib/devstudio/studio-run-reconciler';
import { RETIRED_OPENHANDS_TOOL } from '@/lib/devstudio/os/types';

/**
 * Studio backlog disposition sweep (Dec 23, 2026).
 *
 * The production census behind this module (Dec 23, 2026, project
 * cuxzzpsyufcewtmicszk): 215 of 362 studio_run_steps sat in
 * non-terminal states, 209 of them with NO ai_tasks row — nothing in
 * the platform could ever see them, because every drain works on
 * ai_tasks and the only step executor was the /plan route's
 * in-request loop. The clusters, each with its proven root cause:
 *
 *   - Chat bookkeeping graphs (142 pending steps in 39 'planning'
 *     runs, 0 with a plan checkpoint): the Dev Studio CHAT route
 *     persisted a full master plan graph for every chat message
 *     (createMasterStudioRun) as bookkeeping and never queued it for
 *     execution; the conversation was answered inline by the chat's
 *     own tools. The chat surface now records its plan steps as
 *     recorded-only (see master-runtime), and this sweep closes the
 *     historical graphs with the recorded reason. A plan-route run
 *     always has an ai_memory checkpoint (persistPlan runs before
 *     the graph is created); a chat run never does — that is the
 *     discriminator, and it splits the production backlog exactly
 *     (33 checkpoint-less planning runs vs 3 checkpointed runs).
 *   - Orphaned steps under terminal runs (49 steps in 20 'failed'
 *     runs): the run ended, its remaining steps were never
 *     dispositioned.
 *   - Retired-provider blocks (4 blocked steps + 19 LIZZY tasks):
 *     bound to openhands.execute tasks awaiting approvals that can
 *     never lead to execution — the provider was removed and the
 *     task runner fails those rows closed (OPENHANDS_EXECUTION_RETIRED).
 *   - Stale projections (1 blocked step whose task is already
 *     cancelled): the reconciler never re-ran for that transition.
 *   - Dead dependency chains (pending steps whose recorded
 *     dependency failed): the plan loop skips these in-request; no
 *     background path recorded the skip.
 *
 * Rules: nothing is deleted, nothing is silently closed. Every
 * disposition writes the reason onto the step (output.disposition +
 * error) and appends a studio_run_events row, or — for tasks — the
 * cancellation onto the task record and its task log. Steps in
 * checkpointed, non-terminal runs that are merely waiting their turn
 * are NOT dispositioned here: the studio step drain
 * (lib/devstudio/studio-step-drain.ts) resumes them. Live human
 * approval waits (a pending ai_approvals row on a non-retired tool)
 * are never dispositioned — they are decisions, not defects.
 */

export const STUDIO_DISPOSITION_REASONS = {
  chatRecordedPlanNotQueued: 'chat_recorded_plan_not_queued',
  parentRunTerminal: 'parent_run_terminal',
  retiredProvider: 'retired_provider_openhands',
  dependencyFailed: 'dependency_failed',
  taskAlreadyTerminal: 'task_already_terminal',
} as const;

export type StudioDispositionReason =
  (typeof STUDIO_DISPOSITION_REASONS)[keyof typeof STUDIO_DISPOSITION_REASONS];

const NON_TERMINAL_STEP_STATUSES = ['pending', 'ready', 'running', 'verifying', 'blocked'] as const;
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'canceled'] as const;
/** Chat graphs are closed only once they are unambiguously historical. */
const CHAT_GRAPH_MIN_AGE_MS = 60 * 60 * 1000;

type StepRow = {
  id: string;
  run_id: string;
  status: string;
  specialist: string | null;
  name: string;
  output: Record<string, unknown> | null;
};

type RunRow = {
  id: string;
  status: string;
  created_at: string;
  context: Record<string, unknown> | null;
  user_id: string;
};

export interface StudioDispositionSummary {
  examined: number;
  closedSteps: number;
  closedRuns: number;
  cancelledTasks: number;
  reconciledSteps: number;
  byReason: Partial<Record<StudioDispositionReason, number>>;
  /** Non-terminal steps deliberately left for the step drain or a human. */
  leftForDrain: number;
  leftForHuman: number;
}

async function appendRunEvent(
  db: SupabaseClient,
  runId: string,
  stepId: string | null,
  eventType: string,
  message: string,
  payload: Record<string, unknown>,
  level: 'info' | 'warning' = 'info',
) {
  const { error } = await db.from('studio_run_events').insert({
    run_id: runId,
    step_id: stepId,
    event_type: eventType,
    level,
    message,
    payload,
  });
  if (error) throw error;
}

async function closeStep(
  db: SupabaseClient,
  step: StepRow,
  toStatus: 'skipped' | 'failed',
  reason: StudioDispositionReason,
  detail: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await db
    .from('studio_run_steps')
    .update({
      status: toStatus,
      output: {
        ...(step.output ?? {}),
        disposition: reason,
        disposition_detail: detail,
        dispositioned_at: now,
      },
      error: { reason, message: detail, dispositioned_at: now },
      updated_at: now,
    })
    .eq('id', step.id)
    .eq('status', step.status)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  await appendRunEvent(
    db,
    step.run_id,
    step.id,
    'step.dispositioned',
    `Studio step closed by backlog disposition: ${reason}`,
    { reason, detail, to_status: toStatus, specialist: step.specialist, name: step.name },
    'warning',
  );
  return true;
}

async function cancelRetiredProviderTask(
  db: SupabaseClient,
  task: { id: string; user_id: string | null; tenant_id: string | null },
): Promise<boolean> {
  const now = new Date().toISOString();
  const message =
    'OPENHANDS_EXECUTION_RETIRED: the OpenHands provider was removed; this approval could never lead to execution. Cancelled by the Studio backlog disposition with the reason recorded.';
  const { data, error } = await db
    .from('ai_tasks')
    .update({ status: 'cancelled', error_message: message, completed_at: now, updated_at: now })
    .eq('id', task.id)
    .eq('status', 'awaiting_approval')
    .eq('tool_name', RETIRED_OPENHANDS_TOOL)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  await db
    .from('ai_approvals')
    .update({ status: 'cancelled', decided_at: now, reason: message })
    .eq('task_id', task.id)
    .eq('status', 'pending');
  await db.from('ai_task_logs').insert({
    task_id: task.id,
    level: 'warn',
    message,
    metadata: { disposition: STUDIO_DISPOSITION_REASONS.retiredProvider },
    tenant_id: task.tenant_id ?? null,
    user_id: task.user_id ?? null,
  });
  return true;
}

/**
 * One bounded disposition pass. Idempotent: every write is fenced on
 * the status observed at read time, and closed rows leave the
 * non-terminal sets the next pass reads.
 */
export async function runStudioBacklogDisposition(
  db: SupabaseClient,
  limit = 60,
  now: Date = new Date(),
): Promise<StudioDispositionSummary> {
  const summary: StudioDispositionSummary = {
    examined: 0,
    closedSteps: 0,
    closedRuns: 0,
    cancelledTasks: 0,
    reconciledSteps: 0,
    byReason: {},
    leftForDrain: 0,
    leftForHuman: 0,
  };
  const note = (reason: StudioDispositionReason) => {
    summary.byReason[reason] = (summary.byReason[reason] ?? 0) + 1;
  };

  const { data: steps, error } = await db
    .from('studio_run_steps')
    .select('id,run_id,status,specialist,name,output')
    .in('status', [...NON_TERMINAL_STEP_STATUSES])
    .order('created_at', { ascending: true })
    .limit(Math.max(1, limit));
  if (error) throw new Error(`STUDIO_DISPOSITION_FETCH_FAILED: ${error.message}`);
  const stepRows = (steps ?? []) as StepRow[];
  summary.examined = stepRows.length;
  if (!stepRows.length) return summary;

  const runIds = [...new Set(stepRows.map((step) => step.run_id))];
  const { data: runs, error: runError } = await db
    .from('studio_runs')
    .select('id,status,created_at,context,user_id')
    .in('id', runIds);
  if (runError) throw new Error(`STUDIO_DISPOSITION_RUN_FETCH_FAILED: ${runError.message}`);
  const runById = new Map(((runs ?? []) as RunRow[]).map((run) => [run.id, run]));

  // Which of these runs carry a resumable plan checkpoint? A plan-route
  // run always has one; a chat bookkeeping run never does.
  const planIds = [...new Set(
    runIds
      .map((id) => runById.get(id)?.context?.plan_id)
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  )];
  const checkpointedPlanIds = new Set<string>();
  if (planIds.length) {
    const { data: memory, error: memoryError } = await db
      .from('ai_memory')
      .select('key')
      .in('key', planIds.map((planId) => `plan:${planId}`));
    if (memoryError) throw new Error(`STUDIO_DISPOSITION_MEMORY_FETCH_FAILED: ${memoryError.message}`);
    for (const row of memory ?? []) {
      checkpointedPlanIds.add(String(row.key).replace(/^plan:/, ''));
    }
  }
  const hasCheckpoint = (run: RunRow) => {
    const planId = run.context?.plan_id;
    return typeof planId === 'string' && checkpointedPlanIds.has(planId);
  };

  // Bound tasks for the blocked steps (the only non-terminal steps that
  // can hold one in the observed backlog shape) and the dependency map
  // for dead-chain detection.
  const stepIds = stepRows.map((step) => step.id);
  type BoundTask = {
    id: string; status: string; tool_name: string | null;
    user_id: string | null; tenant_id: string | null;
    studio_run_id: string | null; studio_run_step_id: string;
    result_json: unknown; tool_output: unknown; error_message: string | null;
  };
  const { data: boundTasks } = await db
    .from('ai_tasks')
    .select('id,status,tool_name,user_id,tenant_id,studio_run_id,studio_run_step_id,result_json,tool_output,error_message')
    .in('studio_run_step_id', stepIds);
  const taskByStep = new Map<string, BoundTask>(
    ((boundTasks ?? []) as BoundTask[]).map((task) => [task.studio_run_step_id, task]),
  );

  const { data: dependencies } = await db
    .from('studio_run_step_dependencies')
    .select('step_id,depends_on_step_id')
    .in('step_id', stepIds);
  const failedPrerequisites = new Map<string, string[]>();
  if (dependencies?.length) {
    const prerequisiteIds = [...new Set(dependencies.map((dep) => dep.depends_on_step_id as string))];
    const { data: prerequisites } = await db
      .from('studio_run_steps')
      .select('id,status')
      .in('id', prerequisiteIds);
    const statusById = new Map(
      ((prerequisites ?? []) as Array<{ id: string; status: string }>).map((row) => [row.id, row.status]),
    );
    for (const dep of dependencies) {
      if (statusById.get(dep.depends_on_step_id as string) === 'failed') {
        const list = failedPrerequisites.get(dep.step_id as string) ?? [];
        list.push(dep.depends_on_step_id as string);
        failedPrerequisites.set(dep.step_id as string, list);
      }
    }
  }

  const chatRunsToClose = new Set<string>();

  for (const step of stepRows) {
    const run = runById.get(step.run_id);
    if (!run) continue;
    const task = taskByStep.get(step.id);

    // A blocked step bound to a retired-provider approval: cancel the
    // task (recorded) and close the step. The approval can never lead
    // to execution, so this is a defect closure, not a human decision.
    if (task && task.tool_name === RETIRED_OPENHANDS_TOOL && task.status === 'awaiting_approval') {
      if (await cancelRetiredProviderTask(db, task)) summary.cancelledTasks += 1;
      if (await closeStep(db, step, 'skipped', STUDIO_DISPOSITION_REASONS.retiredProvider,
        'Bound task used the retired openhands.execute provider; its pending approval could never lead to execution.')) {
        summary.closedSteps += 1;
        note(STUDIO_DISPOSITION_REASONS.retiredProvider);
      }
      continue;
    }

    // A step whose bound task already reached a terminal state while
    // the step did not: stale projection. Re-run the reconciler so
    // the step lands on the task's true outcome.
    if (task && ['completed', 'failed', 'cancelled', 'canceled', 'rolled_back'].includes(task.status)) {
      await reconcileStudioRunFromTask(db, task);
      summary.reconciledSteps += 1;
      note(STUDIO_DISPOSITION_REASONS.taskAlreadyTerminal);
      continue;
    }

    // A live human approval wait is a decision, never a defect.
    if (task && task.status === 'awaiting_approval') {
      summary.leftForHuman += 1;
      continue;
    }
    if (task) {
      // A live bound task (planning/running) is the task runner's and
      // the stale-task recovery's responsibility, not this sweep's.
      summary.leftForDrain += 1;
      continue;
    }

    // Orphaned steps under a run that already ended.
    if ((TERMINAL_RUN_STATUSES as readonly string[]).includes(run.status)) {
      const toStatus = step.status === 'running' || step.status === 'verifying' ? 'failed' : 'skipped';
      if (await closeStep(db, step, toStatus, STUDIO_DISPOSITION_REASONS.parentRunTerminal,
        `Parent Studio run is ${run.status}; the step was never dispositioned when the run ended.`)) {
        summary.closedSteps += 1;
        note(STUDIO_DISPOSITION_REASONS.parentRunTerminal);
      }
      continue;
    }

    // Chat bookkeeping graphs: no checkpoint exists, so no surface can
    // ever resume them; the conversation they recorded was answered
    // inline by the chat's own tools at the time.
    if (!hasCheckpoint(run)) {
      if (now.getTime() - Date.parse(run.created_at) < CHAT_GRAPH_MIN_AGE_MS) {
        summary.leftForDrain += 1;
        continue;
      }
      if (await closeStep(db, step, 'skipped', STUDIO_DISPOSITION_REASONS.chatRecordedPlanNotQueued,
        'Plan graph recorded by the Dev Studio chat surface as bookkeeping; execution was never queued on that surface and no plan checkpoint exists to resume from.')) {
        summary.closedSteps += 1;
        note(STUDIO_DISPOSITION_REASONS.chatRecordedPlanNotQueued);
        chatRunsToClose.add(run.id);
      }
      continue;
    }

    // A pending step in a checkpointed run whose dependency failed:
    // the plan loop would skip it; record the same outcome here.
    if (step.status === 'pending' && failedPrerequisites.has(step.id)) {
      if (await closeStep(db, step, 'skipped', STUDIO_DISPOSITION_REASONS.dependencyFailed,
        `Dependency step ${failedPrerequisites.get(step.id)!.join(', ')} failed; the plan loop skips dependents of a failed step.`)) {
        summary.closedSteps += 1;
        note(STUDIO_DISPOSITION_REASONS.dependencyFailed);
      }
      continue;
    }

    // Checkpointed, non-terminal, unblocked: the step drain's work.
    summary.leftForDrain += 1;
  }

  // Chat bookkeeping runs whose steps are now all terminal close as
  // canceled with the reason on the run record itself.
  for (const runId of chatRunsToClose) {
    const { data: remaining } = await db
      .from('studio_run_steps')
      .select('id')
      .eq('run_id', runId)
      .in('status', [...NON_TERMINAL_STEP_STATUSES])
      .limit(1);
    if (remaining?.length) continue;
    const run = runById.get(runId);
    if (!run || run.status !== 'planning') continue;
    const { data: closed, error: closeError } = await db
      .from('studio_runs')
      .update({
        status: 'canceled',
        failure: {
          reason: STUDIO_DISPOSITION_REASONS.chatRecordedPlanNotQueued,
          message: 'Chat-recorded plan graph closed by backlog disposition; execution was never queued on the chat surface.',
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', runId)
      .eq('status', 'planning')
      .select('id')
      .maybeSingle();
    if (closeError) throw closeError;
    if (closed) {
      summary.closedRuns += 1;
      await appendRunEvent(db, runId, null, 'run.dispositioned',
        'Studio run closed by backlog disposition: chat_recorded_plan_not_queued',
        { reason: STUDIO_DISPOSITION_REASONS.chatRecordedPlanNotQueued }, 'warning');
    }
  }

  return summary;
}

/**
 * Retired-provider approvals outside the studio graph: LIZZY lane rows
 * (and any other lane's) still sitting at awaiting_approval on
 * openhands.execute. Same recorded cancellation; non-retired approval
 * waits are human decisions and are never touched here.
 */
export async function cancelRetiredProviderApprovals(
  db: SupabaseClient,
  limit = 25,
): Promise<{ cancelled: number; examined: number }> {
  const { data, error } = await db
    .from('ai_tasks')
    .select('id,user_id,tenant_id')
    .eq('status', 'awaiting_approval')
    .eq('tool_name', RETIRED_OPENHANDS_TOOL)
    .order('created_at', { ascending: true })
    .limit(Math.max(1, limit));
  if (error) throw new Error(`STUDIO_DISPOSITION_TASK_FETCH_FAILED: ${error.message}`);
  let cancelled = 0;
  for (const task of (data ?? []) as Array<{ id: string; user_id: string | null; tenant_id: string | null }>) {
    if (await cancelRetiredProviderTask(db, task)) cancelled += 1;
  }
  return { cancelled, examined: (data ?? []).length };
}

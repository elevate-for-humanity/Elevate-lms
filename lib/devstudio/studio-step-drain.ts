import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { canExecuteStep, type Plan, type PlanStep } from '@/lib/platform/planner';
import { readExecutionStop } from '@/lib/platform/execution-stop';
import {
  appendStudioRunEvent,
  ensureCanonicalStudioRun,
  failCanonicalStudioStep,
  readOwnedStudioCheckpoint,
  refreshCanonicalStudioTaskCheckpoint,
  startCanonicalStudioStep,
  syncCanonicalStudioRunCheckpoint,
  verifyCanonicalStudioStep,
  type CanonicalStudioRun,
} from '@/lib/devstudio/studio-run';
import { restoreCheckpointGraph } from '@/lib/devstudio/studio-checkpoint-snapshot';
import { customerCandidateEnabled } from '@/lib/invicta/customer-candidate-feature';
import { runInvictaWorkspaceInspection } from '@/lib/invicta/workspace-inspection-worker';
import { stepWorkEventForOutcome } from '@/lib/devstudio/studio-work-evidence';
import { createAiTask, runTaskExecution } from '@/lib/devstudio/os/task-runner';
import {
  hasOriginalDispatchProof,
  plannerTaskPhase,
} from '@/lib/platform/orchestration/planner-task-state';
import { evaluateExecution } from '@/lib/platform/orchestration/evaluator';
import { requestsOperationalWrite } from '@/lib/ai/command-intent';
import { getAITool } from '@/lib/ai/tools/registry';
import { parisCapabilityRole } from '@/lib/ai/paris-identity';
import { getSecret } from '@/lib/secrets';

/**
 * Studio step drain (Dec 23, 2026) — the background driver the studio
 * run graph never had.
 *
 * Before this module, the ONLY executor of studio_run_steps was the
 * /plan route's in-request loop (apps/admin/app/api/admin/dev-studio/
 * plan/route.ts). Every drain in the platform works on ai_tasks, and
 * a studio step without a bound task is invisible to all of them, so
 * any plan whose request ended mid-loop — stream closed, deploy,
 * maxDuration — stranded its remaining steps at 'pending' forever,
 * and its run at 'planning' (production census, Dec 23, 2026: 215
 * non-terminal steps, 209 with no task at all).
 *
 * This drain resumes checkpointed runs exactly the way the plan
 * route's resume path does — same checkpoint snapshot, same claim
 * RPC, same bound-task creation, same evaluator, same verify/fail
 * projection — one step per run per pass, so the restored 5-minute
 * sweep and the insert wake-ups walk a run to completion without any
 * request having to stay open. Concurrency is fenced by the
 * checkpoint machinery itself: a driver holding a stale graph
 * revision gets STUDIO_CHECKPOINT_STALE and stops.
 *
 * Scope fences:
 *   - Only runs WITH a plan checkpoint are resumed. Checkpoint-less
 *     runs are chat bookkeeping graphs; the backlog disposition sweep
 *     (lib/devstudio/studio-backlog-disposition.ts) closes those
 *     with the reason recorded.
 *   - ZORA steps are gated on a live read of ZORA_VERIFICATION_SECRET
 *     through the same getSecret path every fixed consumer uses
 *     (lib/secrets → platform_secrets, scope 'runtime'). The read
 *     result (boolean only — never the value) is recorded on the run
 *     before dispatch, per step. A missing/unreadable secret leaves
 *     the step pending and raises the ZORA alarm; it is the one case
 *     where the secret legitimately gates a step.
 *   - Tasks execute as the run owner with no request roles: anything
 *     role-gated fails closed or lands at awaiting_approval for a
 *     human, exactly as an owner-driven resume would.
 */

export interface StudioStepDrainOutcome {
  runId: string;
  outcome:
    | 'dispatched'
    | 'observed'
    | 'awaiting_approval'
    | 'still_running'
    | 'already_claimed'
    | 'checkpoint_stale'
    | 'no_checkpoint'
    | 'complete'
    | 'zora_secret_missing'
    | 'error';
  stepId?: string;
  detail?: string;
}

export interface StudioStepDrainSummary {
  runsExamined: number;
  outcomes: StudioStepDrainOutcome[];
}

type TaskRecord = Record<string, any>;

function parsePlan(value: unknown): Plan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Plan;
  if (!candidate.id || !candidate.goal || !Array.isArray(candidate.steps)) return null;
  return candidate;
}

async function currentTask(
  db: SupabaseClient,
  taskId: string,
  ownerId: string,
): Promise<TaskRecord | null> {
  const { data, error } = await db
    .from('ai_tasks')
    .select(
      'id,status,attempts,result,result_json,tool_output,error_message,approval_reason,approval_status,tool_name,requires_approval,tool_input,dispatch_recovery,execution_token,updated_at',
    )
    .eq('id', taskId)
    .eq('user_id', ownerId)
    .maybeSingle();
  if (error) throw error;
  return (data as TaskRecord | null) ?? null;
}

function taskEvidence(task: TaskRecord | null): unknown {
  if (!task) return null;
  if (task.tool_output !== undefined && task.tool_output !== null) return task.tool_output;
  if (task.result_json?.payload !== undefined) return task.result_json.payload;
  return task.result_json ?? task.result ?? null;
}

/** The plan route's evaluation, unchanged: a bound task is never
 * retried by a background driver, so a retryable verdict on a task
 * that is not itself failed is blocking here. */
function evaluateStudioTask(task: TaskRecord, step: PlanStep) {
  const tool = String(task.tool_name ?? 'advisory');
  const evaluation = evaluateExecution({
    tool,
    result: taskEvidence(task),
    error: task.error_message ??
      (plannerTaskPhase(task.status) === 'failed'
        ? 'The canonical task ended without verified execution.'
        : null),
    attempts: Number(task.attempts ?? 1),
    maxAttempts: step.max_attempts ?? 2,
    expectedOutput: step.expected_output,
    verificationRule: step.verification_rule,
    executionReceipt: task.result_json ?? task.result ?? { status: task.status },
    requiresWrite: requestsOperationalWrite(step.command),
    toolClassification: getAITool(tool)?.classification,
  });
  if (evaluation.status === 'FAIL_RETRYABLE' && task.status !== 'failed') {
    return {
      ...evaluation,
      status: 'FAIL_BLOCKING' as const,
      reasons: [...evaluation.reasons, 'The task is not in a retryable execution state.'],
    };
  }
  return evaluation;
}

function allStepsSettled(plan: Plan): boolean {
  return plan.steps.every((step) =>
    ['done', 'failed', 'skipped'].includes(step.status));
}

/**
 * Record a step's work on the run's event ledger (Dec 24, 2026) so a
 * run's live view streams what each step actually did — files, summary,
 * verdict — as it settles, instead of the ledger holding only plan
 * lifecycle events. Best-effort by design: the step's checkpointed
 * output column remains the durable evidence, and a failed event
 * insert must never strand the settle itself.
 */
async function appendStepWorkEvent(
  db: SupabaseClient,
  run: CanonicalStudioRun,
  step: PlanStep,
  event: ReturnType<typeof stepWorkEventForOutcome>,
) {
  await appendStudioRunEvent(
    db,
    run.id,
    event.eventType,
    event.message,
    event.payload,
    run.stepIds.get(step.id),
    event.level,
  ).catch(() => undefined);
}

async function settleStepFromTask(
  db: SupabaseClient,
  run: CanonicalStudioRun,
  plan: Plan,
  step: PlanStep,
  task: TaskRecord,
): Promise<'awaiting_approval' | 'still_running' | 'settled'> {
  const previousStatus = step.status;
  const phase = plannerTaskPhase(task.status);
  if (phase === 'awaiting_approval') {
    step.status = 'awaiting_approval';
    step.evaluation = 'REQUIRES_HUMAN_REVIEW';
    step.output = String(task.approval_reason ?? 'Human approval required');
    await syncCanonicalStudioRunCheckpoint(db, run, plan, false);
    if (previousStatus !== 'awaiting_approval') {
      await appendStepWorkEvent(db, run, step, stepWorkEventForOutcome({
        outcome: 'awaiting_approval',
        stepTitle: step.title,
        stepOutput: step.output,
      }));
    }
    return 'awaiting_approval';
  }
  if (phase === 'running') {
    step.status = 'running';
    step.output = JSON.stringify({
      task_id: step.task_id, tool: task.tool_name ?? null, status: 'running',
    });
    await syncCanonicalStudioRunCheckpoint(db, run, plan, false);
    return 'still_running';
  }
  const evaluation = evaluateStudioTask(task, step);
  step.evaluation = evaluation.status;
  step.output = JSON.stringify({
    task_id: step.task_id,
    tool: task.tool_name ?? null,
    result: taskEvidence(task),
    evaluation,
  });
  if (evaluation.status === 'PASS') {
    step.status = 'done';
    await verifyCanonicalStudioStep(db, run, step, {
      source: 'studio_step_drain', task_id: step.task_id,
      evaluation: evaluation.status, tool: task.tool_name ?? null,
    }, task);
  } else if (evaluation.status === 'REQUIRES_HUMAN_REVIEW') {
    step.status = 'awaiting_approval';
    await syncCanonicalStudioRunCheckpoint(db, run, plan, false);
    if (previousStatus !== 'awaiting_approval') {
      await appendStepWorkEvent(db, run, step, stepWorkEventForOutcome({
        outcome: 'awaiting_approval',
        stepTitle: step.title,
        stepOutput: step.output,
      }));
    }
    return 'awaiting_approval';
  } else {
    step.status = 'failed';
    step.error = evaluation.reasons.join(' | ');
    await failCanonicalStudioStep(db, run, step, step.error, task);
    for (const dependent of plan.steps) {
      if (dependent.depends_on?.includes(step.id) && dependent.status === 'pending') {
        dependent.status = 'skipped';
      }
    }
  }
  await appendStepWorkEvent(db, run, step, stepWorkEventForOutcome({
    outcome: evaluation.status === 'PASS' ? 'verified' : 'failed',
    stepTitle: step.title,
    stepOutput: step.output,
    stepError: step.error,
    failureMessage: step.error ?? null,
  }));
  await syncCanonicalStudioRunCheckpoint(db, run, plan, allStepsSettled(plan));
  return 'settled';
}

async function resumeStudioRun(
  db: SupabaseClient,
  runRow: {
    id: string; user_id: string; organization_id: string | null;
    conversation_id: string | null; context: Record<string, unknown> | null;
  },
): Promise<StudioStepDrainOutcome> {
  const planId = typeof runRow.context?.plan_id === 'string' ? runRow.context.plan_id : null;
  if (!planId) return { runId: runRow.id, outcome: 'no_checkpoint' };
  const snapshot = await readOwnedStudioCheckpoint(
    db, planId, runRow.user_id, runRow.organization_id ?? null,
  );
  if (!snapshot?.content) return { runId: runRow.id, outcome: 'no_checkpoint' };
  const plan = parsePlan(JSON.parse(snapshot.content));
  if (!plan || plan.id !== planId) return { runId: runRow.id, outcome: 'no_checkpoint' };

  const run = await ensureCanonicalStudioRun(db, {
    actorId: runRow.user_id,
    organizationId: runRow.organization_id ?? undefined,
    command: plan.goal,
    plan,
  });
  if (run.id !== runRow.id || snapshot.run_id !== runRow.id ||
      run.checkpointVersion !== snapshot.graph_revision) {
    return { runId: runRow.id, outcome: 'checkpoint_stale' };
  }
  run.contentVersion = snapshot.content_revision;
  restoreCheckpointGraph(plan, run, snapshot);

  if (allStepsSettled(plan)) {
    await syncCanonicalStudioRunCheckpoint(db, run, plan, true);
    return { runId: runRow.id, outcome: 'complete' };
  }

  // Observation first: a step whose task already exists and has moved
  // (executed in-request, approved by a human, or finished by the
  // stale-task recovery) is settled from the task's true state.
  for (const step of plan.steps) {
    if (!step.task_id || !['running', 'awaiting_approval'].includes(step.status)) continue;
    const task = await currentTask(db, step.task_id, runRow.user_id);
    if (!task) return { runId: runRow.id, outcome: 'error', stepId: step.id, detail: 'bound task could not be reloaded' };
    if (plannerTaskPhase(task.status) === 'running' && task.status !== 'awaiting_approval') {
      return { runId: runRow.id, outcome: 'still_running', stepId: step.id };
    }
    const settled = await settleStepFromTask(db, run, plan, step, task);
    return {
      runId: runRow.id,
      outcome: settled === 'settled' ? 'observed' : settled,
      stepId: step.id,
    };
  }

  // Dispatch: the first pending step whose dependencies are done.
  const step = plan.steps.find(
    (candidate) => candidate.status === 'pending' && canExecuteStep(candidate, plan.steps),
  );
  if (!step) return { runId: runRow.id, outcome: 'complete' };
  const stepId = run.stepIds.get(step.id);
  if (!stepId) return { runId: runRow.id, outcome: 'error', stepId: step.id, detail: 'canonical step missing' };

  // ZORA gate: prove this step's execution path can read the signing
  // secret through the fixed consumer (getSecret → platform_secrets)
  // before dispatch, and record the proof on the run.
  if (step.runner === 'ZORA' || step.runner === 'zora') {
    const secret = (await getSecret('ZORA_VERIFICATION_SECRET').catch(() => undefined))?.trim();
    await appendStudioRunEvent(db, run.id, 'zora.secret_read_path', secret
      ? 'ZORA_VERIFICATION_SECRET read through getSecret for this step\'s execution path.'
      : 'ZORA_VERIFICATION_SECRET could not be read; ZORA step left pending and the alarm raised.',
    { readable: Boolean(secret), step_id: stepId }, stepId, secret ? 'info' : 'warning');
    if (!secret) {
      const { checkZoraSecret } = await import('@/lib/ai/zora-alarm');
      await checkZoraSecret(db as never).catch(() => undefined);
      return { runId: runRow.id, outcome: 'zora_secret_missing', stepId: step.id };
    }
  }

  const claimed = await startCanonicalStudioStep(db, run, step);
  if (!claimed) return { runId: runRow.id, outcome: 'already_claimed', stepId: step.id };
  step.status = 'running';
  await syncCanonicalStudioRunCheckpoint(db, run, plan, false);

  const created = await createAiTask(
    db,
    {
      title: `[${plan.id}] ${step.title}`,
      description: `Synthetic-intelligence plan step ${step.id} for goal: ${plan.goal}`,
      command: step.command,
      agentSlug: parisCapabilityRole(step.runner)?.toLowerCase(),
      ...(step.runner === 'studio-engineering' ? {
        toolName: 'studio.engineering.execute',
        toolInput: { task: step.command },
      } : {}),
      requestedBy: runRow.user_id,
      traceId: `${plan.id}:${step.id}`,
      conversationId: runRow.conversation_id ?? undefined,
      studioRunId: run.id,
      studioRunStepId: stepId,
    },
    {
      actorRoles: [],
      tenantId: runRow.organization_id ?? null,
    },
  );
  step.task_id = String(created.id);
  let task = await currentTask(db, step.task_id, runRow.user_id);
  if (!task) return { runId: runRow.id, outcome: 'error', stepId: step.id, detail: 'created task could not be reloaded' };
  // Ledger the start of work (best-effort, like the settle events):
  // the run's live view shows a step the moment its task exists.
  await appendStudioRunEvent(db, run.id, 'step.started', `${step.title} started`, {
    task_id: step.task_id,
    tool: task.tool_name ?? null,
    step_name: step.title,
  }, stepId).catch(() => undefined);
  if (hasOriginalDispatchProof(task)) {
    await runTaskExecution(db, String(task.id), runRow.user_id, {
      actorRoles: [],
      tenantId: runRow.organization_id ?? null,
      approvalGranted: task.approval_status === 'approved',
    });
    task = await currentTask(db, step.task_id, runRow.user_id);
    if (!task) return { runId: runRow.id, outcome: 'error', stepId: step.id, detail: 'task disappeared after dispatch' };
  }
  await refreshCanonicalStudioTaskCheckpoint(db, run, plan, step, task);
  const settled = await settleStepFromTask(db, run, plan, step, task);
  return {
    runId: runRow.id,
    outcome: settled === 'settled' ? 'dispatched' : settled,
    stepId: step.id,
  };
}

/**
 * One bounded drain pass over checkpointed studio runs that still
 * hold non-terminal steps, oldest first. Per-run failures are
 * recorded as outcomes and never strand the other runs.
 */
export async function drainStudioSteps(
  db: SupabaseClient,
  runLimit = 3,
): Promise<StudioStepDrainSummary> {
  // Emergency stop (Dec 29, 2026): while the 'invicta' scope (or
  // 'global') is stopped, the drain starts NO new step. A step
  // already executing inside an earlier pass finishes its current
  // bounded operation; queued runs stay queued — never failed,
  // never settled by the stop — and resume on the first pass
  // after release. An unreadable control also holds the drain
  // (fail-closed, mirroring the job gate's posture).
  const stop = await readExecutionStop(db, 'invicta');
  if (stop.stopped || stop.readFailed) {
    console.warn(
      stop.readFailed
        ? 'STUDIO_STEP_DRAIN_HELD: execution control unreadable'
        : `STUDIO_STEP_DRAIN_HELD: execution stopped (scope=${stop.scope ?? 'unknown'})`,
    );
    return { runsExamined: 0, outcomes: [] };
  }
  // Selection lives in SQL (select_studio_drain_runs_v1, migration
  // 20261225230000), beside the admit/claim RPCs that write and consume
  // these runs. The previous PostgREST jsonb-expression filters —
  // .in('context->>invicta_execution_kind', ...) for the Invicta lane
  // and .not('context->>plan_id', 'is', null) for candidates — never
  // surfaced admitted runs in production: on Dec 25, 2026 a workspace
  // inspection sat at 'planning' with a 'pending' step across ~17
  // five-minute ticks that reported no error, while the identical
  // predicates in SQL matched the run immediately and the claim RPC
  // succeeded on first call. One SQL definition for who writes a run
  // and who selects it means the two sides cannot silently disagree
  // again. The RPC returns the dedicated zero-cost Invicta lane first
  // (lane 0), then checkpoint candidates (lane 1), oldest first in
  // each lane, so an admitted customer check is never starved by
  // older stranded platform graphs.
  // Every customer lane drains unconditionally (Dec 27, 2026): the
  // candidate-lane safety switch was removed on the owner's order, so
  // candidate_patch is always among the drained kinds; each lane's own
  // admission and execution checks (entitlement, credits, workspace
  // ownership) remain the gates.
  const kinds = ['workspace_inspection', 'candidate_patch', 'general_job', 'browser_job', 'platform_job'];
  const { data: queued, error } = await db.rpc('select_studio_drain_runs_v1', {
    p_kinds: kinds,
    p_candidate_limit: 50,
    // Five, not one (Dec 25, 2026): with a limit of one, the oldest
    // inspection consumed the lane's only slot on every pass — while
    // its claim lease was live the claim RPC returned null
    // ('already_claimed'), and once its worker died unsettled the
    // wedged run still stood first in line — so every inspection
    // admitted behind it starved indefinitely (the 22:43Z run wedged
    // at 'executing' past its expired lease and the 00:09Z inspection
    // behind it was never even selected). Claims are lease-fenced
    // inside the claim RPC and expired claims are re-claimed with
    // the expiry recorded (migration 20261225233000), so examining
    // several inspections per pass is safe and no single run can
    // starve the lane.
    p_inspection_limit: 5,
  });
  if (error) throw new Error(`STUDIO_STEP_DRAIN_FETCH_FAILED: ${error.message}`);
  const outcomes: StudioStepDrainOutcome[] = [];
  let examined = 0;
  for (const runRow of (queued ?? []) as Array<{
    id: string; user_id: string; organization_id: string | null;
    conversation_id: string | null;
    context: Record<string, unknown> | null; created_at: string;
  }>) {
    if (examined >= Math.max(1, runLimit)) break;
    // Only runs that actually hold a non-terminal step are work.
    const { data: open } = await db
      .from('studio_run_steps')
      .select('id')
      .eq('run_id', runRow.id)
      .in('status', ['pending', 'ready', 'running', 'verifying', 'blocked'])
      .limit(1);
    if (!open?.length) continue;
    examined += 1;
    // The lane runs in its own try: a customer worker settles its
    // ledger and then RETHROWS (runCustomerPlatformJob and its
    // siblings), so any hook placed downstream of the lane call in
    // the same try never runs for a failed job. On Dec 28, 2026
    // that is exactly what happened — six refunded platform jobs
    // posted no outcome message and their threads read "is running"
    // forever. The terminal-word hooks below therefore run after
    // the lane settles, whichever way it settled.
    let outcome: StudioStepDrainOutcome;
    let blockedCustomerRoute = false;
    try {
      if (runRow.context?.invicta_execution_kind === 'workspace_inspection') {
        outcome = await runInvictaWorkspaceInspection(db, runRow.id);
      } else if (runRow.context?.invicta_execution_kind==='candidate_patch' && customerCandidateEnabled(runRow.user_id)) {
        const {runCustomerCodingCandidate}=await import('@/lib/invicta/customer-candidate-store');
        await runCustomerCodingCandidate(db,runRow.id,runRow.user_id);
        outcome = {runId:runRow.id,outcome:'observed'};
      } else if (runRow.context?.invicta_execution_kind==='general_job') {
        // The general customer lane (Dec 26, 2026): admission is the
        // gate (access + credits + ready workspace, all atomic in the
        // admit RPC), so no feature flag stands here. The worker plans,
        // stages a branch in the customer's own repository and verifies
        // by readback; its own store fences the model dispatch and
        // settles failures truthfully (refund before the plan exists,
        // recorded failure after it).
        const {runCustomerGeneralJob}=await import('@/lib/invicta/customer-general-store');
        await runCustomerGeneralJob(db,runRow.id,runRow.user_id);
        outcome = {runId:runRow.id,outcome:'observed'};
      } else if (runRow.context?.invicta_execution_kind==='platform_job') {
        // The platform-workspace customer lane (Dec 27, 2026):
        // admission is the gate (access + credits, atomic in the
        // admit RPC) and NO workspace connection stands here — the
        // job runs in the Invicta-provided workspace for customers
        // who have not connected their own accounts. The worker
        // plans, writes the files into the job's own workspace
        // folder and verifies them by readback; its own store
        // settles failures truthfully (refund before the plan
        // exists, recorded failure after it).
        const {runCustomerPlatformJob}=await import('@/lib/invicta/customer-platform-store');
        await runCustomerPlatformJob(db,runRow.id,runRow.user_id);
        outcome = {runId:runRow.id,outcome:'observed'};
      } else if (runRow.context?.invicta_execution_kind==='browser_job') {
        // The browser customer lane (Dec 26, 2026): admission is the
        // gate (access + credits + a ready browser runtime, all atomic
        // in the admit RPC), so no feature flag stands here. The
        // worker opens an isolated browser session owned by the
        // customer, drives the canonical browser planner against the
        // bound browser.execute task, and settles through the lane's
        // transition RPC (verified completion from the task record,
        // refund only before a session is bound, recorded failure
        // after it). A pass may legitimately end 'continuing' — the
        // job stays 'executing' and the next pass resumes its
        // checkpoint.
        const {runCustomerBrowserJob}=await import('@/lib/invicta/customer-browser-store');
        await runCustomerBrowserJob(db,runRow.id,runRow.user_id);
        outcome = {runId:runRow.id,outcome:'observed'};
      } else {
        // Standalone Invicta receipts must never fall through to the platform
        // engineering tools/shared checkout, including historical submissions.
        const { data: invictaEvents, error: eventError } = await db.from('studio_run_events')
          .select('id').eq('run_id', runRow.id).eq('event_type', 'invicta.job.submitted').limit(1);
        if (eventError || invictaEvents?.length || runRow.context?.invicta_execution_kind) {
          outcome = { runId: runRow.id, outcome: 'error', detail: 'CUSTOMER_EXECUTOR_UNAVAILABLE' };
          blockedCustomerRoute = true;
        } else {
          outcome = await resumeStudioRun(db, runRow);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outcome = {
        runId: runRow.id,
        outcome: message === 'STUDIO_CHECKPOINT_STALE' ? 'checkpoint_stale'
          : message.includes('INFERENCE_IN_FLIGHT') ? 'still_running'
          : 'error',
        detail: message.slice(0, 300),
      };
    }
    outcomes.push(outcome);
    if (blockedCustomerRoute) {
      examined -= 1; // a blocked customer route must not starve platform jobs
      continue;
    }
    // Play job-finished notification (Play unblock, Dec 27, 2026):
    // after a customer lane runs, a run that just reached a terminal
    // state gets its push attempt. The notifier is idempotent via the
    // run's event ledger, bounded, and best-effort: it can never fail
    // or delay the drain's own verdict for the run.
    if (runRow.context?.invicta_execution_kind) {
      try {
        const { notifyInvictaPlayJobFinished } = await import('@/lib/invicta/play-notifications');
        await notifyInvictaPlayJobFinished(db, runRow.id);
      } catch { /* notification is supplementary; the run record is the truth */ }
      // The terminal word in the customer's own chat thread
      // (Dec 27, 2026): a settled customer job posts its outcome —
      // done, or failed with the reason and the credit settlement —
      // back into the conversation that directed it, once, fenced
      // by the run's own event ledger. Until this hook existed the
      // thread heard nothing after the submission receipt, so a
      // failed build sat in the customer's history unexplained.
      // Best-effort exactly like the notifier above — and, since the
      // Dec 28, 2026 silent-failure fix, OUTSIDE the lane's try, so
      // a worker that settles and rethrows still gets its word in.
      try {
        const { recordInvictaJobOutcomeMessage } = await import('@/lib/invicta/job-outcome');
        await recordInvictaJobOutcomeMessage(db, runRow.id, runRow.user_id);
      } catch { /* the outcome message is supplementary; the run record is the truth */ }
    }
  }
  // Terminal-word backstop (Dec 28, 2026): a customer run that
  // reached a terminal state without its outcome message — its
  // worker settled in a pass whose hook never ran, or it settled
  // before the hook existed — gets the word from a later pass
  // instead of silence forever. The hook is fenced by the run's
  // event ledger, so a run that already heard its word is never
  // posted twice; the sweep is bounded and best-effort, and plain
  // column filters only (the jsonb-expression filters this drain
  // retired on Dec 25, 2026 stay retired).
  try {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: heard } = await db.from('studio_run_events')
      .select('run_id')
      .eq('event_type', 'invicta.job.outcome_recorded')
      .gte('created_at', since)
      .limit(200);
    const heardIds = new Set((heard ?? []).map((e: { run_id: string }) => e.run_id));
    const { data: terminalRuns } = await db.from('studio_runs')
      .select('id, user_id, context')
      .in('status', ['completed', 'failed'])
      .gte('updated_at', since)
      .order('updated_at', { ascending: false })
      .limit(25);
    const { recordInvictaJobOutcomeMessage } = await import('@/lib/invicta/job-outcome');
    let swept = 0;
    for (const row of (terminalRuns ?? []) as Array<{
      id: string; user_id: string; context: Record<string, unknown> | null;
    }>) {
      if (swept >= 5) break;
      if (!row.context?.invicta_execution_kind || heardIds.has(row.id)) continue;
      swept += 1;
      await recordInvictaJobOutcomeMessage(db, row.id, row.user_id).catch(() => undefined);
    }
  } catch { /* the backstop is best-effort; the drain's own verdicts stand */ }
  return { runsExamined: examined, outcomes };
}

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Plan, PlanStep } from '@/lib/platform/planner';
import { checkpointRevisionForTask, parseOwnedCheckpointSnapshot } from './studio-checkpoint-snapshot';

export type CanonicalStudioRun = {
  id: string;
  stepIds: Map<string, string>;
  ownerId: string;
  tenantId: string | null;
  checkpointVersion: number;
  contentVersion: number | null;
  taskReceiptGuard?: Record<string, unknown>;
};

type EnsureRunInput = {
  actorId: string;
  conversationId?: string;
  organizationId?: string;
  courseId?: string;
  command: string;
  plan: Plan;
};

function statusForPlanStep(step: PlanStep) {
  if (step.status === 'done') return 'verified';
  if (step.status === 'failed') return 'failed';
  if (step.status === 'skipped') return 'skipped';
  if (step.status === 'running') return 'running';
  if (step.status === 'awaiting_approval') return 'blocked';
  return 'pending';
}

export async function ensureCanonicalStudioRun(
  db: SupabaseClient,
  input: EnsureRunInput,
): Promise<CanonicalStudioRun> {
  const { data, error } = await db.rpc('ensure_studio_plan_graph_v1', {
    p_run: {
      conversation_id: input.conversationId ?? null,
      user_id: input.actorId,
      organization_id: input.organizationId ?? null,
      course_id: input.courseId ?? null,
      command: input.command,
      goal: input.plan.goal,
      context: { plan_id: input.plan.id },
      idempotency_key: `plan:${input.plan.id}`,
    },
    p_steps: input.plan.steps.map(step => ({
      ordinal: step.order,
      name: step.title,
      specialist: step.runner ?? null,
      status: statusForPlanStep(step),
      required: step.status !== 'skipped',
      input: {
        plan_step_id: step.id,
        command: step.command,
        expected_output: step.expected_output ?? null,
        verification_rule: step.verification_rule ?? null,
      },
      output: step.output ? { legacy_output: step.output } : {},
      evidence: step.status === 'done' ? [{ source: 'legacy_plan_checkpoint' }] : [],
      max_attempts: step.max_attempts ?? 3,
    })),
    p_dependencies: input.plan.steps.flatMap(step => (step.depends_on ?? []).map(depends_on_key => ({
      step_key: step.id, depends_on_key,
    }))),
  });
  if (error) throw error;
  if (!data?.id || !data.steps || typeof data.steps !== 'object') {
    throw new Error('Original Studio graph could not be verified');
  }
  return {
    id: String(data.id),
    ownerId: input.actorId,
    tenantId: input.organizationId ?? null,
    checkpointVersion: Number(data.checkpoint_version ?? 0),
    contentVersion: null,
    stepIds: new Map(Object.entries(data.steps).map(([key, id]) => [key, String(id)])),
  };
}

export async function appendStudioRunEvent(
  db: SupabaseClient,
  runId: string,
  eventType: string,
  message: string,
  payload: Record<string, unknown> = {},
  stepId?: string,
  level: 'debug' | 'info' | 'warning' | 'error' = 'info',
) {
  const { error } = await db.from('studio_run_events').insert({
    run_id: runId,
    step_id: stepId ?? null,
    event_type: eventType,
    level,
    message,
    payload,
  });
  if (error) throw error;
}

export async function startCanonicalStudioStep(
  db: SupabaseClient,
  run: CanonicalStudioRun,
  planStep: PlanStep,
) {
  const stepId = run.stepIds.get(planStep.id);
  if (!stepId) throw new Error(`Canonical Studio step missing for ${planStep.id}`);
  const { data, error } = await db.rpc('claim_studio_run_step_atomic_v2', {
    p_run_id: run.id,
    p_step_id: stepId,
    p_user_id: run.ownerId,
    p_tenant_id: run.tenantId,
    p_expected_version: run.checkpointVersion,
  });
  if (error) throw error;
  if (data === null) return null;
  if (data?.step_id !== stepId || data.graph_revision !== run.checkpointVersion + 1)
    throw new Error('STUDIO_CHECKPOINT_STALE');
  run.checkpointVersion = data.graph_revision;
  return stepId;
}

async function notePlannerStepOutcome(
  db: SupabaseClient, run: CanonicalStudioRun, planStep: PlanStep,
  outcome: 'verified' | 'failed', note: Record<string, unknown>, task: Record<string, unknown>,
) {
  const stepId = run.stepIds.get(planStep.id);
  if (!stepId) throw new Error('Canonical Studio step missing');
  const { data: revision, error } = await db.rpc('note_studio_planner_step_outcome_v1', {
    p_run_id: run.id, p_step_id: stepId, p_user_id: run.ownerId,
    p_tenant_id: run.tenantId, p_expected_version: run.checkpointVersion,
    p_task_id: planStep.task_id ?? null, p_outcome: outcome, p_note: note,
    p_task_status: task.status ?? null, p_task_attempt: task.attempts ?? null,
    p_task_token: task.execution_token ?? null, p_task_updated_at: task.updated_at ?? null,
  });
  if (error) throw error;
  if (typeof revision !== 'number') throw new Error('STUDIO_CHECKPOINT_STALE');
  run.checkpointVersion = revision;
}

export async function verifyCanonicalStudioStep(
  db: SupabaseClient, run: CanonicalStudioRun, planStep: PlanStep, evidence: Record<string, unknown>, task: Record<string, unknown>,
) {
  await notePlannerStepOutcome(db, run, planStep, 'verified', evidence, task);
}

export async function failCanonicalStudioStep(
  db: SupabaseClient, run: CanonicalStudioRun, planStep: PlanStep, message: string, task: Record<string, unknown>,
) {
  await notePlannerStepOutcome(db, run, planStep, 'failed', { message }, task);
}

export async function syncCanonicalStudioRunCheckpoint(
  db: SupabaseClient,
  run: CanonicalStudioRun,
  plan: Plan,
  finalize = true,
) {
  const { data: nextVersion, error } = await db.rpc('project_studio_plan_checkpoint_v2', {
    p_run_id: run.id,
    p_user_id: run.ownerId,
    p_tenant_id: run.tenantId,
    p_expected_version: run.checkpointVersion,
    p_expected_content_revision: run.contentVersion,
    p_plan: plan,
    p_finalize: finalize,
    p_task_guard: run.taskReceiptGuard ?? null,
  });
  if (error) throw error;
  if (typeof nextVersion !== 'number' || nextVersion !== run.checkpointVersion + 1) {
    throw new Error('STUDIO_CHECKPOINT_STALE');
  }
  run.checkpointVersion = nextVersion;
  run.contentVersion = nextVersion;
}

export async function readOwnedStudioCheckpoint(
  db: SupabaseClient, planId: string, ownerId: string, tenantId: string | null,
) {
  const { data, error } = await db.rpc('load_studio_plan_checkpoint_v2', {
    p_user_id: ownerId, p_tenant_id: tenantId, p_plan_id: planId,
  });
  if (error) throw error;
  return parseOwnedCheckpointSnapshot(data);
}

export async function refreshCanonicalStudioTaskCheckpoint(
  db: SupabaseClient, run: CanonicalStudioRun, plan: Plan,
  step: PlanStep, task: Record<string, unknown>,
) {
  const snapshot = await readOwnedStudioCheckpoint(db, plan.id, run.ownerId, run.tenantId);
  if (!snapshot) throw new Error('STUDIO_CHECKPOINT_STALE');
  const revision = checkpointRevisionForTask(plan, run, snapshot, step, task);
  if (revision < run.checkpointVersion) throw new Error('STUDIO_CHECKPOINT_STALE');
  run.checkpointVersion = revision;
  run.taskReceiptGuard = {
    id: task.id,
    status: task.status,
    attempts: task.attempts,
    execution_token: task.execution_token,
    updated_at: task.updated_at,
  };
}

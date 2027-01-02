import type { SupabaseClient } from '@supabase/supabase-js';
import { isOwnEngineManagedTask } from '@/lib/devstudio/own-engine/studio-timeout-policy.mjs';
import { approvalReason, detectRiskTags, requiresApproval } from './risk';
import { newTraceId, writeDevAuditLog } from './audit';
import { ensureOriginalStudioTaskAudit } from './original-task-audit.mjs';
import { engineeringRequestKey } from '@/lib/ai/tools/engineering-request-key.mjs';
import { RETIRED_OPENHANDS_TOOL, type CreateTaskInput, type TaskPlanStep } from './types';
import { executeAICommand } from '@/lib/ai/runtime/command-executor';
import { canAgentUseTool, getAITool, type AIAgentId, type AIToolDefinition } from '@/lib/ai/tools/registry';
import { PARIS_SURFACE_SLUGS, parisCapabilityRole, type ParisCapabilityRole } from '@/lib/ai/paris-identity';
import { planAIToolFromCommand } from '@/lib/ai/tools/planner';
import { isUnregisteredInvoiceExecution } from '@/lib/ai/command-intent';
import { reconcileStudioRunFromTask } from '@/lib/devstudio/studio-run-reconciler';
import { isProviderConfirmationSnapshot } from '@/lib/devstudio/own-engine/provider-confirmation.mjs';
import { evaluateCorrectiveRepairAutoApproval } from '@/lib/devstudio/paris-auto-approval.mjs';
import { commandFromTask, verifyProducedOutput } from '@/lib/ai/runtime/zora-verification.mjs';
import {
  evaluateCompletionEvidence,
  evaluateRepairCompletion,
  evaluateRunProducedEvidence,
  isProductionChangeTask,
  linkedRepairId,
} from '@/lib/ai/runtime/completion-evidence.mjs';
import { certifiedRepairSha } from '@/lib/ai/runtime/repair-certification.server.mjs';

export type TaskExecutionRuntimeContext = {
  actorRoles: readonly string[];
  tenantId?: string | null;
  requestHeaders?: Headers | Record<string, string | null | undefined>;
  adminOrigin?: string;
  appOrigin?: string;
  approvalGranted?: boolean;
  expectedRetryAttempt?: number;
};

async function reconcileTaskProjection(db: SupabaseClient, taskId: string) {
  const { data, error } = await db
    .from('ai_tasks')
    .select(
      'id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message',
    )
    .eq('id', taskId)
    .single();
  if (error || !data) throw new Error(error?.message ?? 'Task projection could not be loaded');
  await reconcileStudioRunFromTask(db, data);
}

function buildPlan(command: string): TaskPlanStep[] {
  return [
    { name: 'Resolve command', action_type: 'resolve', input_json: { command } },
    { name: 'Execute authorized action', action_type: 'execute', input_json: { command } },
    { name: 'Record verified outcome', action_type: 'record', input_json: { command } },
  ];
}

function normalizePriority(value?: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'medium';
  if (value >= 75 || value >= 4) return 'critical';
  if (value >= 50 || value === 3) return 'high';
  if (value >= 25 || value === 2) return 'medium';
  return 'low';
}

// Platform operator profiles run through the four owned capabilities. Their
// individual database identity still owns the task and its execution receipt.
const operatorCapabilities = new Map<string, ParisCapabilityRole>([
  ['ai-architect', 'LIZZY'],
  ['ai-business-operations-manager', 'LIZZY'],
  ['ai-compliance-assistant', 'ZORA'],
  ['ai-debugger', 'LIZZY'],
  ['ai-developer', 'LIZZY'],
  ['ai-devops-engineer', 'LIZZY'],
  ['ai-lms-builder', 'ELLIE'],
  ['ai-qa-tester', 'ZORA'],
  ['ai-website-manager', 'LIZZY'],
  ['ai-workflow-builder', 'LIZZY'],
]);

function compatibleStudioCapability(preferred: ParisCapabilityRole | undefined, tool: AIToolDefinition | null) {
  if (preferred && tool && !canAgentUseTool(tool, preferred) && canAgentUseTool(tool, 'PARIS')) return 'PARIS';
  return preferred;
}

function registeredCapability(slug?: string | null) {
  return parisCapabilityRole(slug) ?? operatorCapabilities.get(slug ?? '');
}

/**
 * The registry slug a task assignment resolves to inside this
 * (privileged engineering) runner. Only PARIS is surface-split: the
 * public guide row ('paris') is not the engineering identity, so a
 * PARIS assignment here resolves to the engineering orchestration
 * row. Every other slug resolves to itself.
 */
export function parisEngineeringSurfaceSlug(slug?: string | null): string | null | undefined {
  return slug === PARIS_SURFACE_SLUGS.publicGuide ? PARIS_SURFACE_SLUGS.engineering : slug;
}

function runtimeAgentForDevAgent(slug?: string | null, role?: string | null): AIAgentId {
  const canonicalRole = registeredCapability(slug);
  if (canonicalRole) return canonicalRole;
  const haystack = `${slug ?? ''} ${role ?? ''}`.toLowerCase();
  if (haystack.includes('paris') || haystack.includes('public_guide')) return 'PARIS';
  if (haystack.includes('ellie') || haystack.includes('curriculum')) return 'ELLIE';
  // ELLIS — the dedicated infrastructure/database engineer (adopted
  // spec §14, Jan 1, 2027): his registry role key is
  // infrastructure_engineering, which previously fell through to
  // the LIZZY fallback. Checked before the generic fallbacks so an
  // infrastructure identity never resolves to another lane.
  if (haystack.includes('ellis') || haystack.includes('infrastructure')) return 'ELLIS';
  if (haystack.includes('lizzy') || haystack.includes('platform_operations')) return 'LIZZY';
  if (haystack.includes('compliance') || haystack.includes('qa')) return 'ZORA';
  return 'LIZZY';
}



async function appendTaskLog(
  db: SupabaseClient,
  taskId: string,
  message: string,
  level: 'info' | 'warn' | 'error' = 'info',
  stepId?: string,
  tenantId?: string | null,
  userId?: string | null,
) {
  await db.from('ai_task_logs').insert({
    task_id: taskId,
    level,
    message,
    metadata: stepId ? { step_id: stepId } : {},
    tenant_id: tenantId ?? null,
    user_id: userId ?? null,
  });
}

async function createPendingApproval(
  db: SupabaseClient,
  taskId: string,
  requestedBy: string,
  reason: string,
  riskTags: string[],
  tenantId?: string | null,
) {
  const { data: existing } = await db
    .from('ai_approvals')
    .select('id')
    .eq('task_id', taskId)
    .eq('status', 'pending')
    .maybeSingle();
  if (existing?.id) return;
  await db.from('ai_approvals').insert({
    task_id: taskId,
    status: 'pending',
    requested_by: requestedBy,
    reason,
    risk_tags: riskTags,
    tenant_id: tenantId ?? null,
  });
}

/**
 * Wake the agent queue drain after a task insert (the event trigger,
 * lib/autopilot/agent-queue-trigger.ts): queued agent work runs when
 * it arrives instead of waiting for a schedule. Lazy import — the
 * drain runner imports recoverStaleAiTasks from this module, so a
 * static import would close a cycle. Fire-and-forget: creation never
 * waits on the drain and never fails because of it. The database
 * insert trigger (migration 20261213180000) is the guaranteed
 * wake-up behind every ai_tasks insert; this is the in-process fast
 * path for the app's own creations.
 */
function fireAgentQueueDrainAfterCreate(db: SupabaseClient): void {
  void (async () => {
    try {
      const { fireAgentQueueDrain } = await import('@/lib/autopilot/agent-queue-trigger');
      fireAgentQueueDrain(db);
    } catch (error) {
      console.error('[task-runner] agent queue trigger failed to fire after task create', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
}

export async function createAiTask(
  db: SupabaseClient,
  input: CreateTaskInput,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
) {
  // Plan metadata describes the overall goal, not this step's executable intent.
  // Keep it on the task record without letting it select another operational tool.
  const command = input.command?.trim() ||
    `${input.title} ${input.description ?? ''}`.trim();
  const executionMode = input.executionMode ?? 'automatic';
  const plannedTool = planAIToolFromCommand(command, {
    toolName: input.toolName,
    toolInput: input.toolInput,
  });
  // The retired OwnEngine tool is not in the registry, so the planner can
  // never resolve to it; fail closed anyway so no future registry change
  // can resurrect a provider execution path from a pinned tool name.
  if (plannedTool?.name === RETIRED_OPENHANDS_TOOL) {
    throw new Error('OWN_ENGINE_EXECUTION_RETIRED');
  }
  const tool = plannedTool ? getAITool(plannedTool.name) : null;
  const riskTags = Array.from(
    new Set([...detectRiskTags(command), ...(tool?.approvalRequired ? [`tool:${tool.name}`] : [])]),
  );
  // No approval can enable an unsupported invoice action. Run the canonical
  // executor to record its blocked outcome instead of offering a false approval.
  const needsApproval = !isUnregisteredInvoiceExecution(command) &&
    (requiresApproval(command) || Boolean(tool?.approvalRequired));
  const traceId = input.traceId ?? newTraceId();

  let agent: {
    id: string;
    slug?: string | null;
    name?: string | null;
    role?: string | null;
  } | null = null;
  const preferred = parisCapabilityRole(input.agentSlug);
  const boundRole = input.studioRunId && input.studioRunStepId
    ? compatibleStudioCapability(preferred, tool) : undefined;
  const agentSlug = boundRole?.toLowerCase() ?? input.agentSlug;
  if (agentSlug) {
    // PARIS persona split (Jan 2, 2027 — migration 20270102030000):
    // this runner is the privileged engineering execution system, so
    // a PARIS assignment here is the engineering_orchestration
    // surface and resolves to its own registry row ('paris-engineering'),
    // whose id is what the task is stamped with. The public guide
    // surface never creates ai_tasks and keeps resolving 'paris' in
    // its own runtime. While the engineering row is still in flight
    // (migration not yet applied), fall back to the 'paris' row so
    // task creation never breaks on registry timing.
    const surfaceSlug = parisEngineeringSurfaceSlug(agentSlug);
    let { data, error } = await db
      .from('ai_agents')
      .select('id, slug, name, role')
      .eq('slug', surfaceSlug)
      .maybeSingle();
    if ((error || !data) && surfaceSlug !== agentSlug) {
      ({ data, error } = await db
        .from('ai_agents')
        .select('id, slug, name, role')
        .eq('slug', agentSlug)
        .maybeSingle());
    }
    if (registeredCapability(agentSlug) && (error || !data)) {
      throw new Error(`Assigned PARIS role could not be loaded: ${agentSlug}`);
    }
    agent = data ?? null;
  }
  if (!agent) {
    const { data } = await db
      .from('ai_agents')
      .select('id, slug, name, role')
      .eq('slug', 'ai-developer')
      .maybeSingle();
    agent = data ?? null;
  }

  const runtimeAgent = runtimeAgentForDevAgent(agent?.slug, agent?.role);
  const plan = buildPlan(command);
  const taskInput = {
      title: input.title,
      description: input.description ?? null,
      command,
      status: needsApproval
        ? 'awaiting_approval'
        : executionMode === 'interactive'
          ? 'queued'
          : 'planning',
      priority: normalizePriority(input.priority),
      agent_id: agent?.id ?? null,
      agent_type: runtimeAgent,
      requested_by: input.requestedBy,
      created_by: input.requestedBy,
      user_id: input.requestedBy,
      tenant_id: runtime.tenantId ?? null,
      trace_id: traceId,
      correlation_id: traceId,
      conversation_id: input.conversationId ?? null,
      studio_run_id: input.studioRunId ?? null,
      studio_run_step_id: input.studioRunStepId ?? null,
      plan: plan,
      plan_json: { steps: plan },
      requires_approval: needsApproval,
      approval_status: needsApproval ? 'pending' : 'not_required',
      approval_reason: needsApproval
        ? approvalReason(riskTags) || `Human approval required for ${tool?.name ?? 'this action'}.`
        : null,
      risk_tags: riskTags,
      tool_name: plannedTool?.name ?? null,
      tool_input: plannedTool
        ? { ...plannedTool.input, __executionMode: executionMode }
        : { __executionMode: executionMode },
      started_at: executionMode === 'automatic' && !needsApproval ? new Date().toISOString() : null,
    };
  if (input.studioRunId && input.studioRunStepId && executionMode === 'automatic') {
    const { data: original, error: bindError } = await db.rpc('bind_original_studio_task_v1', {
      p_task: { ...taskInput, tool_input: { ...taskInput.tool_input, __studioBoundBeforeDispatch: true } },
      p_steps: plan,
    });
    if (bindError || !original) throw new Error(bindError?.message ?? 'Original task binding failed');
    await ensureOriginalStudioTaskAudit(db, original);
    fireAgentQueueDrainAfterCreate(db);
    // The caller persists the original ID and validates dispatch readiness.
    return original;
  }
  const { data: task, error } = await db.from('ai_tasks').insert(taskInput).select('*').single();

  if (error || !task) {
    throw new Error(error?.message ?? 'Failed to create task');
  }

  const stepRows = plan.map((step, index) => ({
    task_id: task.id,
    step_order: index,
    action: step.action_type,
    name: step.name,
    action_type: step.action_type,
    status: needsApproval ? 'awaiting_approval' : 'pending',
    input_json: step.input_json ?? {},
    tenant_id: runtime.tenantId ?? null,
    user_id: input.requestedBy,
  }));

  const { error: stepError } = await db.from('ai_task_steps').insert(stepRows);
  if (stepError) {
    await db
      .from('ai_tasks')
      .update({ status: 'failed', error_message: stepError.message })
      .eq('id', task.id);
    throw new Error(stepError.message);
  }

  if (needsApproval) {
    await createPendingApproval(
      db,
      task.id,
      input.requestedBy,
      approvalReason(riskTags) || `Human approval required for ${tool?.name ?? 'this action'}.`,
      riskTags,
      runtime.tenantId,
    );
    await appendTaskLog(
      db,
      task.id,
      `Task paused — approval required (${riskTags.join(', ') || tool?.name || 'protected action'})`,
      'warn',
      undefined,
      runtime.tenantId,
      input.requestedBy,
    );
  } else if (executionMode === 'automatic') {
    await runTaskExecution(db, task.id, input.requestedBy, runtime);
  } else {
    await appendTaskLog(
      db,
      task.id,
      'Interactive task queued for its dedicated execution runtime.',
      'info',
      undefined,
      runtime.tenantId,
      input.requestedBy,
    );
  }

  await writeDevAuditLog(db, {
    actorId: input.requestedBy,
    action: 'task.create',
    resourceType: 'ai_tasks',
    resourceId: task.id,
    traceId,
    metadata: {
      title: input.title,
      requires_approval: needsApproval,
      risk_tags: riskTags,
      planned_tool: plannedTool?.name ?? null,
    },
  });

  fireAgentQueueDrainAfterCreate(db);
  return task;
}

export async function runTaskExecution(
  db: SupabaseClient,
  taskId: string,
  actorId: string,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
): Promise<void> {
  const { data: task, error: lookupError } = await db.from('ai_tasks').select('*').eq('id', taskId).single();
  if (lookupError) throw lookupError;
  if (!task) throw new Error('Task not found');

  // Historical OwnEngine rows are preserved for the record but can never
  // execute again: the provider execution path is removed. Approval and
  // recovery disposition those rows; execution fails closed. The literal is
  // RETIRED_OPENHANDS_TOOL's value (see ./types): this pre-claim segment is
  // exercised in isolation by the worker audit harnesses, which supply only
  // its execution collaborators — the same reason approveTask below compares
  // against the literal.
  if (task.tool_name === 'openhands.execute') {
    throw new Error('OWN_ENGINE_EXECUTION_RETIRED');
  }

  if (task.status === 'awaiting_approval') {
    throw new Error('Task is awaiting approval');
  }

  const attempts = Number(task.attempts ?? 0);
  const isRetry = runtime.expectedRetryAttempt !== undefined;
  const retryTool = isRetry && task.tool_name ? getAITool(String(task.tool_name)) : null;
  if (isRetry
    ? task.status !== 'failed' || attempts !== runtime.expectedRetryAttempt || retryTool?.idempotent !== true
    : task.status !== 'planning') return;

  // Bounded retries (2026-12-08): the durable attempt counter has a
  // ceiling in the runner itself, not only in its callers. A retry that
  // would exceed the task's budget parks the task for a human —
  // status 'blocked', the attempt consumed so observers see the budget
  // advance — instead of looping execution. The recovery sweeper's
  // escalation ledger remains the cross-queue backstop.
  if (isRetry) {
    const ceiling =
      Number.isFinite(Number(task.max_attempts)) && Number(task.max_attempts) > 0
        ? Number(task.max_attempts)
        : 3;
    if (attempts >= ceiling) {
      const { data: parked } = await db
        .from('ai_tasks')
        .update({
          status: 'blocked',
          attempts: attempts + 1,
          error_message: `Task retry budget exhausted (${attempts}/${ceiling} attempts); parked for human review instead of retrying.`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', taskId)
        .eq('status', 'failed')
        .eq('attempts', attempts)
        .select('id')
        .maybeSingle();
      if (parked) {
        await appendTaskLog(
          db,
          taskId,
          `Retry budget exhausted (${attempts}/${ceiling}); task parked for human review.`,
          'warn',
          undefined,
          runtime.tenantId ?? task.tenant_id,
          actorId,
        );
        await reconcileTaskProjection(db, taskId);
      }
      return;
    }
  }

  // Resume can find a bound row whose original creation response or audit write
  // was interrupted. Ensure its durable audit before it can claim execution.
  if (task.tool_input?.__studioBoundBeforeDispatch === true) {
    await ensureOriginalStudioTaskAudit(db, task);
  }

  const startedAt = new Date().toISOString();
  const executionToken = crypto.randomUUID();
  const claim = db.from('ai_tasks').update({
    status: 'running',
    started_at: startedAt,
    completed_at: null,
    updated_at: startedAt,
    attempts: attempts + 1,
    execution_token: executionToken,
    dispatch_recovery: null,
    dispatch_recovery_checked_at: null,
  }).eq('id', taskId).eq('status', task.status);
  const { data: claimed, error: claimError } = await (
    task.attempts == null ? claim.is('attempts', null) : claim.eq('attempts', task.attempts)
  ).select('id').maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return;

  const activeAttempt = attempts + 1;
  const writeTask = async (patch: Record<string, unknown>) => {
    const { data, error } = await db.from('ai_tasks').update(patch)
      .eq('id', taskId).eq('status', 'running').eq('attempts', activeAttempt)
      .eq('started_at', startedAt).eq('execution_token', executionToken).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('STUDIO_DISPATCH_FENCE_LOST');
  };
  const writeStep = async (stepId: string, patch: Record<string, unknown>) => {
    const { data, error } = await db.rpc('write_studio_attempt_step_v1', {
      p_task_id: taskId, p_step_id: stepId, p_attempt: activeAttempt,
      p_started_at: startedAt, p_execution_token: executionToken, p_patch: patch,
    });
    if (error) throw error;
    if (data !== true) throw new Error('STUDIO_DISPATCH_FENCE_LOST');
  };


  const { data: agentRecord } = task.agent_id
    ? await db
        .from('ai_agents')
        .select('id, slug, name, role')
        .eq('id', task.agent_id)
        .maybeSingle()
    : { data: null };
  const runtimeAgent =
    (task.agent_type as AIAgentId | null) ??
    runtimeAgentForDevAgent(agentRecord?.slug, agentRecord?.role);
  // Historical operator profiles and unassigned infrastructure jobs retain the
  // combined runtime. A registered core operator can dispatch as its own role.
  const storedCapability = parisCapabilityRole(agentRecord?.slug);
  const assignedCapability = storedCapability === runtimeAgent ? storedCapability : undefined;
  const command = commandFromTask(task as Record<string, any>);
  const adminOrigin =
    runtime.adminOrigin ??
    process.env.NEXT_PUBLIC_ADMIN_URL ??
    'https://admin.elevateforhumanity.org';
  const appOrigin = runtime.appOrigin ?? process.env.NEXT_PUBLIC_APP_URL ?? adminOrigin;

  // The execution lease lives on ai_tasks, not the cached agent status. A
  // worker ending or losing its lease cannot infer that another run is idle.
  // The existing workload sweep reconciles persistent agent status.

  const { data: steps } = await db
    .from('ai_task_steps')
    .select('*')
    .eq('task_id', taskId)
    .order('step_order', { ascending: true });

  const resolveStep = (steps ?? []).find(
    (step: any) => step.action_type === 'resolve' || step.action === 'resolve',
  );
  const executeStep = (steps ?? []).find(
    (step: any) => step.action_type === 'execute' || step.action === 'execute',
  );
  const recordStep = (steps ?? []).find(
    (step: any) => step.action_type === 'record' || step.action === 'record',
  );

  const plannedTool = planAIToolFromCommand(command, {
    toolName: task.tool_name ?? undefined,
    toolInput: task.tool_input ?? undefined,
  });

  // Existing durable steps may predate compatible binding at creation. The
  // registered executor still enforces actor role, tenant and confirmation.
  const studioCapability = task.studio_run_id && task.studio_run_step_id && plannedTool
    ? compatibleStudioCapability(assignedCapability, getAITool(plannedTool.name)) : assignedCapability;

  const hasOwnedDispatch = plannedTool?.name === 'studio.engineering.execute' &&
    task.tool_input?.__studioBoundBeforeDispatch === true;
  const holdUnknownReceipt = async () => {
    // Never erase a matching receipt that the expiry observer linked while
    // this request was waiting for the provider's original response.
    const { error } = await db.from('ai_tasks').update({
      dispatch_recovery: { state: 'awaiting_original_receipt', attempt: activeAttempt },
    }).eq('id', taskId).eq('status', 'running').eq('attempts', activeAttempt)
      .eq('started_at', startedAt).eq('execution_token', executionToken)
      .is('dispatch_recovery', null).select('id').maybeSingle();
    if (error) throw error;
  };

  if (resolveStep) {
    await writeStep(resolveStep.id, {
        status: 'completed',
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        output: plannedTool
          ? `Resolved registered tool ${plannedTool.name}`
          : 'Resolved advisory AI task',
        output_json: plannedTool
          ? { tool: plannedTool.name, input: plannedTool.input }
          : { mode: 'advisory' },
      });
    await appendTaskLog(
      db,
      taskId,
      plannedTool
        ? `Resolved registered tool: ${plannedTool.name}`
        : 'No registered operational tool matched; using advisory AI runtime.',
      'info',
      resolveStep.id,
      runtime.tenantId ?? task.tenant_id,
      actorId,
    );
  }

  if (executeStep) {
    await writeStep(executeStep.id, { status: 'running', started_at: new Date().toISOString() });
    await appendTaskLog(
      db,
      taskId,
      'Executing through canonical AI runtime',
      'info',
      executeStep.id,
      runtime.tenantId ?? task.tenant_id,
      actorId,
    );
  }

  try {
    const result = await executeAICommand(command, {
      agent: runtimeAgent,
      agentLabel: agentRecord?.name ?? runtimeAgent,
      agentRole: agentRecord?.role ?? 'Dev Studio operator',
      actorId,
      actorRoles: runtime.actorRoles,
      tenantId: runtime.tenantId ?? task.tenant_id ?? null,
      correlationId: task.trace_id ?? task.correlation_id ?? taskId,
      requestHeaders: runtime.requestHeaders,
      adminOrigin,
      appOrigin,
      idempotencyKey: `devstudio:${taskId}:${plannedTool?.name ?? 'advisory'}`,
      approvalGranted: runtime.approvalGranted === true,
      commandContext: {
        toolName: task.tool_name ?? undefined,
        toolInput: {
          ...((task.tool_input && typeof task.tool_input === 'object') ? task.tool_input : {}),
          studioRunId: task.studio_run_id ?? undefined,
          studioRunStepId: task.studio_run_step_id ?? undefined,
        },
      },
    }, studioCapability);

    if (result.status === 'approval_required') {
      const riskTags = Array.from(
        new Set([...(task.risk_tags ?? []), `tool:${result.tool ?? 'protected'}`]),
      );
      if (executeStep) {
        await writeStep(executeStep.id, {
            status: 'awaiting_approval',
            output: result.message,
            output_json: {
              ok: false,
              status: result.status,
              tool: result.tool,
              required_confirmation: result.requiredConfirmation,
            },
          });
      }
      await writeTask({
          status: 'awaiting_approval',
          requires_approval: true,
          approval_status: 'pending',
          approval_reason: result.requiredConfirmation
            ? `Human approval required. Protected confirmation: ${result.requiredConfirmation}`
            : result.message,
          risk_tags: riskTags,
          tool_name: result.tool ?? task.tool_name,
          updated_at: new Date().toISOString(),
        });
      await createPendingApproval(
        db,
        taskId,
        actorId,
        result.requiredConfirmation
          ? `Human approval required for ${result.tool}.`
          : result.message,
        riskTags,
        runtime.tenantId ?? task.tenant_id,
      );

      await appendTaskLog(
        db,
        taskId,
        `Execution paused for human approval: ${result.tool ?? 'protected action'}`,
        'warn',
        executeStep?.id,
        runtime.tenantId ?? task.tenant_id,
        actorId,
      );
      await reconcileTaskProjection(db, taskId);
      return;
    }

    if (!result.ok) {
      // Only an explicit pre-dispatch rejection proves that no external
      // provider could have accepted this attempt. Keep ambiguous outcomes
      // under the original receipt fence, even for an HTTP 4xx/5xx result.
      if (hasOwnedDispatch && result.dispatchDisposition !== 'rejected_before_dispatch') {
        await holdUnknownReceipt();
        return;
      }
      if (executeStep) {
        await writeStep(executeStep.id, {
            status: 'failed',
            completed_at: new Date().toISOString(),
            error_message: result.message,
            output: result.message,
            output_json: {
              ok: false,
              status: result.status,
              tool: result.tool ?? null,
              payload: result.payload ?? null,
            },
          });
      }
      if (recordStep)
        await writeStep(recordStep.id, { status: 'skipped' });
      await writeTask({
          status: 'failed',
          error_message: result.message,
          result_json: {
            ok: false,
            executed: result.executed,
            status: result.status,
            tool: result.tool ?? null,
            trace_id: result.traceId ?? null,
          },
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      // A failed task is task state, not agent health. Return the worker to
      // idle so future repair work can still be assigned.

      await appendTaskLog(
        db,
        taskId,
        `Task failed: ${result.message}`,
        'error',
        executeStep?.id,
        runtime.tenantId ?? task.tenant_id,
        actorId,
      );
      await reconcileTaskProjection(db, taskId);
      return;
    }

    if (result.status === 'running') {
      if (executeStep) {
        await writeStep(executeStep.id, {
            status: 'running',
            output: result.message,
            output_json: {
              ok: true,
              executed: result.executed,
              status: result.status,
              tool: result.tool ?? null,
              payload: result.payload ?? null,
              trace_id: result.traceId ?? null,
            },
          });
      }
      await writeTask({
          status: 'running',
          result_json: {
            ok: true,
            executed: result.executed,
            status: 'running',
            message: result.message,
            tool: result.tool ?? null,
            payload: result.payload ?? null,
            trace_id: result.traceId ?? null,
          },
          tool_output: result.payload ?? null,
          updated_at: new Date().toISOString(),
        });

      await appendTaskLog(
        db,
        taskId,
        'External tool accepted the task; canonical task remains running until status verification completes.',
        'info',
        executeStep?.id,
        runtime.tenantId ?? task.tenant_id,
        actorId,
      );
      await reconcileTaskProjection(db, taskId);
      return;
    }

    if (executeStep) {
      await writeStep(executeStep.id, {
          status: 'completed',
          completed_at: new Date().toISOString(),
          output: result.message,
          output_json: {
            ok: true,
            executed: result.executed,
            status: result.status,
            tool: result.tool ?? null,
            provider: result.provider ?? null,
            payload: result.payload ?? null,
            trace_id: result.traceId ?? null,
          },
        });
    }

    // ZORA — independent verification, recorded in parallel (Item 4,
    // 2026-12-07, decoupled by Elizabeth's NO-BOTTLENECK rule,
    // 2026-12-08). The owner's role split: Lizzy produces, Zora
    // verifies. Zora still verifies work product: when a LIZZY task
    // produced a real output artifact, her signed verdict is computed
    // here and recorded on the task record (see zoraTaskFinality) as a
    // QA signal — a rejection flags the completion for rework. But no
    // agent's work blocks on another agent's verdict: the task
    // completes on its own evidence whether Zora verified, rejected,
    // or could not sign at all, and a plain tool dispatch that
    // produced no artifact has nothing for her to verify and completes
    // entirely on its own. The agents work all together; none is a
    // dependency of another.
    let zoraVerification: unknown = null;
    if (runtimeAgent === 'LIZZY') {
      const producedOutput = result.payload ?? (result.executed ? null : result.message ?? null);
      const artifactPresent = typeof producedOutput === 'string'
        ? producedOutput.trim().length > 0
        : Array.isArray(producedOutput)
          ? producedOutput.length > 0
          : producedOutput !== null && typeof producedOutput === 'object' &&
            Object.keys(producedOutput).length > 0;
      if (artifactPresent) {
        const { getSecret } = await import('@/lib/secrets');
        const zoraSecret = (await getSecret('ZORA_VERIFICATION_SECRET').catch(() => undefined))?.trim();
        if (!zoraSecret) {
          // ZORA alarm: never skip verification silently again.
          const { checkZoraSecret } = await import('@/lib/ai/zora-alarm');
          await checkZoraSecret(db as never).catch(() => undefined);
          await appendTaskLog(
            db,
            taskId,
            'ZORA_VERIFICATION_SECRET_MISSING: ZORA compliance verdict skipped because the signing secret is not provisioned. Alarm recorded.',
            'warn',
            recordStep?.id,
            runtime.tenantId ?? task.tenant_id,
            actorId,
          );
        }
        if (zoraSecret) {
          const verdict = verifyProducedOutput({
            taskId,
            goal: command,
            output: producedOutput,
            secret: zoraSecret,
          });
          zoraVerification = verdict;
          if (verdict.verdict !== 'verified') {
            await appendTaskLog(
              db,
              taskId,
              `Zora verification flagged this output for rework (ZORA_VERIFICATION_REJECTED: ${verdict.reasons.join(', ')}). The task still completes on its own evidence; the verdict is recorded for QA follow-up.`,
              'warn',
              recordStep?.id,
              runtime.tenantId ?? task.tenant_id,
              actorId,
            );
          }
        }
      }
    }

    if (recordStep) {
      await writeStep(recordStep.id, {
          status: 'completed',
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
          output: 'Verified task outcome persisted',
          output_json: { persisted: true, executed: result.executed, tool: result.tool ?? null },
        });
    }

    // COMPLETION EVIDENCE GATE (Elizabeth, 2026-12-08 — completion is
    // enforced in code, not by instructions): a task linked to a Paris
    // repair may only be written 'completed' when the repair's record
    // carries the full production evidence — source commit, merging
    // PR, green exact-commit CI, production serving that commit, and
    // a passing live verification. Without it, the executor's success
    // is recorded WITH the refusal and the task stays 'running': the
    // repair monitor's terminal loop completes it once the repair
    // certifies, and the refusal list is machine-readable on the
    // record. Tasks with no repair linkage make no verifiable
    // production claim and complete on executor evidence as before.
    let completionEvidence: Record<string, unknown> | null = null;
    const payloadRepairId =
      result.payload && typeof result.payload === 'object' &&
      typeof (result.payload as { repairId?: unknown }).repairId === 'string'
        ? (result.payload as { repairId: string }).repairId
        : null;
    if (isProductionChangeTask(task) || payloadRepairId) {
      const repairId = linkedRepairId(task) ?? payloadRepairId;
      let gate = evaluateCompletionEvidence({});
      if (repairId) {
        const { data: repair } = await db
          .from('paris_code_repairs')
          .select('id,status,release_sha,candidate,verification,source_job_id')
          .eq('id', repairId)
          .maybeSingle();
        const accepted = repair?.status === 'verified' ? certifiedRepairSha(repair) : null;
        if (repair && accepted) {
          gate = evaluateRepairCompletion(repair, repair.verification ?? {}, accepted);
        }
      }
      if (!gate.complete) {
        await writeTask({
          result_json: {
            ok: true,
            executed: result.executed,
            status: result.status,
            message: result.message,
            tool: result.tool ?? null,
            provider: result.provider ?? null,
            trace_id: result.traceId ?? null,
            completionBlocked: gate.missing,
            completionEvidence: gate.evidence,
          },
          tool_output: result.payload ?? null,
          updated_at: new Date().toISOString(),
        });
        await appendTaskLog(
          db,
          taskId,
          `Completion withheld by the evidence gate — production evidence missing: ${gate.missing.join(', ')}. The task stays running until the linked repair certifies.`,
          'warn',
          recordStep?.id,
          runtime.tenantId ?? task.tenant_id,
          actorId,
        );
        await reconcileTaskProjection(db, taskId);
        return;
      }
      completionEvidence = gate.evidence as Record<string, unknown>;
    }

    // RUN-PRODUCED EVIDENCE GATE (2026-12-10): an engineering executor
    // run that is NOT linked to a repair used to complete its task on
    // its own synchronous success report — no repository change needed
    // to exist. That hole is closed: a studio.engineering.execute run
    // may only complete when the payload the run itself produced
    // carries its working-branch head commit (different from its base),
    // the files it changed, and commit receipts whose head is that
    // branch commit. Without them the success is recorded WITH the
    // refusal and the task stays 'running', exactly like the repair
    // gate above. Runs that report 'running'/'accepted' never reach
    // this point; they complete later through the repair monitor.
    let runEvidence: Record<string, unknown> | null = null;
    if (!completionEvidence &&
        (plannedTool?.name === 'studio.engineering.execute' || result.tool === 'studio.engineering.execute')) {
      const runGate = evaluateRunProducedEvidence(result.payload);
      if (!runGate.complete) {
        await writeTask({
          result_json: {
            ok: true,
            executed: result.executed,
            status: result.status,
            message: result.message,
            tool: result.tool ?? null,
            provider: result.provider ?? null,
            trace_id: result.traceId ?? null,
            completionBlocked: runGate.missing,
            runEvidence: runGate.evidence,
          },
          tool_output: result.payload ?? null,
          updated_at: new Date().toISOString(),
        });
        await appendTaskLog(
          db,
          taskId,
          `Completion withheld by the run-evidence gate — the executor run produced no verifiable repository change: ${runGate.missing.join(', ')}. The task stays running.`,
          'warn',
          recordStep?.id,
          runtime.tenantId ?? task.tenant_id,
          actorId,
        );
        await reconcileTaskProjection(db, taskId);
        return;
      }
      runEvidence = runGate.evidence as Record<string, unknown>;
    }

    const summary =
      `${result.executed ? 'Executed' : 'Completed advisory task'} "${task.title}" at ${new Date().toISOString()}. ${result.message}`.slice(
        0,
        12_000,
      );
    await db.from('ai_memory').insert({
      scope: 'task',
      task_id: taskId,
      agent_id: task.agent_id,
      category: 'task_result',
      key: `task:${taskId}:summary`,
      value: summary,
      content: summary,
      metadata: {
        trace_id: task.trace_id,
        tool: result.tool ?? null,
        executed: result.executed,
      },
      tenant_id: runtime.tenantId ?? task.tenant_id ?? null,
      user_id: actorId,
      updated_at: new Date().toISOString(),
    });

    await writeTask({
        status: 'completed',
        completed_at: new Date().toISOString(),
        result: {
          ok: true,
          executed: result.executed,
          message: result.message,
          tool: result.tool ?? null,
        },
        result_json: {
          ok: true,
          executed: result.executed,
          status: result.status,
          message: result.message,
          tool: result.tool ?? null,
          provider: result.provider ?? null,
          assigned_role: studioCapability ?? null,
          operator_slug: agentRecord?.slug ?? null,
          ...(result.toolRun ? { tool_run: result.toolRun } : {}),
          trace_id: result.traceId ?? null,
          ...(zoraVerification ? { zoraVerification } : {}),
          ...(completionEvidence ? { completionEvidence, completionBlocked: [] } : {}),
          ...(runEvidence ? { runEvidence, completionBlocked: [] } : {}),
        },
        tool_output: result.payload ?? null,
        approval_status: runtime.approvalGranted ? 'approved' : task.approval_status,
        updated_at: new Date().toISOString(),
      });

    await appendTaskLog(
      db,
      taskId,
      'Task completed through canonical AI runtime',
      'info',
      undefined,
      runtime.tenantId ?? task.tenant_id,
      actorId,
    );

    await reconcileTaskProjection(db, taskId);

    await writeDevAuditLog(db, {
      actorId,
      action: 'task.complete',
      resourceType: 'ai_tasks',
      resourceId: taskId,
      traceId: task.trace_id,
      metadata: {
        executed: result.executed,
        tool: result.tool ?? null,
        provider: result.provider ?? null,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'STUDIO_DISPATCH_FENCE_LOST') return;
    const capabilityBlocked =
      /PAID_INFERENCE_AUTHORIZATION_REQUIRED|API[_\s-]?(?:KEY|TOKEN).*(?:MISSING|NOT CONFIGURED|REQUIRED)|NO CREDENTIALS|CAPABILITY.*NOT CONNECTED/i.test(
        message,
      );
    if (hasOwnedDispatch && !capabilityBlocked) {
      try { await holdUnknownReceipt(); }
      catch (holdError) {
        if (!(holdError instanceof Error && holdError.message === 'STUDIO_DISPATCH_FENCE_LOST')) throw holdError;
      }
      return;
    }
    // Keep the authorization gate intact, but present an actionable dashboard
    // message instead of leaking an internal provider error code.
    const displayMessage = /PAID_INFERENCE_AUTHORIZATION_REQUIRED/.test(message)
      ? 'AI task requires an approved paid-inference request. Review the AI authorization and budget settings before retrying; no provider call was authorized.'
      : message;
    const terminalStatus = capabilityBlocked ? 'blocked' : 'failed';
    if (executeStep) {
      await writeStep(executeStep.id, {
          status: terminalStatus,
          completed_at: capabilityBlocked ? null : new Date().toISOString(),
          error_message: displayMessage,
          output: displayMessage,
        });
    }
    await writeTask({
        status: terminalStatus,
        error_message: displayMessage,
        completed_at: capabilityBlocked ? null : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

    await appendTaskLog(
      db,
      taskId,
      capabilityBlocked
        ? `Task blocked because its required capability is unavailable: ${displayMessage}`
        : `Task execution error: ${displayMessage}`,
      capabilityBlocked ? 'warn' : 'error',
      executeStep?.id,
      runtime.tenantId ?? task.tenant_id,
      actorId,
    );
    await reconcileTaskProjection(db, taskId);
    if (!capabilityBlocked) throw error;
  }
}

export type TaskApprovalOutcome =
  | { mode: 'queued' | 'planning'; autoApproval: null }
  | {
      mode: 'auto_approved';
      autoApproval: NonNullable<ReturnType<typeof evaluateCorrectiveRepairAutoApproval>>;
    };

export async function approveTask(
  db: SupabaseClient,
  taskId: string,
  reviewerId: string,
  runtime: TaskExecutionRuntimeContext = { actorRoles: [] },
): Promise<TaskApprovalOutcome> {
  const { data: task } = await db.from('ai_tasks').select('*').eq('id', taskId).single();
  if (!task) throw new Error('Task not found');

  // Legacy provider tasks retain their original receipts and pending decisions.
  // A Studio approval must not dispatch them through the owned runtime.
  if (task.tool_name === 'openhands.execute') {
    const isParisRepair = typeof task.correlation_id === 'string' &&
      task.correlation_id.startsWith('paris-repair:');
    if (task.user_id !== reviewerId || (isParisRepair && (
        (task.tenant_id ?? null) !== null ||
        task.status !== 'awaiting_approval' ||
        !isProviderConfirmationSnapshot(task) ||
        task.tool_input?.repository !== 'elevate-for-humanity/Elevate-lms' ||
        !/^studio\/[a-zA-Z0-9/_-]+$/.test(task.tool_input?.branch ?? '')
    ))) {
      throw new Error('OWN_ENGINE_APPROVAL_RECEIPT_OR_OWNER_MISMATCH');
    }
    // Owner policy (Elizabeth Greene, 2026-12-10): there is no human
    // approval step for a PARIS corrective repair. A repair whose only
    // pending approval is the provider-generated confirmation wait is
    // approved automatically, by policy, and the approval is recorded on
    // the task record with its evidence (the pending receipt resolved,
    // the task's approval fields settled, an audit entry written). The
    // retired provider is never dispatched and no generic executor runs
    // for these tasks; execution continues on the repair's own observe
    // path, which reads the approval resolved on this record.
    const autoApproval = isParisRepair ? evaluateCorrectiveRepairAutoApproval(task) : null;
    if (!autoApproval) {
      throw new Error('OWN_ENGINE_PROVIDER_RETIRED');
    }
    const { error: approvalError } = await db
      .from('ai_approvals')
      .update({
        status: 'approved',
        approved_by: reviewerId,
        decided_at: autoApproval.decidedAt,
        reviewed_by: reviewerId,
        reviewed_at: autoApproval.decidedAt,
      })
      .eq('task_id', taskId)
      .eq('status', 'pending');
    if (approvalError) throw new Error(approvalError.message);
    const { error: taskError } = await db
      .from('ai_tasks')
      .update({
        status: 'running',
        requires_approval: false,
        approval_status: 'approved',
        updated_at: autoApproval.decidedAt,
      })
      .eq('id', taskId)
      .eq('status', 'awaiting_approval')
      .eq('approval_status', 'pending');
    if (taskError) throw new Error(taskError.message);
    await appendTaskLog(
      db,
      taskId,
      `Corrective repair approved automatically by policy (${autoApproval.policy}); no human approval step applies to this repair.`,
      'info',
      undefined,
      runtime.tenantId ?? task.tenant_id,
      reviewerId,
    );
    await writeDevAuditLog(db, {
      actorId: reviewerId,
      action: 'task.approve.automatic',
      resourceType: 'ai_tasks',
      resourceId: taskId,
      traceId: task.trace_id ?? task.correlation_id,
      metadata: { autoApproval },
    });
    await reconcileTaskProjection(db, taskId);
    return { mode: 'auto_approved', autoApproval };
  }

  const { data: mode, error } = await db.rpc('approve_studio_task_atomic_v1', {
    p_task_id: taskId,
    p_reviewer_id: reviewerId,
  });
  if (error) throw new Error(error.message);
  if (mode !== 'queued' && mode !== 'planning') {
    throw new Error('STUDIO_TASK_APPROVAL_NOT_PENDING');
  }

  if (mode === 'planning') {
    await runTaskExecution(db, taskId, reviewerId, { ...runtime, approvalGranted: true });
  } else {
    await appendTaskLog(
      db,
      taskId,
      'Interactive task approved and queued for resume by its dedicated runtime.',
      'info',
      undefined,
      runtime.tenantId ?? task.tenant_id,
      reviewerId,
    );
    await reconcileTaskProjection(db, taskId);
  }
  return { mode, autoApproval: null };
}

export async function recoverStaleAiTasks(
  db: SupabaseClient,
  timeoutMinutes = 360,
): Promise<number> {
  const boundedTimeout = Number.isFinite(timeoutMinutes) ? Math.max(30, timeoutMinutes) : 360;
  const cutoff = new Date(Date.now() - boundedTimeout * 60_000).toISOString();
  const { data: bound, error: boundError } = await db.from('ai_tasks')
    .select('id,attempts,started_at,execution_token,user_id,tool_name')
    .eq('status', 'running')
    .eq('tool_input->>__studioBoundBeforeDispatch', 'true')
    .lt('started_at', cutoff)
    .order('dispatch_recovery_checked_at', { ascending: true, nullsFirst: true })
    .order('started_at', { ascending: true })
    .limit(50);
  if (boundError) throw new Error(`Unable to load expired original dispatches: ${boundError.message}`);
  let closedCount = 0;
  const expiryFailures: Error[] = [];
  for (const task of bound ?? []) {
    const fingerprint = task.tool_name === 'studio.engineering.execute' && task.user_id
      ? `studio-openhands:${task.user_id}:${engineeringRequestKey(task.user_id, `devstudio:${task.id}:${task.tool_name}`)}`
      : null;
    try {
      const { error: recordError } = await db.rpc('note_original_studio_dispatch_expiry_v1', {
        p_task_id: task.id, p_attempt: task.attempts, p_started_at: task.started_at,
        p_execution_token: task.execution_token, p_cutoff: cutoff, p_owned_repair_fingerprint: fingerprint,
      });
      if (recordError) throw recordError;
    } catch {
      // Leave the bound row untouched on error. One bad receipt must not
      // prevent the remaining owned dispatches or ordinary closures.
      expiryFailures.push(new Error(`Could not record dispatch expiry for task ${task.id}`));
    }
  }
  const notBound = 'tool_input->>__studioBoundBeforeDispatch.is.null,tool_input->>__studioBoundBeforeDispatch.neq.true';
  const { data: stale, error } = await db
    .from('ai_tasks')
    .select(
      'id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message,tenant_id,user_id,started_at,created_at,updated_at,attempts,execution_token,dispatch_recovery',
    )
    .eq('status', 'running')
    .or(notBound)
    .or('tool_name.is.null,tool_name.neq.openhands.execute')
    .or(`started_at.lt.${cutoff},and(started_at.is.null,created_at.lt.${cutoff})`)
    .or(`updated_at.is.null,updated_at.lt.${cutoff}`)
    .order('dispatch_recovery_checked_at', { ascending: true, nullsFirst: true })
    .order('started_at', { ascending: true })
    .limit(50);
  if (error) throw new Error(`Unable to load stale Studio tasks: ${error.message}`);

  // A dispatch acknowledgement is neither completion nor a failed execution.
  // Resolve it against its owning ledger, never against a status in tool_output.
  const isId = (value: unknown): value is string => typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
  const unverified = 'STUDIO_RECEIPT_UNVERIFIED: check the original dispatch and owner before any retry.';
  // null defers to the owner, a reason blocks an ambiguous dispatch,
  // undefined leaves an ordinary stale task to the existing timeout.
  async function reviewReceipt(task: NonNullable<typeof stale>[number]): Promise<string | null | undefined> {
    const receipt = task.tool_output;
    const repairId = receipt?.repairId ?? task.dispatch_recovery?.repair_id;
    if (task.tool_name === 'studio.engineering.execute' && repairId != null) {
      if (!task.user_id || !isId(repairId) ||
          (task.dispatch_recovery?.repair_id != null && task.dispatch_recovery.repair_id !== repairId)) {
        return unverified;
      }
      const repair = await db.from('paris_code_repairs').select('id,status,release_sha')
        .eq('id', repairId).eq('actor_id', task.user_id).maybeSingle();
      if (repair.error) throw repair.error;
      if (!repair.data || (repair.data.status === 'verified' && !repair.data.release_sha)) return unverified;
      // Only the PARIS monitor can settle a linked repair. Its production
      // certification gate remains mandatory even when a release SHA exists.
      return null;
    }
    if (task.tool_name === 'courses.generate' && receipt?.jobId != null) {
      const { jobId, buildId, courseId } = receipt;
      if (!task.user_id || !isId(jobId) || !isId(buildId) || !isId(courseId)) return unverified;
      const [job, build] = await Promise.all([
        db.from('ultimate_build_jobs').select('status').eq('id', jobId)
          .eq('build_id', buildId).eq('job_type', 'course_build')
          .eq('payload->>requestedBy', task.user_id).maybeSingle(),
        db.from('ultimate_course_builds').select('status,profile->ownerPaused')
          .eq('id', buildId).eq('course_id', courseId).maybeSingle(),
      ]);
      if (job.error || build.error) throw job.error ?? build.error;
      if (!job.data || !build.data) return unverified;
      if (build.data.ownerPaused === true ||
          ['blocked', 'archived', 'failed', 'cancelled', 'canceled'].includes(build.data.status)) {
        return 'STUDIO_COURSE_HELD: the linked build requires review before resuming.';
      }
      if (['queued', 'running'].includes(job.data.status)) return null;
      return job.data.status === 'completed'
        ? 'STUDIO_COURSE_ACCEPTANCE_REQUIRED: verify the course separately from its worker job.'
        : 'STUDIO_COURSE_JOB_STOPPED: inspect the original worker failure before retrying.';
    }
    return undefined;
  }

  for (const task of stale ?? []) {
    if (isOwnEngineManagedTask(task)) continue;
    if (task.updated_at && Date.parse(task.updated_at) >= Date.parse(cutoff)) continue;
    let review: string | null | undefined;
    try {
      review = await reviewReceipt(task);
    } catch {
      expiryFailures.push(new Error(`Could not verify dispatch receipt for task ${task.id}`));
      continue;
    }
    const checkedAt = new Date().toISOString();
    const held = typeof review === 'string';
    const reason = review ?? `Studio task exceeded the ${boundedTimeout}-minute runtime limit and was closed instead of remaining stuck.`;
    // Rotate live receipts behind unchecked tasks without reclaiming them.
    const close = db
      .from('ai_tasks')
      .update(review === null ? { dispatch_recovery_checked_at: checkedAt } : {
        status: held ? 'blocked' : 'failed',
        error_message: reason,
        completed_at: held ? null : checkedAt,
        updated_at: checkedAt,
      })
      .eq('id', task.id)
      .eq('status', 'running')
      .or(notBound)
      .or('tool_name.is.null,tool_name.neq.openhands.execute');
    const sameRevision = task.updated_at == null
      ? close.or('updated_at.is.null') : close.eq('updated_at', task.updated_at);
    const atSameStart = task.started_at == null ? sameRevision.is('started_at', null) : sameRevision.eq('started_at', task.started_at);
    const atSameAttempt = task.attempts == null ? atSameStart.is('attempts', null) : atSameStart.eq('attempts', task.attempts);
    const sameToken = task.execution_token == null ? atSameAttempt.is('execution_token', null) : atSameAttempt.eq('execution_token', task.execution_token);
    const { data: closed, error: closeError } = await sameToken.select(
        'id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message',
      )
      .maybeSingle();
    if (closeError) throw closeError;
    if (review === null) continue;
    if (!closed) continue;
    await reconcileStudioRunFromTask(db, closed);
    await appendTaskLog(
      db,
      task.id,
      reason,
      held ? 'warn' : 'error',
      undefined,
      task.tenant_id,
      task.user_id,
    );
    closedCount += 1;
  }
  if (expiryFailures.length) {
    throw new AggregateError(expiryFailures, `Dispatch expiry recording failed for ${expiryFailures.length} task(s); ${closedCount} ordinary task(s) closed`);
  }
  return closedCount;
}

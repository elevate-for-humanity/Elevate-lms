import { isUnregisteredInvoiceExecution, isUnregisteredLessonProgressExecution, prohibitsToolUse, requestsOperationalWrite } from '@/lib/ai/command-intent';
/**
 * POST /api/admin/dev-studio/plan
 *
 * Canonical high-level agent planner.
 *
 * Goal → planner → persisted ai_tasks → registered tool runtime → evaluator
 * → checkpoint in canonical ai_memory → approval/resume when required.
 */

import { NextRequest } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { hydrateProcessEnv } from '@/lib/secrets';
import { canExecuteStep, type Plan, type PlanStep } from '@/lib/platform/planner';
import { prepareMasterStudioPlan } from '@/lib/studio/master-runtime';
import { parisCapabilityRole } from '@/lib/ai/paris-identity';
import { emitEvent } from '@/lib/platform/events';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createAiTask, runTaskExecution } from '@/lib/devstudio/os/task-runner';
import { evaluateExecution } from '@/lib/platform/orchestration/evaluator';
import { hasOriginalDispatchProof, plannerTaskPhase } from '@/lib/platform/orchestration/planner-task-state';
import { loadSharedContext } from '@/lib/platform/orchestration/context-service';
import { getAITool } from '@/lib/ai/tools/registry';
import { getAdminUrl } from '@/lib/utils/siteUrl';
import { logger } from '@/lib/logger';
import {
  ensureCanonicalStudioRun,
  failCanonicalStudioStep,
  startCanonicalStudioStep,
  readOwnedStudioCheckpoint,
  refreshCanonicalStudioTaskCheckpoint,
  syncCanonicalStudioRunCheckpoint,
  verifyCanonicalStudioStep,
} from '@/lib/devstudio/studio-run';
import { restoreCheckpointGraph } from '@/lib/devstudio/studio-checkpoint-snapshot';
import { authorizeInvictaStudioJob } from '@/lib/invicta/job-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function enc(text: string, extra: Record<string, unknown> = {}) {
  return new TextEncoder().encode(`data: ${JSON.stringify({ text, ...extra })}\n\n`);
}
function done() {
  return new TextEncoder().encode('data: [DONE]\n\n');
}

const PASS = '\x1b[32m✓\x1b[0m';
const FAIL = '\x1b[31m✗\x1b[0m';
const RUN = '\x1b[33m⚙\x1b[0m';
const WAIT = '\x1b[36m⏸\x1b[0m';
const DIM = '\x1b[90m';
const RST = '\x1b[0m';

function parsePlan(value: unknown): Plan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Plan;
  if (!candidate.id || !candidate.goal || !Array.isArray(candidate.steps)) return null;
  return candidate;
}

async function persistPlan(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  plan: Plan,
  actorId: string,
  tenantId?: string,
) {
  const content = JSON.stringify(plan);
  const key = `plan:${plan.id}`;
  const payload = {
    scope: 'plan',
    key,
    content,
    value: content,
    metadata: {
      plan_id: plan.id,
      goal: plan.goal,
      status: plan.status,
      updated_by: actorId,
    },
    tenant_id: tenantId ?? null,
    user_id: actorId,
    updated_at: new Date().toISOString(),
  };

  // Bootstrap is insert-only. Every subsequent checkpoint is versioned.
  const { error } = await db.from('ai_memory').insert(payload);
  if (error) throw error;
}

async function loadPlan(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  planId: string,
  actorId: string,
  tenantId?: string,
) {
  const snapshot = await readOwnedStudioCheckpoint(db, planId, actorId, tenantId ?? null);
  if (!snapshot?.content) return null;
  try {
    const plan = parsePlan(JSON.parse(snapshot.content));
    return plan?.id === planId ? { plan, snapshot } : null;
  } catch {
    return null;
  }
}

async function currentTask(db: Awaited<ReturnType<typeof requireAdminClient>>, taskId: string, actorId: string) {
  const { data, error } = await db
    .from('ai_tasks')
    .select(
      'id,status,attempts,result,result_json,tool_output,error_message,approval_reason,approval_status,tool_name,requires_approval,tool_input,dispatch_recovery,execution_token,updated_at',
    )
    .eq('id', taskId)
    .eq('user_id', actorId)
    .maybeSingle();
  if (error) throw error;
  return data as Record<string, any> | null;
}

function taskEvidence(task: Record<string, any> | null): unknown {
  if (!task) return null;
  if (task.tool_output !== undefined && task.tool_output !== null) return task.tool_output;
  if (task.result_json?.payload !== undefined) return task.result_json.payload;
  return task.result_json ?? task.result ?? null;
}

// An assignment alone does not prove participation. Only use the original
// executor's completion receipt after its output has passed evaluation.
function completedCapability(task: Record<string, any> | null) {
  const receipt = task?.result_json;
  if (!task?.tool_name || receipt?.tool !== task.tool_name || receipt.status !== 'completed' || receipt.executed !== true) return undefined;
  if (typeof receipt.tool_run?.id !== 'string' || !receipt.tool_run.id) return undefined;
  const assigned = parisCapabilityRole(receipt.operator_slug);
  return assigned && assigned === parisCapabilityRole(receipt.tool_run.agent) ? assigned : undefined;
}

function evaluatePlanTask(task: Record<string, any>, step: PlanStep) {
  const tool = String(task.tool_name ?? 'advisory');
  const evaluation = evaluateExecution({
    tool,
    result: taskEvidence(task),
    error: task.error_message ??
      (plannerTaskPhase(task.status) === 'failed' ? 'The canonical task ended without verified execution.' : null),
    attempts: Number(task.attempts ?? 1),
    maxAttempts: step.max_attempts ?? 2,
    expectedOutput: step.expected_output,
    verificationRule: step.verification_rule,
    executionReceipt: task.result_json ?? task.result ?? { status: task.status },
    requiresWrite: requestsOperationalWrite(step.command),
    toolClassification: getAITool(tool)?.classification,
  });
  // Verification can fail after execution has already completed. Only a
  // canonical failed task can enter the executor's guarded retry path.
  if (evaluation.status === 'FAIL_RETRYABLE' && task.status !== 'failed') {
    return {
      ...evaluation,
      status: 'FAIL_BLOCKING' as const,
      reasons: [...evaluation.reasons, 'The task is not in a retryable execution state.'],
    };
  }
  return evaluation;
}

function safeEvidenceSummary(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const safeKeys = [
    'connected',
    'status',
    'message',
    'company_name',
    'last_sync',
    'ok',
    'overall',
    'summary',
    'timestamp',
  ];
  const summary = Object.fromEntries(
    safeKeys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]),
  );
  return Object.keys(summary).length ? JSON.stringify(summary) : null;
}

export async function POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(req);
  if (auth.error) return auth.error;

  await hydrateProcessEnv();

  const body = await req.json().catch(() => ({}));
  const goal = typeof body.goal === 'string' ? body.goal.trim() : '';
  const councilReference = typeof body.councilReference === 'string' ? body.councilReference.trim() : '';
  if (councilReference.length > 30000) {
    return Response.json({ error: 'Council review exceeds the reference limit.' }, { status: 400 });
  }
  const params =
    body.params && typeof body.params === 'object' ? (body.params as Record<string, string>) : {};
  const tenantId = typeof body.tenantId === 'string' ? body.tenantId : undefined;
  const courseId = typeof body.courseId === 'string' ? body.courseId : undefined;
  const resumePlanId = typeof body.planId === 'string' ? body.planId.trim() : '';
  const documentIds = Array.isArray(body.documentIds)
    ? body.documentIds
        .filter((value: unknown): value is string => typeof value === 'string')
        .slice(0, 10)
    : [];
  const conversationId =
    typeof body.conversationId === 'string' && body.conversationId.trim()
      ? body.conversationId.trim()
      : undefined;

  if (!goal && !resumePlanId) {
    return new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }

  if (prohibitsToolUse(goal)) {
    return Response.json({ error: 'Tool execution is disabled by this request. Use conversational chat.' }, { status: 422 });
  }

  const db = await requireAdminClient();
  let durableDocumentContext = '';
  if (documentIds.length) {
    const { data: documents, error: documentError } = await db
      .from('devstudio_documents')
      .select('id,name,original_name,content_type,size_bytes,extracted_text,extraction_status')
      .in('id', documentIds)
      .eq('user_id', auth.id);
    if (documentError) throw documentError;
    const found = new Set((documents ?? []).map((document) => String(document.id)));
    const missing = documentIds.filter((id: string) => !found.has(id));
    if (missing.length) throw new Error('One or more attached Studio documents are unavailable.');
    durableDocumentContext = (documents ?? [])
      .map((document) =>
        [
          `Studio document ID: ${document.id}`,
          `Name: ${document.name || document.original_name}`,
          `Content type: ${document.content_type || 'unknown'}`,
          `Extraction status: ${document.extraction_status || 'unknown'}`,
          document.extracted_text
            ? `Extracted content:\n${document.extracted_text}`
            : 'Extracted content unavailable.',
        ].join('\n'),
      )
      .join('\n\n');
  }
  const effectiveGoal = [goal, durableDocumentContext]
    .filter(Boolean)
    .join('\n\nATTACHED STUDIO DOCUMENTS\n');
  const adminOrigin = getAdminUrl();
  const appOrigin = req.nextUrl.origin;

  const stream = new ReadableStream({
    async start(controller) {
      const write = (line: string, extra: Record<string, unknown> = {}) => {
        try {
          controller.enqueue(enc(line, extra));
        } catch {
          /* stream closed */
        }
      };

      let plan: Plan | null = null;
      let canonicalRun: Awaited<ReturnType<typeof ensureCanonicalStudioRun>> | null = null;
      try {
        // Invicta metering gate: a NEW studio job is created only for an
        // entitled caller (active subscription or unexpired trial — an
        // expired trial is shut off here) and its credit cost is debited
        // through the ledger before any work runs. Resuming an existing
        // plan is not a new job and is never re-charged. Platform admins
        // bypass metering inside the gate.
        if (!resumePlanId) {
          const gate = await authorizeInvictaStudioJob(db, auth.id);
          if (!gate.allowed) {
            write(`${FAIL} ${gate.error}`);
            write('', { checkpoint: { planId: '', taskId: '', status: 'failed' } });
            return;
          }
        }
        const saved = resumePlanId ? await loadPlan(db, resumePlanId, auth.id, tenantId) : null;
        plan = saved?.plan ?? null;
        if (resumePlanId && !plan) {
          write('The saved plan could not be resumed. No new work was started.');
          write('', { checkpoint: { planId: resumePlanId, taskId: '', status: 'failed' } });
          return;
        }
        if (plan && prohibitsToolUse(plan.goal)) {
          write('This saved plan cannot run because its request prohibits tool execution. Start a conversational reply or a new explicitly authorized task.');
          write('', { checkpoint: { planId: plan.id, taskId: '', status: 'failed' } });
          return;
        }
        if (plan && (isUnregisteredLessonProgressExecution(plan.goal) ||
            plan.steps.some(step => isUnregisteredLessonProgressExecution(step.command)))) {
          write('This saved plan cannot resume because no registered student-record action can write lesson progress. Its existing receipts do not verify a progress update.');
          write('', { checkpoint: { planId: plan.id, taskId: '', status: 'failed' } });
          return;
        }
        if (plan && isUnregisteredInvoiceExecution(plan.goal) &&
            plan.steps.some(step => !isUnregisteredInvoiceExecution(step.command))) {
          // Old plans may have substituted a connection check for the actual
          // requested write. Preserve those historical receipts; never resume
          // or present them as proof of the invoice action.
          write('This saved plan did not contain the requested invoice action. Its connection check is not completion evidence. No work was resumed.');
          write('', { checkpoint: { planId: plan.id, taskId: '', status: 'failed' } });
          return;
        }
        if (!plan) {
          plan = prepareMasterStudioPlan(effectiveGoal, params);
          // Select executable steps before attaching the review to their records.
          if (councilReference) plan.councilReference = councilReference;
          const shared = await loadSharedContext({
            goal: effectiveGoal,
            tenantId,
            userId: auth.id,
          }).catch(() => null);
          await persistPlan(db, plan, auth.id, tenantId);
          write(`\x1b[1mAI Planner — governed execution\x1b[0m`);
          write(`${DIM}Goal: ${plan.goal}${RST}`);
          write(`${DIM}Plan ID: ${plan.id}${RST}`);
          if (shared) {
            write(
              `${DIM}Context: ${shared.shortTermMemory.length} memories · ${shared.workflowMemory.length} workflow runs · ${shared.provenance.length} provenance references${RST}`,
            );
          }
        } else {
          write(`\x1b[1mAI Planner — resuming checkpoint\x1b[0m`);
          write(`${DIM}Plan ID: ${plan.id}${RST}`);

        }

        if (saved && !saved.snapshot.run_id &&
            plan.steps.some(step => step.status !== 'pending' || step.task_id)) {
          throw new Error('STUDIO_ORIGINAL_GRAPH_UNVERIFIED');
        }
        canonicalRun = await ensureCanonicalStudioRun(db, {
          actorId: auth.id,
          conversationId,
          organizationId: tenantId,
          courseId,
          command: goal || plan.goal,
          plan,
        });
        if (saved?.snapshot.run_id) {
          if (canonicalRun.checkpointVersion !== saved.snapshot.graph_revision) {
            throw new Error('STUDIO_CHECKPOINT_STALE');
          }
          canonicalRun.contentVersion = saved.snapshot.content_revision;
          restoreCheckpointGraph(plan, canonicalRun, saved.snapshot);
        }
        const resumedReservations = new Set<string>();
        const dispatchOriginal = async (task: Record<string, any>) => {
          if (!hasOriginalDispatchProof(task)) return;
          await runTaskExecution(db, String(task.id), auth.id, {
            actorRoles: auth.effectiveRoles,
            tenantId: tenantId ?? null,
            requestHeaders: req.headers,
            adminOrigin,
            appOrigin,
            approvalGranted: task.approval_status === 'approved',
          });
        };
        if (resumePlanId) {
          // Look up the original by the saved run, step, owner and stable
          // correlation before any dispatch. Never infer provider delivery.
          for (const step of plan.steps) {
            if (!['pending', 'running', 'awaiting_approval'].includes(step.status)) continue;
            const stepId = canonicalRun.stepIds.get(step.id);
            if (!stepId) throw new Error('Original canonical step missing');
            const scoped = db.from('ai_tasks')
              .select('id').eq('user_id', auth.id).eq('studio_run_id', canonicalRun.id)
              .eq('studio_run_step_id', stepId).eq('correlation_id', `${plan.id}:${step.id}`);
            const { data: original, error: originalError } = await (tenantId
              ? scoped.eq('tenant_id', tenantId)
              : scoped.is('tenant_id', null)).maybeSingle();
            if (originalError) throw originalError;
            if (step.task_id && (!original || String(original.id) !== step.task_id)) {
              throw new Error('Stored task is not the exact original for this run, step and tenant');
            }
            if (original) step.task_id = String(original.id);
            if (!step.task_id) {
              const { data: stored, error: storedError } = await db.from('studio_run_steps')
                .select('status,output').eq('run_id', canonicalRun.id).eq('id', stepId).maybeSingle();
              if (storedError || !stored) throw storedError ?? new Error('Canonical step unavailable');
              if (stored.status === 'running' && stored.output?.dispatch_state === 'reserved') {
                step.status = 'pending';
                resumedReservations.add(step.id);
              } else if (step.status !== 'pending' || !['pending', 'ready'].includes(stored.status)) {
                throw new Error('Original task could not be proven. No replacement started.');
              }
              continue;
            }
            let task = await currentTask(db, step.task_id, auth.id);
            if (!task) throw new Error('Saved original task could not be reloaded');
            if (step.runner === 'studio-engineering' && task.tool_name !== 'studio.engineering.execute') {
              throw new Error('STUDIO_ENGINEERING_ROUTING_MISMATCH');
            }
            if (original) await dispatchOriginal(task);
            task = await currentTask(db, step.task_id, auth.id);
            if (!task) throw new Error('Original task disappeared after dispatch check');
            await refreshCanonicalStudioTaskCheckpoint(db, canonicalRun, plan, step, task);
            const phase = plannerTaskPhase(task.status);
            if (phase === 'awaiting_approval') {
              step.status = 'awaiting_approval';
              step.evaluation = 'REQUIRES_HUMAN_REVIEW';
              step.output = String(task.approval_reason ?? 'Human approval required');
              continue;
            }
            if (phase === 'running') {
              step.status = 'running';
              step.evaluation = undefined;
              const recovery = task.dispatch_recovery;
              step.output = JSON.stringify({
                task_id: step.task_id, tool: task.tool_name ?? null, status: 'running',
                ...(recovery ? { dispatch_recovery: recovery } : {}),
              });
              if (recovery?.state === 'awaiting_original_receipt') {
                write(`${WAIT} Dispatch outcome is unverified; waiting for the original receipt without replay.`);
              } else if (recovery?.state === 'original_receipt_found') {
                write(`${WAIT} Recovered the original provider receipt; no second dispatch was made.`);
              }
              continue;
            }
            const evaluation = evaluatePlanTask(task, step);
            step.evaluation = evaluation.status;
            step.output = JSON.stringify({
              task_id: step.task_id,
              tool: task.tool_name ?? null,
              result: taskEvidence(task),
              evaluation,
            });
            step.status = evaluation.status === 'PASS' ? 'done' : 'failed';
            step.error = step.status === 'failed' ? evaluation.reasons.join(' | ') : undefined;
            if (step.status === 'done') {
              const capability = completedCapability(task);
              await verifyCanonicalStudioStep(db, canonicalRun, step, {
                source: 'original_task_resume', task_id: step.task_id, evaluation: evaluation.status,
                tool: task.tool_name ?? null,
                ...(capability ? { capability_role: capability } : {}),
              }, task);
              write(`${PASS} Saved step verified: ${step.title}`);
              if (capability) write(`${DIM}Verified role: ${capability} · ${task.tool_name}${RST}`);
            } else {
              await failCanonicalStudioStep(db, canonicalRun, step, step.error ?? 'Saved task failed verification', task);
              write(`${FAIL} Saved step failed verification: ${step.title}`);
            }
          }
        }

        write(`${DIM}Run ID: ${canonicalRun.id}${RST}`, { runId: canonicalRun.id });

        plan.status = 'running';
        if (!resumePlanId) await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);

        await emitEvent('planner.started', 'ai', {
          actor_id: auth.id,
          actor_type: 'ai',
          payload: {
            goal: plan.goal,
            plan_id: plan.id,
            step_count: plan.steps.length,
            resumed: Boolean(resumePlanId),
          },
          message: `AI planner ${resumePlanId ? 'resumed' : 'started'}: ${plan.goal}`,
        });

        let failedSteps = 0;
        let awaitingApproval = false;
        const maxPasses = plan.steps.length + 2;
        let pass = 0;

        while (
          plan.steps.some((step) => step.status === 'pending') &&
          pass < maxPasses &&
          !awaitingApproval
        ) {
          pass += 1;
          let progressed = false;

          for (const step of plan.steps) {
            if (step.status !== 'pending') continue;
            if (!canExecuteStep(step, plan.steps)) continue;
            const claimedStep = resumedReservations.has(step.id)
              ? canonicalRun.stepIds.get(step.id)
              : await startCanonicalStudioStep(db, canonicalRun, step);
            if (!claimedStep) {
              // Do not overwrite the winning request's checkpoint from this
              // stale snapshot. Reopening the saved plan observes its result.
              write(`${WAIT} This step was already claimed. No duplicate task was started.`);
              write('', { checkpoint: { planId: plan.id, runId: canonicalRun.id, taskId: '', status: 'running' } });
              return;
            }
            progressed = true;
            step.status = 'running';
            await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);

            write(`${RUN} Step ${step.order}/${plan.steps.length}: ${step.title}`);
            if (step.runner) write(`${DIM}Runner: ${step.runner}${RST}`);
            write(`${DIM}${step.command}${RST}`);

            let initialReceiptObserved = false;
            try {
              const created = await createAiTask(
                db,
                {
                  title: `[${plan.id}] ${step.title}`,
                  description: [
                    `Synthetic-intelligence plan step ${step.id} for goal: ${plan.goal}`,
                    plan.councilReference && `Council review (reference only):\n${plan.councilReference}`,
                  ].filter(Boolean).join('\n\n'),
                  command: step.command,
                  // A role is assigned to the original durable task. Infrastructure
                  // runners retain their dedicated adapters and dispatch contracts.
                  agentSlug: parisCapabilityRole(step.runner)?.toLowerCase(),
                  // The engineering stage is explicitly bound to its registered
                  // execution adapter. A lengthy goal mentioning PARIS must not
                  // silently route repository work into advisory supervision.
                  ...(step.runner === 'studio-engineering' ? {
                    toolName: 'studio.engineering.execute',
                    toolInput: { task: step.command },
                  } : {}),
                  requestedBy: auth.id,
                  traceId: `${plan.id}:${step.id}`,
                  conversationId,
                  studioRunId: canonicalRun.id,
                  studioRunStepId: canonicalRun.stepIds.get(step.id),
                },
                {
                  actorRoles: auth.effectiveRoles,
                  tenantId: tenantId ?? null,
                  requestHeaders: req.headers,
                  adminOrigin,
                  appOrigin,
                },
              );

              if (step.runner === 'studio-engineering' && created.tool_name !== 'studio.engineering.execute') {
                throw new Error('STUDIO_ENGINEERING_ROUTING_MISMATCH');
              }
              // The transaction already bound the ID in the canonical step;
              // the optional plan projection must not be another dispatch gate.
              step.task_id = String(created.id);
              let task = await currentTask(db, step.task_id, auth.id);
              if (!task) throw new Error('Planner original task record could not be reloaded');
              await dispatchOriginal(task);
              task = await currentTask(db, step.task_id, auth.id);
              if (!task) throw new Error('Planner original task disappeared after dispatch check');
              initialReceiptObserved = true;
              await refreshCanonicalStudioTaskCheckpoint(db, canonicalRun, plan, step, task);

              if (task.status === 'awaiting_approval') {
                step.status = 'awaiting_approval';
                step.evaluation = 'REQUIRES_HUMAN_REVIEW';
                step.output = String(task.approval_reason ?? 'Human approval required');
                plan.status = 'awaiting_approval';
                awaitingApproval = true;
                write(`${WAIT} Step ${step.order} paused for authorized human approval.`, {
                  checkpoint: {
                    planId: plan.id,
                    taskId: step.task_id,
                    status: 'awaiting_approval',
                    title: step.title,
                    reason: step.output,
                  },
                });
                write(`${DIM}Task ID: ${step.task_id}${RST}`);
                await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);
                break;
              }

              if (plannerTaskPhase(task.status) === 'running') {
                step.status = 'running';
                step.output = JSON.stringify({
                  task_id: step.task_id,
                  tool: task.tool_name ?? null,
                  status: 'running',
                });
                plan.status = 'running';
                write(`${RUN} External engineering task accepted and still running.`, {
                  checkpoint: {
                    planId: plan.id,
                    taskId: step.task_id,
                    status: 'running',
                    title: step.title,
                  },
                });
                write(`${DIM}Task ID: ${step.task_id}${RST}`);
                await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);
                continue;
              }

              let evaluation = evaluatePlanTask(task, step);

              const retryTool = task.tool_name ? getAITool(String(task.tool_name)) : null;
              // Retry the canonical task only when its registered tool is idempotent.
              // Unknown tools must never be re-executed on an assumed safety contract.
              let recoveryAttempts = Number(task.attempts ?? 1);
              while (
                evaluation.status === 'FAIL_RETRYABLE' &&
                task.tool_input?.__studioBoundBeforeDispatch !== true &&
                retryTool?.idempotent === true &&
                recoveryAttempts < (step.max_attempts ?? 2)
              ) {
                write(
                  `${DIM}Retrying safely after evaluator classified the result as retryable.${RST}`,
                );
                await runTaskExecution(db, step.task_id, auth.id, {
                  actorRoles: auth.effectiveRoles,
                  expectedRetryAttempt: recoveryAttempts,
                  tenantId: tenantId ?? null,
                  requestHeaders: req.headers,
                  adminOrigin,
                  appOrigin,
                });
                task = await currentTask(db, step.task_id, auth.id);
                if (!task) throw new Error('Recovery task record could not be reloaded');
                await refreshCanonicalStudioTaskCheckpoint(db, canonicalRun, plan, step, task);
                const recordedAttempts = Number(task.attempts ?? recoveryAttempts);
                if (recordedAttempts <= recoveryAttempts) {
                  throw new Error('Recovery did not advance the durable attempt counter');
                }
                recoveryAttempts = recordedAttempts;
                if (plannerTaskPhase(task.status) === 'running' || task.status === 'awaiting_approval') break;
                evaluation = evaluatePlanTask(task, step);
              }

              // A retry may start asynchronous work or require approval. Preserve
              // that checkpoint instead of treating its acceptance as a failure.
              if (task && (plannerTaskPhase(task.status) === 'running' || task.status === 'awaiting_approval')) {
                const approvalPending = task.status === 'awaiting_approval';
                step.status = approvalPending ? 'awaiting_approval' : 'running';
                step.evaluation = approvalPending ? 'REQUIRES_HUMAN_REVIEW' : undefined;
                step.output = JSON.stringify({
                  task_id: step.task_id,
                  tool: task.tool_name ?? null,
                  status: task.status,
                });
                plan.status = approvalPending ? 'awaiting_approval' : 'running';
                awaitingApproval = approvalPending;
                await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);
                if (approvalPending) break;
                continue;
              }

              step.evaluation = evaluation.status;
              step.output = JSON.stringify({
                task_id: step.task_id,
                tool: task?.tool_name ?? null,
                result: taskEvidence(task),
                evaluation,
              });

              if (evaluation.status === 'PASS') {
                step.status = 'done';
                const capability = completedCapability(task);
                await verifyCanonicalStudioStep(db, canonicalRun, step, {
                  source: 'ai_task_evaluator',
                  task_id: step.task_id,
                  evaluation: evaluation.status,
                  tool: task?.tool_name ?? null,
                  ...(capability ? { capability_role: capability } : {}),
                }, task!);
                write(`${PASS} Step ${step.order} verified: ${step.title}`);
                if (capability) write(`${DIM}Verified role: ${capability} · ${task?.tool_name}${RST}`);
                const evidence = safeEvidenceSummary(taskEvidence(task));
                write(
                  evidence
                    ? `${DIM}Evidence: ${evidence}${RST}`
                    : `${DIM}Evidence captured in task ${step.task_id}.${RST}`,
                );
              } else if (evaluation.status === 'REQUIRES_HUMAN_REVIEW') {
                step.status = 'awaiting_approval';
                plan.status = 'awaiting_approval';
                awaitingApproval = true;
                write(`${WAIT} Step ${step.order} requires human review.`);
                await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);
                break;
              } else {
                step.status = 'failed';
                step.error = evaluation.reasons.join(' | ');
                await failCanonicalStudioStep(db, canonicalRun, step, step.error, task!);
                failedSteps += 1;
                write(`${FAIL} Step ${step.order} failed verification: ${step.title}`);
                for (const dependent of plan.steps) {
                  if (dependent.depends_on?.includes(step.id) && dependent.status === 'pending') {
                    dependent.status = 'skipped';
                  }
                }
              }

              await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan, false);
            } catch (error) {
              logger.error('[dev-studio/plan] step execution failed', error, {
                planId: plan.id,
                stepId: step.id,
              });
              if (!initialReceiptObserved && !(error instanceof Error && error.message === 'STUDIO_ENGINEERING_ROUTING_MISMATCH')) {
                // A lost response may be on either side of provider dispatch.
                // Preserve the durable reservation or original task for recovery.
                write(`${WAIT} Original task receipt is unresolved. No replacement will be started.`);
                write('', { checkpoint: { planId: plan.id, runId: canonicalRun.id, taskId: step.task_id ?? '', status: 'running' } });
                return;
              }
              // Exceptions in projection are not new task outcomes.
              throw error;
            }
          }

          if (!progressed) break;
        }

        const doneCount = plan.steps.filter((step) => step.status === 'done').length;
        const skippedCount = plan.steps.filter((step) => step.status === 'skipped').length;
        const waitingCount = plan.steps.filter(
          (step) => step.status === 'awaiting_approval',
        ).length;

        if (waitingCount > 0) plan.status = 'awaiting_approval';
        else if (failedSteps > 0 || plan.steps.some((step) => step.status === 'failed'))
          plan.status = 'failed';
        else if (plan.steps.length > 0 && plan.steps.every((step) => step.status === 'done')) {
          if (requestsOperationalWrite(plan.goal) && !plan.steps.some((step) => requestsOperationalWrite(step.command))) {
            plan.status = 'failed';
            write(`${FAIL} The plan only verified prerequisites; the requested action did not execute.`);
          } else {
            plan.status = 'done';
          }
        }

        await syncCanonicalStudioRunCheckpoint(db, canonicalRun, plan);

        write('\x1b[1m── Plan Summary ─────────────────────────\x1b[0m');
        write(`${PASS} Completed and verified: ${doneCount}/${plan.steps.length}`);
        if (failedSteps > 0) write(`${FAIL} Failed verification: ${failedSteps}`);
        if (waitingCount > 0) write(`${WAIT} Awaiting human approval: ${waitingCount}`);
        if (skippedCount > 0) write(`${DIM}Skipped: ${skippedCount}${RST}`);
        write(`${DIM}Status: ${plan.status} · Plan ID: ${plan.id}${RST}`);
        const waitingStep = plan.steps.find((step) => step.status === 'awaiting_approval');
        write('', {
          checkpoint: {
            planId: plan.id,
            runId: canonicalRun.id,
            taskId: waitingStep?.task_id ?? '',
            status:
              plan.status === 'done'
                ? 'done'
                : plan.status === 'failed'
                  ? 'failed'
                  : plan.status === 'awaiting_approval'
                    ? 'awaiting_approval'
                    : 'running',
            title: waitingStep?.title,
            reason: waitingStep?.output,
          },
        });

        await emitEvent('planner.completed', 'ai', {
          severity: plan.status === 'failed' ? 'warning' : 'info',
          actor_id: auth.id,
          actor_type: 'ai',
          payload: {
            goal: plan.goal,
            plan_id: plan.id,
            done: doneCount,
            failed: failedSteps,
            awaiting_approval: waitingCount,
            skipped: skippedCount,
          },
          message: `AI planner checkpoint: ${plan.goal} (${plan.status})`,
        });
      } catch (error) {
        logger.error('[dev-studio/plan] planner execution failed', error);
        if (canonicalRun && (resumePlanId || (error instanceof Error && error.message === 'STUDIO_CHECKPOINT_STALE'))) {
          // A stale or incomplete read on resume cannot declare a newer
          // canonical run failed. Leave its recorded state unchanged.
          write(`${WAIT} The saved task could not be confirmed. No replacement was started or recorded.`);
          write('', { checkpoint: { planId: plan?.id ?? resumePlanId, runId: canonicalRun.id, status: 'running' } });
          return;
        }
        if (canonicalRun) {
          // A failed projection is not a signed task outcome. Leave the
          // authoritative graph untouched and report the request failure.
          write('', { checkpoint: { planId: plan?.id ?? '', runId: canonicalRun.id, status: 'failed' } });
        }
        write(`${FAIL} Planner execution or checkpoint save failed. Review saved task evidence before retrying.`);
      } finally {
        try {
          controller.enqueue(done());
        } catch {
          /* stream closed */
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive',
    },
  });
}

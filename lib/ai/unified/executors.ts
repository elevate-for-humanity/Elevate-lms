/**
 * Unified agent executors — the Items 1-4 engines behind the shared
 * surface's executor seam (lib/ai/unified/shared-chat.ts).
 *
 * Before this module, `registerExecutor` had no production caller and
 * `SharedChatSurface` was never instantiated outside tests: on the
 * unified layer all four agents were labels recording `seam-pending`,
 * even though each agent's engine already existed and ran on its own
 * track (PARIS repairs via the autopilot tick, LIZZY via her queue
 * drain, ZORA inside code-repair / the Dev Studio task runner, ELLIE
 * inside her routes). This module is the wiring, not a rebuild:
 *
 *   PARIS (repair)  -> the canonical runtime `executeAICommand` with
 *                      agent PARIS — the same execution core the Dev
 *                      Studio task runner uses for PARIS tasks
 *                      (lib/devstudio/os/task-runner.ts).
 *   ELLIE (check)   -> `buildStudentEllieContext` (lib/ellie/student-ellie.ts)
 *                      over the task scope's OWN student records; the
 *                      check report is written to shared memory under
 *                      her own identity.
 *   LIZZY (produce) -> her real engine (lib/ai/lizzy/engine.ts): an
 *                      ai_tasks row for the unified task is inserted
 *                      into the ONE queue and executed by
 *                      `executeLizzyTask` against the production
 *                      Supabase store — claim fence, tool planning and
 *                      outcome recording are the engine's own.
 *   ZORA  (verify)  -> `verifyProducedOutput`
 *                      (lib/ai/runtime/zora-verification.mjs) over the
 *                      produced output. Her signed verdict is recorded
 *                      in shared memory and returned as the
 *                      contribution's verdict. NO-BOTTLENECK rule
 *                      (Elizabeth, 2026-12-08): the verdict is a QA
 *                      signal — the other three agents have already
 *                      executed by the time she speaks, and nothing in
 *                      the run waits on, or is undone by, her verdict.
 *
 * Production entry point: `drainUnifiedTasks`, called on every platform
 * autopilot tick (lib/autopilot/platform-autopilot.ts) beside the Lizzy
 * drain. It claims `agent_type='UNIFIED'` rows from ai_tasks and runs
 * each through the surface built by `createUnifiedSurface`, recording
 * the single ConsolidatedResult back on the row.
 *
 * Dependencies are injected so the wiring is unit-testable without
 * Supabase or a model provider; production defaults lazily import the
 * canonical modules, mirroring lib/ai/lizzy/engine.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AIAgent } from '../types';
import { SharedChatSurface, type AgentExecutor } from './shared-chat';
import {
  InMemorySharedMemory, SupabaseSharedMemory, type SharedMemoryStore,
} from './shared-memory';
import { isComplete, type ConsolidatedResult } from './consolidated-result';
import {
  createSupabaseLizzyStore,
  executeLizzyTask,
  LIZZY_ENGINE_ID,
  type LizzyExecutor,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from '../lizzy/engine';
import { buildStudentEllieContext } from '@/lib/ellie/student-ellie';
// allowJs import of the .mjs verifier, the same pattern
// lib/ai/runtime/code-repair.ts uses for this module.
import { verifyProducedOutput } from '../runtime/zora-verification.mjs';

export const UNIFIED_AGENT_TYPE = 'UNIFIED';
export const UNIFIED_MEMORY_TABLE = 'agent_memory';

/** Structural shape of Zora's signed verification record. */
export interface ZoraVerificationRecord {
  verifier: string;
  subjectType: string;
  subjectId: string;
  verdict: 'verified' | 'rejected';
  reasons: string[];
  signature: string;
  [key: string]: unknown;
}

type VerifyProducedOutputFn = (input: {
  taskId: string;
  goal: string;
  output: unknown;
  files?: unknown;
  secret: string;
  now?: number;
}) => ZoraVerificationRecord;

const verifyProduced = verifyProducedOutput as VerifyProducedOutputFn;

/** The canonical runtime result shape (lib/ai/runtime/command-executor.ts). */
export interface UnifiedCommandResult {
  ok: boolean;
  executed: boolean;
  status: 'completed' | 'running' | 'failed' | 'blocked' | 'approval_required' | 'advisory';
  message: string;
  tool?: string;
  provider?: string;
  payload?: unknown;
  traceId?: string | null;
}

export type UnifiedCommandRunner = (
  command: string,
  context: {
    agent: 'PARIS';
    actorId: string;
    idempotencyKey: string;
    actorRoles: readonly string[];
    tenantId?: string | null;
    correlationId?: string | null;
    approvalGranted?: boolean;
    adminOrigin: string;
    appOrigin: string;
    commandContext?: Record<string, unknown>;
  },
) => Promise<UnifiedCommandResult>;

export interface UnifiedEngineDeps {
  /** Supabase admin client. Required by the production ELLIE/LIZZY/drain paths. */
  db?: SupabaseClient;
  /** Shared memory store. Defaults to SupabaseSharedMemory over `agent_memory` when `db` is given, else in-memory. */
  memory?: SharedMemoryStore;
  /** Canonical runtime for PARIS. Defaults to `executeAICommand`, lazily imported. */
  executeCommand?: UnifiedCommandRunner;
  /** Executor passed through to Lizzy's engine. Defaults to her canonical runtime. */
  lizzyExecute?: LizzyExecutor;
  /** Lizzy task store. Defaults to `createSupabaseLizzyStore(db)`. */
  lizzyStore?: LizzyTaskStore;
  /** Zora's signing secret resolver. Defaults to the platform secret `ZORA_VERIFICATION_SECRET`. */
  zoraSecret?: () => Promise<string>;
  actorRoles?: readonly string[];
  approvalGranted?: boolean;
  now?: () => Date;
}

const defaultExecuteCommand: UnifiedCommandRunner = async (command, context) => {
  const { executeAICommand } = await import('@/lib/ai/runtime/command-executor');
  return executeAICommand(command, context);
};

const defaultZoraSecret = async (): Promise<string> => {
  const { getSecret } = await import('@/lib/secrets');
  return (await getSecret('ZORA_VERIFICATION_SECRET').catch(() => undefined))?.trim() ?? '';
};

function requireDb(deps: UnifiedEngineDeps, agent: string): SupabaseClient {
  if (!deps.db) throw new Error(`UNIFIED_${agent}_DB_REQUIRED: the ${agent} executor needs the platform database client.`);
  return deps.db;
}

// ============================================================
// PARIS — repair, through the canonical runtime
// ============================================================

export function parisRepairExecutor(deps: UnifiedEngineDeps = {}): AgentExecutor {
  const execute = deps.executeCommand ?? defaultExecuteCommand;
  return async ({ taskId, title, scope }) => {
    const adminOrigin = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'https://admin.elevateforhumanity.org';
    const result = await execute(title, {
      agent: 'PARIS',
      actorId: scope.userId,
      idempotencyKey: `unified:${taskId}:repair`,
      actorRoles: deps.actorRoles ?? [],
      tenantId: scope.tenantId,
      correlationId: taskId,
      approvalGranted: deps.approvalGranted === true,
      adminOrigin,
      appOrigin: process.env.NEXT_PUBLIC_APP_URL ?? adminOrigin,
      commandContext: { unifiedTaskId: taskId, role: 'repair' },
    });
    return {
      output: {
        engine: 'paris-canonical-runtime',
        agent: AIAgent.PARIS,
        role: 'repair',
        ok: result.ok,
        executed: result.executed,
        status: result.status,
        message: result.message,
        tool: result.tool ?? null,
        provider: result.provider ?? null,
        traceId: result.traceId ?? null,
        payload: result.payload ?? null,
      },
    };
  };
}

// ============================================================
// ELLIE — check, over the scoped student's own records
// ============================================================

export function ellieCheckExecutor(deps: UnifiedEngineDeps = {}): AgentExecutor {
  return async ({ taskId, scope, memory }) => {
    const db = requireDb(deps, 'ELLIE');
    const context = await buildStudentEllieContext(db, scope.userId);
    const report = {
      engine: 'ellie-student-records',
      agent: AIAgent.ELLIE,
      role: 'check',
      studentFound: context.profile !== null,
      enrollments: context.enrollments.map((e) => ({
        id: e.id, status: e.status, progressPercent: e.progress_percent, program: e.programName,
      })),
      applications: context.applications.map((a) => ({ id: a.id, status: a.status, program: a.programName })),
      certificates: context.certificates.length,
      examBookings: context.examBookings.map((b) => ({ id: b.id, examType: b.exam_type, status: b.status })),
      flags: [
        ...context.enrollments
          .filter((e) => e.status !== 'completed' && (e.progress_percent ?? 0) === 0)
          .map((e) => `enrollment_not_started:${e.id}`),
        ...context.applications
          .filter((a) => /pending|submitted|in_review/i.test(a.status))
          .map((a) => `application_open:${a.id}:${a.status}`),
      ],
    };
    await memory.write(scope, `check:${taskId}`, report, AIAgent.ELLIE);
    return { output: report };
  };
}

// ============================================================
// LIZZY — produce, through her queue engine
// ============================================================

export function lizzyProduceExecutor(deps: UnifiedEngineDeps = {}): AgentExecutor {
  return async ({ taskId, title, scope }) => {
    const db = requireDb(deps, 'LIZZY');
    const store = deps.lizzyStore ?? createSupabaseLizzyStore(db);
    const now = (deps.now ?? (() => new Date()))().toISOString();
    const { data, error } = await db
      .from('ai_tasks')
      .insert({
        agent_type: 'LIZZY',
        status: 'queued',
        title,
        description: `Unified task ${taskId} (produce step)`,
        command: title,
        tenant_id: scope.tenantId,
        user_id: scope.userId,
        requested_by: scope.userId,
        tool_input: { __unifiedTaskId: taskId },
        attempts: 0,
        created_at: now,
        updated_at: now,
      })
      .select(
        'id,agent_type,status,title,description,command,tool_name,tool_input,tool_output,dispatch_recovery,plan_json,attempts,max_attempts,started_at,created_at,updated_at,requires_approval,approval_status,studio_run_id,studio_run_step_id,tenant_id,user_id,requested_by,trace_id,correlation_id,result_json,error_message',
      )
      .single();
    if (error || !data) {
      throw new Error(`UNIFIED_LIZZY_ENQUEUE_FAILED: ${error?.message ?? 'insert returned no row'}`);
    }
    const outcome = await executeLizzyTask(store, data as LizzyTaskRow, {
      execute: deps.lizzyExecute,
      actorRoles: deps.actorRoles,
      approvalGranted: deps.approvalGranted,
      now: deps.now,
    });
    // Read back the row Lizzy's engine recorded its outcome on, so the
    // unified contribution carries the engine's own recorded evidence
    // (tool output included) rather than a summary of it.
    const { data: recorded } = await db
      .from('ai_tasks')
      .select('id,status,result_json,tool_output,tool_name,error_message')
      .eq('id', (data as LizzyTaskRow).id)
      .maybeSingle();
    return {
      output: {
        engine: LIZZY_ENGINE_ID,
        agent: AIAgent.LIZZY,
        role: 'produce',
        taskId: (data as LizzyTaskRow).id,
        outcome: outcome.outcome,
        status: (recorded as { status?: string } | null)?.status ?? null,
        tool: (recorded as { tool_name?: string } | null)?.tool_name ?? null,
        toolOutput: (recorded as { tool_output?: unknown } | null)?.tool_output ?? null,
        result: (recorded as { result_json?: unknown } | null)?.result_json ?? null,
        error: (recorded as { error_message?: string } | null)?.error_message ?? null,
      },
    };
  };
}

// ============================================================
// ZORA — verify, signed verdict recorded as a QA signal
// ============================================================

/** File artifacts a produce output may carry, in the GitHub compare shape Zora accounts against declared goal parts. */
function producedFiles(produce: unknown): unknown {
  if (produce && typeof produce === 'object' && Array.isArray((produce as { files?: unknown }).files)) {
    return (produce as { files: unknown }).files;
  }
  const toolOutput = (produce as { toolOutput?: unknown } | null)?.toolOutput;
  if (toolOutput && typeof toolOutput === 'object' && Array.isArray((toolOutput as { files?: unknown }).files)) {
    return (toolOutput as { files: unknown }).files;
  }
  return undefined;
}

export function zoraVerifyExecutor(deps: UnifiedEngineDeps = {}): AgentExecutor {
  const resolveSecret = deps.zoraSecret ?? defaultZoraSecret;
  return async ({ taskId, title, scope, memory, prior }) => {
    const secret = await resolveSecret();
    // Fail closed, exactly as in code-repair: without her signing secret
    // Zora cannot issue a verdict. The surface records this executor's
    // throw as a failed contribution; the other agents' work stands.
    if (!secret) throw new Error('ZORA_SIGNING_SECRET_REQUIRED');
    const produce = prior.produce ?? null;
    // Verify the produced artifact itself — the tool output Lizzy's
    // engine recorded on its task row — not the unified wrapper around
    // it. Zora never reads the producer's success assertions as
    // evidence; the artifact and the goal's declared parts are what she
    // accounts against.
    const artifact = (produce as { toolOutput?: unknown } | null)?.toolOutput
      ?? (produce as { result?: unknown } | null)?.result
      ?? produce;
    const record = verifyProduced({
      taskId,
      goal: title,
      output: artifact,
      files: producedFiles(produce),
      secret,
    });
    await memory.write(scope, `verify:${taskId}`, record, AIAgent.ZORA);
    return {
      output: {
        engine: 'zora-verification',
        agent: AIAgent.ZORA,
        role: 'verify',
        record,
      },
      verdict: record.verdict === 'verified' ? 'pass' : 'fail',
    };
  };
}

// ============================================================
// Surface factory — all four engines registered
// ============================================================

export function createUnifiedSurface(deps: UnifiedEngineDeps = {}): SharedChatSurface {
  const memory = deps.memory ?? (deps.db
    ? new SupabaseSharedMemory(deps.db, UNIFIED_MEMORY_TABLE)
    : new InMemorySharedMemory());
  const surface = new SharedChatSurface(memory);
  surface.registerExecutor(AIAgent.PARIS, parisRepairExecutor(deps));
  surface.registerExecutor(AIAgent.ELLIE, ellieCheckExecutor(deps));
  surface.registerExecutor(AIAgent.LIZZY, lizzyProduceExecutor(deps));
  surface.registerExecutor(AIAgent.ZORA, zoraVerifyExecutor(deps));
  return surface;
}

/** Production surface: admin Supabase client + platform secrets. */
export async function createProductionUnifiedSurface(): Promise<SharedChatSurface> {
  const { requireAdminClient } = await import('@/lib/supabase/admin');
  const db = await requireAdminClient();
  return createUnifiedSurface({ db });
}

// ============================================================
// Queue drain — the autopilot tick's unified step
// ============================================================

export interface UnifiedTaskRow {
  id: string;
  status: string;
  title?: string | null;
  description?: string | null;
  tenant_id?: string | null;
  user_id?: string | null;
  requested_by?: string | null;
  attempts?: number | null;
  max_attempts?: number | null;
  [key: string]: unknown;
}

export type UnifiedDrainSummary = {
  claimed: number;
  completed: number;
  incomplete: number;
  failed: number;
  outcomes: Array<{ taskId: string; state: 'complete' | 'incomplete' | 'failed'; reason?: string }>;
};

const UNIFIED_CLAIMABLE_STATUSES = ['queued', 'planning'] as const;

function rowScope(row: UnifiedTaskRow): { tenantId: string; userId: string } | null {
  const tenantId = typeof row.tenant_id === 'string' && row.tenant_id.trim() ? row.tenant_id.trim() : null;
  const userId = (typeof row.user_id === 'string' && row.user_id.trim() ? row.user_id.trim() : null)
    ?? (typeof row.requested_by === 'string' && row.requested_by.trim() ? row.requested_by.trim() : null);
  return tenantId && userId ? { tenantId, userId } : null;
}

/**
 * Claim and run queued UNIFIED tasks: each row runs once through the
 * shared surface (all four engines, one consolidated result), and the
 * result is recorded back on the row. A row whose four contributions
 * all landed with Zora's passing verdict is `completed`; any other
 * finished run is recorded as `blocked` with the consolidated result
 * attached — never as a fake success, and one row's failure never
 * strands the rest of the drain.
 */
export async function drainUnifiedTasks(
  db: SupabaseClient,
  deps: UnifiedEngineDeps = {},
  limit = 5,
  surface: SharedChatSurface = createUnifiedSurface({ ...deps, db }),
): Promise<UnifiedDrainSummary> {
  const summary: UnifiedDrainSummary = { claimed: 0, completed: 0, incomplete: 0, failed: 0, outcomes: [] };
  const { data, error } = await db
    .from('ai_tasks')
    .select('id,status,title,description,tenant_id,user_id,requested_by,attempts,max_attempts,studio_run_id,studio_run_step_id,tool_input')
    .eq('agent_type', UNIFIED_AGENT_TYPE)
    .in('status', [...UNIFIED_CLAIMABLE_STATUSES])
    .is('studio_run_id', null)
    .is('studio_run_step_id', null)
    .order('created_at', { ascending: true })
    .limit(Math.max(1, limit));
  if (error) throw new Error(`UNIFIED_FETCH_FAILED: ${error.message}`);

  for (const row of (data ?? []) as UnifiedTaskRow[]) {
    const scope = rowScope(row);
    const title = (row.title ?? row.description ?? '').trim();
    if (!scope || !title) {
      await db.from('ai_tasks').update({
        status: 'blocked',
        error_message: 'UNIFIED_TASK_UNSCOPED: a unified task needs tenant_id, a user_id/requested_by, and a title.',
        updated_at: new Date().toISOString(),
      }).eq('id', row.id).eq('status', row.status);
      summary.failed += 1;
      summary.outcomes.push({ taskId: row.id, state: 'failed', reason: 'UNIFIED_TASK_UNSCOPED' });
      continue;
    }
    // Claim with the same optimistic status+attempts fence Lizzy's engine uses.
    const attempts = Number(row.attempts ?? 0);
    const { data: claimedRow } = await db
      .from('ai_tasks')
      .update({ status: 'running', attempts: attempts + 1, started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', row.status)
      .eq('attempts', attempts)
      .select('id')
      .maybeSingle();
    if (!claimedRow) continue;
    summary.claimed += 1;

    let result: ConsolidatedResult;
    try {
      result = await surface.runUnifiedTask(row.id, scope, title);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.from('ai_tasks').update({
        status: 'failed',
        error_message: `UNIFIED_RUN_FAILED: ${message}`.slice(0, 2000),
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', row.id).eq('status', 'running');
      summary.failed += 1;
      summary.outcomes.push({ taskId: row.id, state: 'failed', reason: message });
      continue;
    }

    const complete = isComplete(result);
    await db.from('ai_tasks').update({
      status: complete ? 'completed' : 'blocked',
      completed_at: complete ? new Date().toISOString() : null,
      error_message: complete ? null : 'UNIFIED_RESULT_INCOMPLETE: one or more agents did not contribute, or Zora flagged the output for rework (see result_json.consolidated).',
      result_json: { engine: 'unified-surface-v1', consolidated: result },
      updated_at: new Date().toISOString(),
    }).eq('id', row.id).eq('status', 'running');
    if (complete) {
      summary.completed += 1;
      summary.outcomes.push({ taskId: row.id, state: 'complete' });
    } else {
      summary.incomplete += 1;
      summary.outcomes.push({ taskId: row.id, state: 'incomplete' });
    }
  }
  return summary;
}

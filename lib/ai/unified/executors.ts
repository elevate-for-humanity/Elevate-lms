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
import {createSurfaceCheck,isSurfaceCheck} from './surface-check';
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
import { recordComplianceEvent } from '@/lib/ai/compliance-ledger';
// allowJs import of the .mjs verifier, the same pattern
// lib/ai/runtime/code-repair.ts uses for this module.
import { verifyProducedOutput, zoraTaskFinality, commandFromTask } from '../runtime/zora-verification.mjs';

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
  unifiedEvidence?: unknown;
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
  surfaceCheck?: ReturnType<typeof createSurfaceCheck>;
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
  if (deps.surfaceCheck) return deps.surfaceCheck.repair;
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
    // An accepted engineering dispatch is not a completed repair. Retain the
    // durable receipt on the parent, without launching a second repair in LIZZY.
    const repairId = (result.payload as {repairId?: unknown} | null)?.repairId;
    if (result.ok && result.executed && typeof repairId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repairId) &&
        (result.status === 'running' || result.status === 'completed')) {
      return { status: 'pending', output: {
        engine: 'paris-canonical-runtime', agent: AIAgent.PARIS, role: 'repair',
        ok: true, executed: false, status: 'running', tool: result.tool ?? null,
        repairId, payload: result.payload, error: 'UNIFIED_PARIS_AWAITING_CERTIFICATION',
      }};
    }
    if (!result.ok || !result.executed || result.status !== 'completed' ||
        result.tool === 'studio.engineering.execute') {
      throw new Error('UNIFIED_PARIS_INCOMPLETE: ' + result.status);
    }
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
  if (deps.surfaceCheck) return deps.surfaceCheck.check;
  return async ({ taskId, scope, memory }) => {
    const db = requireDb(deps, 'ELLIE');
    const context = await buildStudentEllieContext(db, scope.userId);
    if (!context.profile || context.profile.id !== scope.userId) throw new Error('UNIFIED_ELLIE_PROFILE_UNAVAILABLE');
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
  return async ({ taskId, title, scope, prior }) => {
    for (const prerequisite of [prior.repair,prior.check]) {
      if (!prerequisite || typeof prerequisite !== 'object' || 'error' in prerequisite ||
          ('status' in prerequisite && ['seam-pending','running','pending','blocked','advisory','failed'].includes(String(prerequisite.status)))) {
        throw new Error('UNIFIED_PREREQUISITE_INCOMPLETE');
      }
    }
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
      execute: deps.surfaceCheck?.produce ?? deps.lizzyExecute,
      actorRoles: deps.actorRoles,
      approvalGranted: deps.approvalGranted,
      now: deps.now,
    });
    // Read back the row Lizzy's engine recorded its outcome on, so the
    // unified contribution carries the engine's own recorded evidence
    // (tool output included) rather than a summary of it.
    if (outcome.outcome !== 'completed') throw new Error('UNIFIED_LIZZY_INCOMPLETE: ' + outcome.outcome);
    const { data: recorded, error: readError } = await db
      .from('ai_tasks')
      .select('id,status,result_json,tool_output,tool_name,error_message')
      .eq('id', (data as LizzyTaskRow).id)
      .eq('tenant_id', scope.tenantId)
      .eq('user_id', scope.userId)
      .eq('agent_type', 'LIZZY')
      .maybeSingle();
    if (readError || recorded?.status !== 'completed' || recorded?.result_json?.executed !== true ||
        recorded.result_json.ok !== true || recorded.error_message || recorded.tool_output == null) {
      throw new Error('UNIFIED_LIZZY_RECEIPT_MISSING');
    }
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
    const artifact = (produce as { toolOutput?: unknown } | null)?.toolOutput ?? null;
    if (deps.surfaceCheck) await deps.surfaceCheck.verify(artifact);
    const record = verifyProduced({
      taskId,
      goal: title,
      output: artifact,
      files: producedFiles(produce),
      unifiedEvidence: prior,
      secret,
    });
    await memory.write(scope, `verify:${taskId}`, record, AIAgent.ZORA);
    const saved = await memory.read(scope,`verify:${taskId}`);
    if(saved?.writtenBy!==AIAgent.ZORA || (saved.value as ZoraVerificationRecord)?.signature!==record.signature)
      throw new Error('ZORA_RECEIPT_NOT_PERSISTED');
    // ZORA's verdict home (Dec 23, 2026): the signed verdict is also
    // recorded in the compliance ledger (compliance_events) with her
    // attribution and signature, so a verdict exists as ledger proof
    // and not only as shared memory. A ledger failure fails this
    // contribution closed — the verdict is not reported as recorded
    // when it is not.
    if (deps.db) {
      await recordComplianceEvent(deps.db, {
        agentType: 'ZORA',
        action: 'zora.verdict_signed',
        taskId,
        verdict: record.verdict,
        signature: record.signature,
        details: {
          tool: 'zora.verification',
          goal: title,
          subject_type: record.subjectType,
          subject_id: record.subjectId,
          reasons: record.reasons,
        },
      });
    }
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

/**
 * Statuses the unified drain may claim. `pending` is included for the
 * same root cause as the lane engines (lib/ai/lizzy/engine.ts): it is
 * the ai_tasks DEFAULT status and an explicit insert status, and no
 * claimer included it before Dec 18, 2026, so pending rows at
 * attempts=0 were never touched. `blocked` and approval rows remain
 * excluded (approval is also fenced per-row below).
 */
export const UNIFIED_CLAIMABLE_STATUSES = ['pending', 'queued', 'planning'] as const;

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
    .select('id,status,title,description,command,plan_json,tenant_id,user_id,requested_by,attempts,max_attempts,studio_run_id,studio_run_step_id,tool_input,tool_name,requires_approval,approval_status,updated_at')
    .eq('agent_type', UNIFIED_AGENT_TYPE)
    .in('status', [...UNIFIED_CLAIMABLE_STATUSES])
    .is('studio_run_id', null)
    .is('studio_run_step_id', null)
    .is('tool_input->>__executionMode',null)
    .is('tool_input->>__studioBoundBeforeDispatch',null)
    .order('created_at', { ascending: true })
    .limit(Math.max(1, limit));
  if (error) throw new Error(`UNIFIED_FETCH_FAILED: ${error.message}`);

  for (const row of (data ?? []) as UnifiedTaskRow[]) {
    if (row.requires_approval || (row.approval_status != null && row.approval_status !== 'not_required')) continue;
    const scope = rowScope(row);
    const title = commandFromTask(row);
    if (!scope || !title) {
      const blocked = await db.from('ai_tasks').update({
        status: 'blocked',
        error_message: 'UNIFIED_TASK_UNSCOPED: a unified task needs tenant_id, a user_id/requested_by, and a title.',
        updated_at: new Date().toISOString(),
      }).eq('id', row.id).eq('status', row.status).eq('agent_type', UNIFIED_AGENT_TYPE)
        .select('id').maybeSingle();
      if (blocked.error) throw new Error('UNIFIED_BLOCK_WRITE_FAILED');
      if (!blocked.data) continue;
      summary.failed += 1;
      summary.outcomes.push({ taskId: row.id, state: 'failed', reason: 'UNIFIED_TASK_UNSCOPED' });
      continue;
    }
    // Claim with the same optimistic status+attempts fence Lizzy's engine uses.
    const attempts = Number(row.attempts ?? 0);
    if (!Number.isSafeInteger(attempts) || attempts < 0 || attempts >= (row.max_attempts ?? 3)) {
      summary.failed++;
      summary.outcomes.push({taskId: row.id, state:'failed', reason:'UNIFIED_ATTEMPTS_EXHAUSTED'});
      continue;
    }
    const token=crypto.randomUUID();
    const diagnostic=isSurfaceCheck(row);
    const scopedSurface=diagnostic ? createUnifiedSurface({...deps,db,surfaceCheck:createSurfaceCheck(db,row.id,scope,token,title)}) : surface;
    let claim = db
      .from('ai_tasks')
      .update({ status: 'running', execution_token: token, completed_at:null, attempts: attempts + 1, started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', row.status)
      .eq('agent_type', UNIFIED_AGENT_TYPE)
      .eq('tenant_id', scope.tenantId)
      .eq(row.user_id ? 'user_id' : 'requested_by', scope.userId)
      .is('studio_run_id', null).is('studio_run_step_id', null)
      .is('tool_input->>__executionMode',null).is('tool_input->>__studioBoundBeforeDispatch',null);
    claim = row.attempts == null ? claim.is('attempts',null) : claim.eq('attempts',attempts);
    if(row.updated_at) claim=claim.eq('updated_at',row.updated_at);
    if(row.requires_approval != null) claim=claim.eq('requires_approval',false);
    claim=row.approval_status==null?claim.is('approval_status',null):claim.eq('approval_status','not_required');
    const {data:claimedRow,error:claimError}=await claim.select('id').maybeSingle();
    if (claimError) throw new Error('UNIFIED_CLAIM_FAILED');
    if (!claimedRow) continue;
    summary.claimed += 1;

    async function settle(patch: Record<string, unknown>) {
      const saved = await db.from('ai_tasks').update(patch)
        .eq('id', row.id).eq('agent_type', UNIFIED_AGENT_TYPE)
        .eq('status', 'running').eq('attempts', attempts + 1).eq('execution_token',token)
        .eq('tenant_id',scope.tenantId).eq(row.user_id?'user_id':'requested_by',scope.userId)
        .is('studio_run_id', null).is('studio_run_step_id', null)
        .select('id').maybeSingle();
      if (saved.error || !saved.data) {
        summary.failed++;
        summary.outcomes.push({taskId: row.id, state: 'failed', reason: 'UNIFIED_SETTLEMENT_NOT_RECORDED'});
        return false;
      }
      return true;
    }
    let result: ConsolidatedResult;
    let complete = false;
    let artifact: unknown;
    let receipt: ZoraVerificationRecord | undefined;
    try {
      result = await scopedSurface.runUnifiedTask(row.id, scope, title);
      const roles = result.contributions;
      artifact = (roles.produce?.output as {toolOutput?:unknown} | undefined)?.toolOutput;
      receipt = (roles.verify?.output as {record?:ZoraVerificationRecord} | undefined)?.record;
      if (isComplete(result) && receipt && artifact != null) {
        const secret = await (deps.zoraSecret ?? defaultZoraSecret)();
        complete = Boolean(secret && zoraTaskFinality({
          ...row, agent_type: UNIFIED_AGENT_TYPE, status: 'completed', tool_output: artifact,
          result_json: { engine: 'unified-surface-v1', consolidated: result, zoraVerification: receipt },
        }, secret).final);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (await settle({
        status: 'failed', error_message: ('UNIFIED_RUN_FAILED: ' + message).slice(0, 2000),
        completed_at: null, updated_at: new Date().toISOString(),
      })) {
        summary.failed++;
        summary.outcomes.push({taskId: row.id, state: 'failed', reason: message});
      }
      continue;
    }
    const missing = Object.entries(result.contributions).flatMap(([role,entry])=> {
      if (entry?.status==='contributed' && (role!=='verify' || entry.verdict==='pass')) return [];
      const output=entry?.output as {error?:string;record?:ZoraVerificationRecord} | undefined;
      const reason=output?.error?.split(':')[0] || output?.record?.reasons?.join(',') || entry?.status;
      return [role+'=' + (/^[A-Z0-9_,]+$/.test(reason ?? '') ? reason : 'unverified')];
    });
    const reason=missing.join(' ') || 'ZORA_FINALITY_NOT_VERIFIED';
    if (!await settle({
      status: complete ? 'completed' : 'blocked',
      completed_at: complete ? new Date().toISOString() : null,
      error_message: complete ? null : 'UNIFIED_RESULT_INCOMPLETE: '+reason,
      tool_output: artifact ?? null,
      result_json: { engine: 'unified-surface-v1', consolidated: result, zoraVerification: receipt ?? null,
        ...(result.contributions.repair?.status === 'pending' ? {
          phase: 'awaiting_paris_certification',
          unifiedRepairId: (result.contributions.repair.output as {repairId:string}).repairId,
        } : {}) },
      updated_at: new Date().toISOString(),
    })) continue;
    if (complete) {
      summary.completed += 1;
      summary.outcomes.push({ taskId: row.id, state: 'complete' });
    } else {
      summary.incomplete += 1;
      summary.outcomes.push({ taskId: row.id, state: 'incomplete',reason });
    }
  }
  return summary;
}

/**
 * lib/ai/lizzy/engine.ts
 *
 * LIZZY — the real engine (Item 3, PARIS unification program, Dec 7, 2026).
 *
 * BEFORE this module, "LIZZY" was only a label: `runtimeAgentForDevAgent`
 * in lib/devstudio/os/task-runner.ts returns 'LIZZY' as its fallback for
 * any unrecognized Dev Studio agent, and no code anywhere claimed or ran
 * tasks for that label. The production result (live baseline, Dec 6,
 * 2026): 107 failed, 21 blocked, 19 queued stranded since Oct 3–29, and
 * 4 running stuck since Nov 23–24 — all under a name with no engine
 * behind it.
 *
 * This module is that engine. Lizzy's role in the owner's split is
 * PRODUCE: content and course production work. The engine:
 *
 *   1. Claims LIZZY rows from `ai_tasks` in a claimable state
 *      (`pending` / `queued` / `planning`) with an optimistic
 *      status+attempts fence, so two runners can never execute the
 *      same row twice. `pending` is claimable because it is the
 *      table's DEFAULT status (migration 20240615000003) and several
 *      producers insert it explicitly (e.g. the admin unified-workflows
 *      route): before Dec 18, 2026 no claimer included it, so 71
 *      production rows — 58 of them at attempts=0, never touched —
 *      sat in `pending` forever while every drain reported success.
 *   2. Executes through the platform's REAL tool paths: the command is
 *      planned with `planAIToolFromCommand` and run through the
 *      canonical runtime `executeAICommand`
 *      (lib/ai/runtime/command-executor.ts), which dispatches registered
 *      tools via `executeRegisteredAITool`. Engineering work therefore
 *      takes `studio.engineering.execute` — the owned internal engine
 *      (see lib/ai/tools/planner.ts: "OwnEngine has been removed:
 *      engineering execution always routes to the owned internal
 *      engine"). This engine NEVER dispatches `openhands.execute`;
 *      a row pinned to that retired tool fails honestly with
 *      LIZZY_OWN_ENGINE_RETIRED instead of pretending to run.
 *   3. Records progress and the outcome on the task row itself
 *      (`status`, `result_json`, `tool_output`, `error_message`,
 *      `started_at` / `completed_at`, `attempts`).
 *   4. Fails honestly: an unregistered tool, a tool LIZZY is not
 *      permitted to use, a missing capability, or an executor error all
 *      land on the row as `failed`/`blocked` with the reason — never as
 *      a silent strand and never as a fake success.
 *
 * Wiring: `drainLizzyQueue` is called on every platform-autopilot tick
 * (lib/autopilot/platform-autopilot.ts), so a newly created LIZZY task
 * in `pending`/`queued`/`planning` is picked up without a human
 * pressing anything.
 * Studio owns its synchronous and interactive work. The background
 * drain must never win those claims without the original auth context.
 *
 * The store and the executor are injected dependencies so the engine is
 * unit-testable without Supabase or a model provider. Production uses
 * `createSupabaseLizzyStore` + the lazily imported canonical runtime.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { canAgentUseTool, getAITool } from '@/lib/ai/tools/registry';
import { planAIToolFromCommand } from '@/lib/ai/tools/planner';
import { elevateRequestTimeoutMs } from '@/lib/ai/providers/elevate';
import { CREW_REVIEW_FINISH_MARGIN_MS } from '@/lib/ai/deadline-chain';

export const LIZZY_AGENT_TYPE = 'LIZZY';
export const LIZZY_ROLE = 'LOGISTICS';
export const LIZZY_ENGINE_ID = 'lizzy-engine-v1';

/**
 * Queued ai_tasks lanes with a background consumer. PARIS is excluded on
 * purpose: PARIS = unblock/repair and its queued work belongs to the
 * gated paris_code_repairs lane, not a generic drain.
 * ELLIE = learner/course support, ELLIS = infrastructure/database
 * (added Jan 1, 2027 — the adopted spec's §14 separation of ELLIS
 * from ELLIE), LIZZY = operations, ZORA = scoped compliance actions.
 */
export type AiLaneAgent = 'ELLIE' | 'ELLIS' | 'LIZZY' | 'ZORA';
export const AI_LANE_AGENTS: readonly AiLaneAgent[] = ['ELLIE', 'ELLIS', 'LIZZY', 'ZORA'];
export const AI_LANE_ROLES: Record<AiLaneAgent, string> = {
  ELLIE: 'CURRICULUM',
  ELLIS: 'INFRASTRUCTURE',
  LIZZY: 'LOGISTICS',
  ZORA: 'COMPLIANCE',
};
export const AI_LANE_ENGINE_IDS: Record<AiLaneAgent, string> = {
  ELLIE: 'ellie-engine-v1',
  ELLIS: 'ellis-engine-v1',
  LIZZY: LIZZY_ENGINE_ID,
  ZORA: 'zora-engine-v1',
};

/**
 * ELLIS's lane-internal census tool (lib/ai/ellis/infrastructure.ts):
 * a read-only database census/health verification performed with
 * the platform's own admin client, bound into the lane store the
 * same way paris.crew.review is bound for crew reviews. It is the
 * only lane-internal tool ELLIS dispatches; his registry work
 * (system.health, devstudio.health, workflows.inspect,
 * studio.repository.status) runs through the generic planner path.
 */
export const ELLIS_CENSUS_TOOL = 'ellis.database.census';
/**
 * Statuses the engine may claim. `pending` is the ai_tasks default and
 * an explicit insert status for several producers, so excluding it
 * strands every such row at attempts=0. Approval (`awaiting_approval`,
 * or `approval_status` other than `not_required`), `blocked`, and
 * terminal rows are never claimed — see `eligibleForDrain`.
 */
export const LIZZY_CLAIMABLE_STATUSES = ['pending', 'queued', 'planning'] as const;

/** The retired provider tool. Lizzy never dispatches it. */
export const RETIRED_OPENHANDS_TOOL = 'openhands.execute';

export type LizzyTaskRow = {
  id: string;
  agent_type?: string | null;
  status: string;
  title?: string | null;
  description?: string | null;
  command?: string | null;
  tool_name?: string | null;
  tool_input?: Record<string, unknown> | null;
  tool_output?: Record<string, unknown> | null;
  dispatch_recovery?: Record<string, unknown> | null;
  plan_json?: { steps?: Array<{ input_json?: { command?: unknown } }> } | null;
  attempts?: number | null;
  max_attempts?: number | null;
  updated_at?: string | null;
  requires_approval?: boolean | null;
  approval_status?: string | null;
  studio_run_id?: string | null;
  studio_run_step_id?: string | null;
  started_at?: string | null;
  created_at?: string | null;
  tenant_id?: string | null;
  user_id?: string | null;
  requested_by?: string | null;
  trace_id?: string | null;
  correlation_id?: string | null;
  result_json?: Record<string, unknown> | null;
  error_message?: string | null;
  execution_token?: string | null;
};

/**
 * Minimal persistence surface the engine and the recovery routine need.
 * Implemented by `createSupabaseLizzyStore` in production and by an
 * in-memory fake in tests.
 */
export interface LizzyTaskStore {
  reviewCrewTask?(task: LizzyTaskRow): Promise<LizzyExecutionResult>;
  /** ELLIS's lane-internal census executor (ELLIS lane only). */
  executeEllisCensus?(task: LizzyTaskRow): Promise<LizzyExecutionResult>;
  /**
   * Permission gate (owner orders, Jan 1, 2027): may this lane
   * dispatch `toolName` under its ai_agents.permissions map?
   * Implemented by the Supabase store from the registry row; absent
   * on in-memory test fakes, which then run ungated exactly as the
   * engine did before the maps existed.
   */
  checkToolPermission?(
    agent: AiLaneAgent,
    toolName: string,
  ): Promise<{ permitted: boolean; reason?: string }>;
  /**
   * Record a permission refusal in the lane's feed/heartbeat
   * metadata. The refused task stays waiting; this is the
   * setup-item trail, never a state change to the task.
   */
  recordPermissionRefusal?(
    agent: AiLaneAgent,
    taskId: string,
    toolName: string,
    reason: string,
  ): Promise<void>;
  /**
   * Dead-table rewire writers (lib/ai/lane-recording.ts): the
   * assignment row for a claim, and the activity row for a terminal
   * outcome. Both are failure-isolated by construction — a
   * recording failure never strands a drain.
   */
  recordAssignment?(task: LizzyTaskRow): Promise<void>;
  recordActivity?(
    task: LizzyTaskRow,
    outcome: {
      status: 'completed' | 'failed' | 'blocked';
      action: string;
      output?: unknown;
      errorMessage?: string | null;
      durationMs?: number | null;
    },
  ): Promise<void>;
  /** Lane this store is bound to (defaults to LIZZY for legacy fakes). */
  agentType?: AiLaneAgent;
  /** All rows for this lane currently in one of `statuses`. */
  fetchTasks(statuses: readonly string[]): Promise<LizzyTaskRow[]>;
  /**
   * Conditional update: applies `patch` only if the row is still in
   * `expectedStatus` (and, when given, at `expectedAttempts`). Returns
   * true when the patch was applied.
   */
  updateTask(
    id: string,
    patch: Record<string, unknown>,
    guard: {
      expectedStatus: string;
      expectedAttempts?: number | null;
      expectedUpdatedAt?: string | null;
      expectedToken?: string;
    },
  ): Promise<boolean>;
}

export function createSupabaseLaneStore(
  db: SupabaseClient,
  agentType: AiLaneAgent = 'LIZZY',
): LizzyTaskStore {
  // The lane's registry id, resolved once per store and reused by
  // the dead-table writers (agent_task_assignments.agent_id and
  // agent_activities.agent_id both FK to ai_agents.id).
  let agentIdPromise: Promise<string | null> | null = null;
  const resolveAgentId = (): Promise<string | null> => {
    agentIdPromise ??= import('@/lib/ai/lane-recording').then(({ resolveLaneAgentId }) =>
      resolveLaneAgentId(db as never, agentType.toLowerCase()),
    );
    return agentIdPromise;
  };
  return {
    agentType,
    async reviewCrewTask(task) {
      const { reviewParisCrewTask } = await import('@/lib/ai/runtime/crew-review');
      return reviewParisCrewTask(db, task);
    },
    async executeEllisCensus(task) {
      const { executeEllisCensusTask } = await import('@/lib/ai/ellis/infrastructure');
      return executeEllisCensusTask(db, task);
    },
    async checkToolPermission(agent, toolName) {
      const { checkLaneToolPermission } = await import('@/lib/ai/agent-permissions');
      const decision = await checkLaneToolPermission(db as never, agent, toolName);
      if (decision.permitted) return { permitted: true };
      return { permitted: false, reason: decision.reason };
    },
    async recordPermissionRefusal(agent, taskId, toolName, reason) {
      const { recordPermissionRefusal } = await import('@/lib/ai/lane-recording');
      await recordPermissionRefusal(db as never, {
        agentSlug: agent.toLowerCase(),
        refusal: { task_id: taskId, tool: toolName, reason, at: new Date().toISOString() },
      });
    },
    async recordAssignment(task) {
      const { recordTaskAssignment } = await import('@/lib/ai/lane-recording');
      await recordTaskAssignment(db as never, {
        agentId: await resolveAgentId(),
        agentSlug: agentType.toLowerCase(),
        task,
      });
    },
    async recordActivity(task, outcome) {
      const { completeTaskAssignment, recordTaskActivity } = await import('@/lib/ai/lane-recording');
      const agentId = await resolveAgentId();
      await recordTaskActivity(db as never, {
        agentId,
        agentSlug: agentType.toLowerCase(),
        task,
        action: outcome.action,
        status: outcome.status,
        output: outcome.output,
        errorMessage: outcome.errorMessage ?? null,
        durationMs: outcome.durationMs ?? null,
      });
      if (outcome.status === 'completed' || outcome.status === 'failed') {
        await completeTaskAssignment(db as never, {
          agentId,
          task,
          status: outcome.status,
          output: outcome.output,
          errorMessage: outcome.errorMessage ?? null,
        });
      }
    },
    async fetchTasks(statuses) {
      let query = db
        .from('ai_tasks')
        .select(
          'id,agent_type,status,title,description,command,tool_name,tool_input,tool_output,dispatch_recovery,plan_json,attempts,max_attempts,started_at,created_at,updated_at,requires_approval,approval_status,studio_run_id,studio_run_step_id,tenant_id,user_id,requested_by,trace_id,correlation_id,result_json,error_message',
        )
        .eq('agent_type', agentType)
        .in('status', [...statuses]);
      // Restrict the drain before pagination, leaving recovery scans intact.
      if (statuses.every(status => status === 'pending' || status === 'queued' || status === 'planning')) {
        query = query.is('studio_run_id', null).is('studio_run_step_id', null)
          .is('tool_input->>__executionMode', null).is('tool_input->>__studioBoundBeforeDispatch', null)
          .is('tool_input->>__unifiedTaskId', null);
      }
      const { data, error } = await query.order('created_at', { ascending: true });
      if (error) throw new Error(`${agentType}_FETCH_FAILED: ${error.message}`);
      return (data ?? []) as LizzyTaskRow[];
    },
    async updateTask(id, patch, guard) {
      let query = db
        .from('ai_tasks')
        .update(patch)
        .eq('id', id)
        .eq('agent_type', agentType)
        .eq('status', guard.expectedStatus);
      if (guard.expectedAttempts !== undefined) {
        query =
          guard.expectedAttempts === null
            ? query.is('attempts', null)
            : query.eq('attempts', guard.expectedAttempts);
      }
      if (guard.expectedUpdatedAt !== undefined) {
        query = guard.expectedUpdatedAt === null ? query.is('updated_at', null)
          : query.eq('updated_at', guard.expectedUpdatedAt);
      }
      if (guard.expectedToken !== undefined) query = query.eq('execution_token', guard.expectedToken);
      const { data, error } = await query.select('id').maybeSingle();
      if (error) throw new Error(`${agentType}_UPDATE_FAILED: ${error.message}`);
      return Boolean(data);
    },
  };
}

export function createSupabaseLizzyStore(db: SupabaseClient): LizzyTaskStore {
  return createSupabaseLaneStore(db, 'LIZZY');
}

export type LizzyExecutionResult = {
  ok: boolean;
  executed: boolean;
  status: 'completed' | 'running' | 'failed' | 'blocked' | 'approval_required' | 'advisory';
  message: string;
  tool?: string | null;
  provider?: string;
  payload?: unknown;
  traceId?: string | null;
};

export type LizzyExecutor = (
  command: string,
  context: {
    agent: AiLaneAgent;
    actorId: string;
    idempotencyKey: string;
    actorRoles: readonly string[];
    tenantId?: string | null;
    correlationId?: string | null;
    approvalGranted?: boolean;
    commandContext?: Record<string, unknown>;
  },
) => Promise<LizzyExecutionResult>;

export type LizzyEngineDeps = {
  /** Defaults to the canonical runtime (`executeAICommand`), lazily imported. */
  execute?: LizzyExecutor;
  actorRoles?: readonly string[];
  /** Resolve the roles of the task's owner (requested_by ?? user_id) when
   * no explicit actorRoles are supplied. The lane drains execute a task
   * under its owner's authority — the same contract as /api/paris/execute,
   * which passes the actor's effectiveRoles. Without this, the drain ran
   * every lane with actorRoles [] and the tool executor's role gate refused
   * every role-gated tool ("Authenticated role is not authorized for this
   * tool"), so ELLIE/LIZZY/ZORA crew pieces could never complete. */
  resolveActorRoles?: (task: LizzyTaskRow) => Promise<readonly string[]>;
  approvalGranted?: boolean;
  now?: () => Date;
  /** Hosting budget of the calling tick (ms epoch). A crew review is
   * claimed only when the host's remaining budget covers the review's
   * full provider window plus the finish margin (the drain chain in
   * lib/ai/deadline-chain.ts) — a review claimed later than that dies
   * with its host mid-generation and orphans: the reaper rescues the
   * piece, but binding then refuses the post-verdict completion, so
   * the review is discarded either way (Dec 27, 2026). Hosts that
   * cannot host a review (the 60s agent-queue-drain route, detached
   * in-process triggers) pass a deadline already inside the
   * requirement, so crew pieces stay queued — unattempted — for the
   * ai-lanes-drain tick that can host them. Undefined = no hosting
   * contract (direct/unit callers keep the pre-chain behavior). */
  hostDeadlineAt?: number;
};

/** Production executor: the canonical AI runtime. Engineering commands
 * planned by that runtime route to the owned `studio.engineering.execute`
 * tool — never to OwnEngine. */
const defaultExecute: LizzyExecutor = async (command, context) => {
  const { executeAICommand } = await import('@/lib/ai/runtime/command-executor');
  const adminOrigin = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'https://admin.elevateforhumanity.org';
  return executeAICommand(command, {
    agent: context.agent,
    agentLabel: context.agent,
    actorId: context.actorId,
    idempotencyKey: context.idempotencyKey,
    actorRoles: context.actorRoles,
    tenantId: context.tenantId ?? null,
    correlationId: context.correlationId ?? null,
    approvalGranted: context.approvalGranted === true,
    adminOrigin,
    appOrigin: process.env.NEXT_PUBLIC_APP_URL ?? adminOrigin,
    commandContext: context.commandContext,
  });
};

export function commandFromLizzyTask(task: LizzyTaskRow): string {
  if (typeof task.command === 'string' && task.command.trim()) return task.command.trim();
  const steps = task.plan_json?.steps;
  const fromPlan = Array.isArray(steps)
    ? steps.find((step) => typeof step?.input_json?.command === 'string')?.input_json?.command
    : null;
  if (typeof fromPlan === 'string' && fromPlan.trim()) return fromPlan.trim();
  return `${task.title ?? ''} ${task.description ?? ''}`.trim();
}

export type LizzyTaskOutcome =
  | { outcome: 'completed'; taskId: string; tool: string | null }
  | { outcome: 'failed' | 'blocked'; taskId: string; reason: string }
  | { outcome: 'awaiting_approval'; taskId: string; reason: string }
  | { outcome: 'still_running'; taskId: string; tool: string | null }
  | { outcome: 'permission_refused'; taskId: string; tool: string; reason: string }
  | { outcome: 'not_claimed' | 'ownership_lost'; taskId: string };

function eligibleForDrain(task: LizzyTaskRow, agent: AiLaneAgent = 'LIZZY'): boolean {
  if (task.agent_type !== agent || !LIZZY_CLAIMABLE_STATUSES.some(status => task.status === status)) {
    return false;
  }
  // Studio marks automatic tasks before writing their steps. Its runner must
  // finish the audit and execute with the authenticated operator's context.
  if (task.tool_output?.repairId != null || task.tool_output?.jobId != null ||
      task.dispatch_recovery?.repair_id != null) return false;
  if (task.tool_input?.__executionMode != null || task.tool_input?.__studioBoundBeforeDispatch != null ||
      task.studio_run_id != null || task.studio_run_step_id != null || task.requires_approval ||
      (task.approval_status != null && task.approval_status !== 'not_required')) return false;
  const attempts = task.attempts ?? 0;
  const ceiling = task.max_attempts ?? 3;
  return Number.isSafeInteger(attempts) && attempts >= 0 &&
    Number.isSafeInteger(ceiling) && attempts < ceiling;
}

/**
 * The one drain-eligibility definition, exported for the watchdogs
 * (Jan 1, 2027): the LIZZY feed-health evaluator counts claimable
 * backlog through this same predicate, so the watchdog can never
 * again charge a lane with work its drain is forbidden to claim
 * (the false LIZZY_BACKLOG_STALE that pinned her at 'error' while
 * she was completing work). Any future eligibility change lands
 * here once and both sides move together.
 */
export const isDrainEligibleTask = eligibleForDrain;

/** Crew check-in cadence (owner ruling, Dec 27, 2026): a claimed crew
 * piece must check in while it executes, not just at claim and finish —
 * otherwise a context that dies mid-review is indistinguishable from a
 * slow, living review, and its row sits `running` forever. The beat
 * touches only `updated_at`, fenced on the claim's status + attempts +
 * execution token (the same fence finish() uses), so a beat can never
 * resurrect or overwrite a piece that was finished, failed, or reaped
 * first: the update simply matches zero rows. 30s is one tenth of the
 * orphan reaper's 300s stale bound (crew-review.ts
 * PARIS_CREW_ORPHAN_STALE_MS) and one seventh of the review's 210s
 * provider window — a living piece would have to miss ten consecutive
 * beats, spanning longer than any context that can hold it, before the
 * reaper can call it silent. Mirrors the phase-job heartbeat pattern in
 * lib/ai/runtime/repair-phase-worker.ts. */
export const PARIS_CREW_HEARTBEAT_MS = 30_000;

export function startCrewHeartbeat(
  store: LizzyTaskStore,
  taskId: string,
  fence: { expectedAttempts: number; expectedToken: string },
  now: () => Date = () => new Date(),
  intervalMs: number = PARIS_CREW_HEARTBEAT_MS,
): () => void {
  const heartbeat = setInterval(() => {
    void store.updateTask(taskId, { updated_at: now().toISOString() }, {
      expectedStatus: 'running',
      expectedAttempts: fence.expectedAttempts,
      expectedToken: fence.expectedToken,
    }).catch(() => { /* a missed beat is evidence for the reaper, never a review failure */ });
  }, intervalMs);
  heartbeat.unref?.();
  return () => clearInterval(heartbeat);
}

/**
 * Claim and execute one LIZZY task end-to-end. Returns a typed outcome;
 * every terminal outcome is recorded on the task row before returning.
 */
export async function executeLaneTask(
  store: LizzyTaskStore,
  task: LizzyTaskRow,
  deps: LizzyEngineDeps = {},
  agent: AiLaneAgent = store.agentType ?? 'LIZZY',
): Promise<LizzyTaskOutcome> {
  const now = deps.now ?? (() => new Date());
  const execute = deps.execute ?? defaultExecute;
  const role = AI_LANE_ROLES[agent];
  const engineId = AI_LANE_ENGINE_IDS[agent];

  if (!eligibleForDrain(task, agent)) return { outcome: 'not_claimed', taskId: task.id };

  // --- Hosting contract for crew reviews (see hostDeadlineAt) ---
  // Checked BEFORE the claim: a piece this host cannot outlive is
  // never attempted, so it is never orphaned and never binding-refused
  // after the fact — it simply waits for a host that fits it.
  if (
    deps.hostDeadlineAt !== undefined &&
    task.correlation_id?.startsWith('paris-repair:') &&
    task.correlation_id.includes(':run:') &&
    deps.hostDeadlineAt - now().getTime() < elevateRequestTimeoutMs() + CREW_REVIEW_FINISH_MARGIN_MS
  ) {
    return { outcome: 'not_claimed', taskId: task.id };
  }

  // --- Permission gate (owner orders, Jan 1, 2027) ---
  // Before the claim: if the task's required tool is determinable
  // (a crew review, ELLIS's census, an explicit tool_name, or the
  // tool the planner selects for its command) and the lane's
  // ai_agents.permissions map does not permit it, this lane does
  // not execute the task. The task stays waiting — no claim, no
  // status change — and the refusal is recorded in the lane's
  // feed/heartbeat metadata as a named setup item. A refusal never
  // throws, so it can never crash the drain. The retired-provider
  // tool is exempt: its rows keep the honest post-claim failure
  // below instead of waiting forever on a map that will never
  // list a retired tool.
  if (store.checkToolPermission) {
    const isCrewReview =
      task.correlation_id?.startsWith('paris-repair:') && task.correlation_id.includes(':run:');
    const prePlanCommand = commandFromLizzyTask(task);
    const prePlanned = prePlanCommand
      ? planAIToolFromCommand(prePlanCommand, {
          toolName: task.tool_name ?? undefined,
          toolInput: task.tool_input ?? undefined,
        })
      : null;
    const requiredTool = isCrewReview
      ? 'paris.crew.review'
      : task.tool_name === RETIRED_OPENHANDS_TOOL
        ? null
        : (task.tool_name ?? prePlanned?.name ?? null);
    if (requiredTool) {
      let decision: { permitted: boolean; reason?: string } | null = null;
      try {
        decision = await store.checkToolPermission(agent, requiredTool);
      } catch {
        // A gate that cannot read its map must not strand the
        // drain: the task proceeds under the pre-map behavior and
        // the watchdog's missing/stale heartbeat is the signal.
        decision = null;
      }
      if (decision && !decision.permitted) {
        const reason = decision.reason ?? `${agent}_PERMISSION_OUT_OF_SCOPE: ${requiredTool}`;
        try {
          await store.recordPermissionRefusal?.(agent, task.id, requiredTool, reason);
        } catch { /* recording is isolated; the refusal stands */ }
        return { outcome: 'permission_refused', taskId: task.id, tool: requiredTool, reason };
      }
    }
  }

  // --- Claim (optimistic fence on status + attempts) ---
  const attempts = Number(task.attempts ?? 0);
  const startedAt = now().toISOString();
  const token = crypto.randomUUID();
  const claimed = await store.updateTask(
    task.id,
    {
      status: 'running',
      started_at: startedAt,
      execution_token: token,
      completed_at: null,
      attempts: attempts + 1,
      updated_at: startedAt,
    },
    { expectedStatus: task.status, expectedAttempts: task.attempts ?? null, expectedUpdatedAt: task.updated_at ?? null },
  );
  if (!claimed) return { outcome: 'not_claimed', taskId: task.id };

  // Dead-table rewire: the claim is recorded as an assignment
  // (agent_task_assignments). Failure-isolated — the writers never
  // throw, and a recording failure never affects the claim.
  try {
    await store.recordAssignment?.(task);
  } catch { /* recording is isolated; the claim stands */ }
  const claimedAtMs = now().getTime();
  const recordTerminal = async (
    status: 'completed' | 'failed' | 'blocked',
    action: string,
    extra: { output?: unknown; errorMessage?: string | null } = {},
  ): Promise<void> => {
    try {
      await store.recordActivity?.(task, {
        status,
        action,
        output: extra.output,
        errorMessage: extra.errorMessage ?? null,
        durationMs: now().getTime() - claimedAtMs,
      });
    } catch { /* recording is isolated; the outcome stands */ }
  };

  const finish = async (
    patch: Record<string, unknown>,
  ): Promise<boolean> =>
    store.updateTask(task.id, patch, {
      expectedStatus: 'running', expectedAttempts: attempts + 1, expectedToken: token,
    });
  const lost = { outcome: 'ownership_lost', taskId: task.id } as const;

  const fail = async (
    status: 'failed' | 'blocked',
    reason: string,
    extra: Record<string, unknown> = {},
  ): Promise<LizzyTaskOutcome> => {
    if (!await finish({
      status,
      error_message: reason.slice(0, 2000),
      result_json: {
        ...(task.result_json ?? {}),
        ok: false,
        engine: engineId,
        agent,
        role,
        reason,
        ...extra,
      },
      ...(typeof extra.repairId === 'string' ? {tool_output: {repairId: extra.repairId, receiptUnverified: true}} : {}),
      completed_at: status === 'failed' ? now().toISOString() : null,
      updated_at: now().toISOString(),
    })) return lost;
    await recordTerminal(status, typeof extra.tool === 'string' ? extra.tool : (task.tool_name ?? 'execute'), {
      errorMessage: reason,
    });
    return { outcome: status, taskId: task.id, reason };
  };

  // --- Retired provider: fail honestly, never dispatch ---
  if (task.tool_name === RETIRED_OPENHANDS_TOOL) {
    return fail(
      'failed',
      `${agent}_OWN_ENGINE_RETIRED: this task is pinned to openhands.execute, a retired provider with no execution path. It was not dispatched. Create a new task so the planner routes it to the owned studio.engineering.execute path.`,
      { tool: RETIRED_OPENHANDS_TOOL, dispatched: false },
    );
  }

  const command = commandFromLizzyTask(task);
  if (!command) {
    return fail('failed', `${agent}_EMPTY_COMMAND: task carries no command, title, or description to execute.`);
  }

  // ELLIS's lane-internal census: a read-only database census /
  // health verification executed with the platform's own admin
  // client (lib/ai/ellis/infrastructure.ts), bound into the store
  // the same way crew reviews are. Census tasks never route
  // through the generic planner — their tool IS the census.
  if (agent === 'ELLIS' && task.tool_name === ELLIS_CENSUS_TOOL) {
    if (!store.executeEllisCensus) return fail('blocked', 'ELLIS_CENSUS_UNAVAILABLE');
    try {
      const censused = await store.executeEllisCensus({ ...task, execution_token: token });
      if (!censused.ok || !censused.executed || censused.status !== 'completed' ||
          censused.tool !== ELLIS_CENSUS_TOOL) {
        return fail('blocked', 'ELLIS_CENSUS_UNVERIFIED: the census did not produce a verified result.', {
          tool: ELLIS_CENSUS_TOOL,
        });
      }
      if (!await finish({ status: 'completed', completed_at: now().toISOString(), error_message: null,
        result_json: { ...(task.result_json ?? {}), ok: true, engine: engineId, agent, role,
          executed: true, status: 'completed', tool: censused.tool, message: censused.message, provider: censused.provider },
        tool_output: censused.payload ?? null, tool_name: censused.tool, updated_at: now().toISOString(),
      })) return lost;
      await recordTerminal('completed', ELLIS_CENSUS_TOOL, { output: censused.payload ?? null });
      return { outcome: 'completed', taskId: task.id, tool: censused.tool };
    } catch (error) {
      return fail('failed', error instanceof Error ? error.message : 'ELLIS_CENSUS_FAILED', {
        tool: ELLIS_CENSUS_TOOL,
      });
    }
  }

  // Crew reviews use a current-run, owner- and token-bound internal reader.
  // Interactive HTTP tools cannot supply background review authentication.
  if (task.correlation_id?.startsWith('paris-repair:') && task.correlation_id.includes(':run:')) {
    if (!store.reviewCrewTask) return fail('blocked', 'PARIS_CREW_REVIEW_UNAVAILABLE');
    // Check in while the review executes (owner ruling, Dec 27, 2026):
    // the heartbeat keeps updated_at fresh for exactly the claim's
    // token, so the orphan reaper's silence test measures a dead
    // context, never a slow review. Stopped before any finish write.
    const stopHeartbeat = startCrewHeartbeat(store, task.id, { expectedAttempts: attempts + 1, expectedToken: token }, now);
    try {
      let reviewed: LizzyExecutionResult;
      try {
        reviewed = await store.reviewCrewTask({ ...task, execution_token: token });
      } finally {
        stopHeartbeat();
      }
      const prefix = { ELLIE: 'ACCEPTANCE', ELLIS: 'INFRASTRUCTURE', LIZZY: 'LANDING', ZORA: 'RULES' }[agent];
      if (!reviewed.ok || !reviewed.executed || reviewed.status !== 'completed' ||
          reviewed.tool !== 'paris.crew.review' || !new RegExp(`^${prefix} (CLEAR|BLOCKING)\\b`).test(reviewed.message)) {
        return fail('blocked', 'PARIS_CREW_REVIEW_VERDICT_REQUIRED');
      }
      if (!await finish({ status: 'completed', completed_at: now().toISOString(), error_message: null,
        result_json: { ...(task.result_json ?? {}), ok: true, engine: engineId, agent, role,
          executed: true, status: 'completed', tool: reviewed.tool, message: reviewed.message, provider: reviewed.provider },
        tool_output: reviewed.payload ?? null, tool_name: reviewed.tool, updated_at: now().toISOString(),
      })) return lost;
      await recordTerminal('completed', reviewed.tool ?? 'paris.crew.review', {
        output: reviewed.payload ?? null,
      });
      return { outcome: 'completed', taskId: task.id, tool: reviewed.tool };
    } catch (error) {
      return fail('blocked', error instanceof Error ? error.message : 'PARIS_CREW_REVIEW_FAILED');
    }
  }

  // --- Plan against the real tool registry; refuse what Lizzy may not run ---
  const plannedTool = planAIToolFromCommand(command, {
    toolName: task.tool_name ?? undefined,
    toolInput: task.tool_input ?? undefined,
  });
  if (plannedTool) {
    const tool = getAITool(plannedTool.name);
    if (!tool) {
      return fail('failed', `${agent}_TOOL_NOT_REGISTERED: planned tool ${plannedTool.name} is not in the AI tool registry.`, {
        tool: plannedTool.name,
      });
    }
    if (!canAgentUseTool(tool, agent)) {
      return fail(
        'blocked',
        `${agent}_TOOL_NOT_PERMITTED: tool ${tool.name} is outside the registered capabilities for agent ${agent} in lane role ${role} (allowed: ${tool.allowedAgents.join(', ')}).`,
        { tool: tool.name },
      );
    }
    if (tool.approvalRequired && deps.approvalGranted !== true) {
      if (!await finish({
        status: 'awaiting_approval',
        requires_approval: true,
        approval_status: 'pending',
        approval_reason: `${agent} engine: human approval required for ${tool.name}.`,
        tool_name: tool.name,
        error_message: null,
        updated_at: now().toISOString(),
      })) return lost;
      return {
        outcome: 'awaiting_approval',
        taskId: task.id,
        reason: `Approval required for ${tool.name}`,
      };
    }
  }

  // --- Execute through the canonical runtime ---
  const actorId = task.requested_by ?? task.user_id ?? `${agent.toLowerCase()}-engine`;
  if (agent !== 'LIZZY' && [task.tool_name, plannedTool?.name].includes('studio.engineering.execute')) {
    return fail('blocked', `${agent}_TOOL_NOT_PERMITTED: engineering/repair is PARIS work, not ${role}.`, { tool: 'studio.engineering.execute' });
  }
  if ([task.tool_name, plannedTool?.name].includes('studio.engineering.execute') &&
      (!task.user_id || actorId !== task.user_id || plannedTool?.name !== 'studio.engineering.execute')) {
    return fail('blocked', `${agent}_REPAIR_OWNER_MISMATCH: engineering dispatch requires the task owner.`);
  }
  let result: LizzyExecutionResult;
  const actorRoles = deps.actorRoles?.length
    ? deps.actorRoles
    : deps.resolveActorRoles
      ? await deps.resolveActorRoles(task).catch(() => [] as readonly string[])
      : [];
  try {
    result = await execute(command, {
      agent,
      actorId,
      idempotencyKey: `devstudio:${task.id}:${plannedTool?.name ?? 'advisory'}`,
      actorRoles,
      tenantId: task.tenant_id ?? null,
      correlationId: task.trace_id ?? task.correlation_id ?? task.id,
      approvalGranted: deps.approvalGranted === true,
      commandContext: {
        toolName: task.tool_name ?? undefined,
        toolInput: task.tool_input ?? {},
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const capabilityBlocked =
      /PAID_INFERENCE_AUTHORIZATION_REQUIRED|API[_\s-]?(?:KEY|TOKEN).*(?:MISSING|NOT CONFIGURED|REQUIRED)|NO CREDENTIALS|CAPABILITY.*NOT CONNECTED/i.test(
        message,
      );
    return fail(
      capabilityBlocked ? 'blocked' : 'failed',
      capabilityBlocked
        ? `${agent}_CAPABILITY_UNAVAILABLE: ${message}`
        : `${agent}_EXECUTION_ERROR: ${message}`,
    );
  }

  if (result.status === 'approval_required') {
    if (!await finish({
      status: 'awaiting_approval',
      requires_approval: true,
      approval_status: 'pending',
      approval_reason: result.message,
      tool_name: result.tool ?? task.tool_name,
      updated_at: now().toISOString(),
    })) return lost;
    return { outcome: 'awaiting_approval', taskId: task.id, reason: result.message };
  }

  if (!result.ok) {
    const blocked = result.status === 'blocked';
    return fail(blocked ? 'blocked' : 'failed', result.message, {
      tool: result.tool ?? null,
      executed: result.executed,
      trace_id: result.traceId ?? null,
    });
  }

  // The engineering route acknowledges a repair ID. Even a synchronous
  // success must wait for the monitor to match its owner and certify release.
  const repairId = (result.payload as { repairId?: unknown } | null)?.repairId;
  const engineering = [task.tool_name, plannedTool?.name, result.tool].includes('studio.engineering.execute');
  if (engineering && (!task.user_id || actorId !== task.user_id ||
      plannedTool?.name !== 'studio.engineering.execute' || result.tool !== plannedTool.name ||
      typeof repairId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(repairId))) {
    return fail('blocked', `${agent}_REPAIR_RECEIPT_UNVERIFIED: inspect the original dispatch before retrying.`,
      { trace_id: result.traceId ?? null, ...(typeof repairId === 'string' ? {repairId} : {}) });
  }
  if ((!engineering && repairId != null) ||
      (plannedTool && (result.tool !== plannedTool.name || !result.executed || result.status === 'advisory'))) {
    return fail('blocked', `${agent}_EXECUTION_UNVERIFIED: the result does not prove the requested tool ran.`,
      { trace_id: result.traceId ?? null });
  }
  if (engineering || result.status === 'running') {
    if (!await finish({
      status: 'running',
      result_json: {
        ...(task.result_json ?? {}),
        ok: true,
        engine: engineId,
        agent,
        role,
        executed: engineering ? false : result.executed,
        status: 'running',
        message: result.message,
        tool: result.tool ?? null,
        trace_id: result.traceId ?? null,
      },
      tool_output: result.payload ?? null,
      tool_name: result.tool ?? task.tool_name,
      updated_at: now().toISOString(),
    })) return lost;
    return { outcome: 'still_running', taskId: task.id, tool: result.tool ?? null };
  }

  if (!await finish({
    status: 'completed',
    completed_at: now().toISOString(),
    error_message: null,
    result_json: {
      ...(task.result_json ?? {}),
      ok: true,
      engine: engineId,
      agent,
      role,
      executed: result.executed,
      status: result.status,
      message: result.message,
      tool: result.tool ?? null,
      provider: result.provider ?? null,
      trace_id: result.traceId ?? null,
    },
    tool_output: result.payload ?? null,
    tool_name: result.tool ?? task.tool_name,
    updated_at: now().toISOString(),
  })) return lost;
  await recordTerminal('completed', result.tool ?? task.tool_name ?? 'execute', {
    output: result.payload ?? null,
  });
  return { outcome: 'completed', taskId: task.id, tool: result.tool ?? null };
}

export type LizzyDrainSummary = {
  claimed: number;
  completed: number;
  failed: number;
  blocked: number;
  awaitingApproval: number;
  stillRunning: number;
  /** Tasks left waiting because their required tool is outside the
   * lane's permission map (Jan 1, 2027). Not claimed, not failed —
   * the refusal is recorded in the lane's feed metadata. */
  permissionRefused: number;
  outcomes: LizzyTaskOutcome[];
};

/**
 * Drain the claimable LIZZY queue. This is the runner registration that
 * makes "LIZZY" an engine instead of a label: the platform autopilot
 * calls it on every tick.
 */
export async function drainLaneQueue(
  store: LizzyTaskStore,
  deps: LizzyEngineDeps = {},
  limit = 10,
  agent: AiLaneAgent = store.agentType ?? 'LIZZY',
): Promise<LizzyDrainSummary> {
  const rows = await store.fetchTasks(LIZZY_CLAIMABLE_STATUSES);
  const summary: LizzyDrainSummary = {
    claimed: 0,
    completed: 0,
    failed: 0,
    blocked: 0,
    awaitingApproval: 0,
    stillRunning: 0,
    permissionRefused: 0,
    outcomes: [],
  };
  for (const row of rows.filter((row) => eligibleForDrain(row, agent)).slice(0, Math.max(1, limit))) {
    const outcome = await executeLaneTask(store, row, deps, agent);
    summary.outcomes.push(outcome);
    if (outcome.outcome === 'permission_refused') {
      summary.permissionRefused += 1;
      continue;
    }
    if (outcome.outcome === 'not_claimed') continue;
    summary.claimed += 1;
    if (outcome.outcome === 'completed') summary.completed += 1;
    else if (outcome.outcome === 'failed') summary.failed += 1;
    else if (outcome.outcome === 'blocked') summary.blocked += 1;
    else if (outcome.outcome === 'awaiting_approval') summary.awaitingApproval += 1;
    else if (outcome.outcome === 'still_running') summary.stillRunning += 1;
  }
  return summary;
}


export async function executeLizzyTask(
  store: LizzyTaskStore,
  task: LizzyTaskRow,
  deps: LizzyEngineDeps = {},
): Promise<LizzyTaskOutcome> {
  return executeLaneTask(store, task, deps, 'LIZZY');
}

export async function drainLizzyQueue(
  store: LizzyTaskStore,
  deps: LizzyEngineDeps = {},
  limit = 10,
): Promise<LizzyDrainSummary> {
  return drainLaneQueue(store, deps, limit, 'LIZZY');
}

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAiTask } from '@/lib/devstudio/os/task-runner';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { runWithPaidInferenceContext } from '@/lib/ai/paid-inference-context';
import { planBrowserTurn } from '@/lib/devstudio/browser-planner';
import { browserConfiguration } from '@/lib/devstudio/browser-configuration';
import {
  enableBrowserFrameRecording,
  syncBrowserFramesToRun,
} from '@/lib/devstudio/browser-frame-recording';
import { hydrateProcessEnv } from '@/lib/secrets';
import { listInvictaVaultItems, useInvictaVaultItem } from './vault';
import {
  executeCustomerBrowserJob,
  type BrowserJob,
  type BrowserJobDeps,
  type BrowserJobStore,
  type BrowserRuntime,
  type BrowserSessionRef,
  type BrowserTaskStore,
} from './customer-browser-executor';

/** Database-backed store for the browser customer job lane. No page
 * content, session token or customer secret is persisted here; only
 * the scoped session/task identities and immutable receipts, exactly
 * as the candidate and general ledgers. Session tokens live only in
 * the driving pass's memory — a later pass creates a fresh session
 * and rebinds it to the same task, the browser agent's own recovery. */
export function createCustomerBrowserStore(db: SupabaseClient<any>): BrowserJobStore {
  const transition = async (runId: string, ownerId: string, action: string, payload: unknown = {}) => {
    const { data, error } = await db.rpc('transition_invicta_browser_job_v1',
      { p_run_id: runId, p_owner_id: ownerId, p_action: action, p_payload: payload });
    if (error) throw new Error('INVICTA_BROWSER_TRANSITION_UNVERIFIED');
    return data as Record<string, unknown> | null;
  };
  async function row(runId: string, ownerId: string) {
    const { data, error } = await db.from('invicta_browser_jobs').select('*').eq('run_id', runId).eq('owner_id', ownerId).maybeSingle();
    if (error) throw new Error('INVICTA_BROWSER_LEDGER_UNAVAILABLE');
    return data as any;
  }
  return {
    async load(runId, ownerId) {
      const j = await row(runId, ownerId);
      if (!j || j.state === 'refunded') return null;
      return {
        runId: j.run_id, ownerId: j.owner_id, scope: j.scope, goal: j.goal,
        modelId: j.model_id, intensity: j.intensity, creditReceiptId: j.credit_receipt_id,
        creditCost: j.credit_cost, state: j.state, executionId: j.execution_id ?? null,
        sessionId: j.session_id ?? null, taskId: j.task_id ?? null,
        // Rows admitted before the work tier existed have no tier
        // column value to read beyond its 'browse' default.
        tier: j.tier === 'work' ? 'work' : 'browse',
        vaultItemId: typeof j.vault_item_id === 'string' ? j.vault_item_id : null,
        result: (j.result as BrowserJob['result']) ?? null,
      };
    },
    async verifyCredit(job) {
      const j = await row(job.runId, job.ownerId);
      if (!j || j.state === 'refunded' || j.credit_receipt_id !== job.creditReceiptId || j.credit_cost !== job.creditCost) return false;
      const { data, error } = await db.from('user_app_credit_ledger')
        .select('user_id,app_slug,credits_delta,metadata').eq('id', job.creditReceiptId).eq('user_id', job.ownerId).maybeSingle();
      const l = data as unknown as { user_id: string; app_slug: string; credits_delta: number; metadata: Record<string, unknown> } | null;
      return !error && !!l && l.user_id === job.ownerId && l.app_slug === 'invicta' && l.credits_delta === -job.creditCost && l.metadata?.invicta_run_id === job.runId;
    },
    async beginExecution(job) { const r = await transition(job.runId, job.ownerId, 'begin_execution'); return typeof r?.execution_id === 'string' ? r.execution_id : null; },
    async bindSession(job, sessionId, taskId) { return (await transition(job.runId, job.ownerId, 'bind_session', { executionId: job.executionId, sessionId, taskId }))?.ok === true; },
    async recordProgress(job, progress) { return (await transition(job.runId, job.ownerId, 'record_progress', { executionId: job.executionId, ...progress }))?.ok === true; },
    async recordCompleted(job, result) { return (await transition(job.runId, job.ownerId, 'complete', result))?.ok === true; },
    async refund(job, executionId) { return (await transition(job.runId, job.ownerId, 'refund', { executionId }))?.ok === true; },
    async fail(job, reason) { return (await transition(job.runId, job.ownerId, 'fail', { reason }))?.ok === true; },
  };
}

function runtimeConfig() {
  const { internalUrl, secret } = browserConfiguration(process.env);
  return { internalUrl, secret, configured: Boolean(internalUrl && secret) };
}

/** The Studio browser worker service as the app tier reaches it:
 * secret-gated session creation with the owner supplied by the
 * trusted caller (here, the ledger-fenced run owner), then per-session
 * bearer-token calls — the same contract the Admin browser panel's
 * session and agent routes use. */
export function createStudioBrowserRuntime(fetchImpl: typeof fetch = fetch): BrowserRuntime {
  const worker = () => {
    const config = runtimeConfig();
    if (!config.configured) throw new Error('INVICTA_BROWSER_RUNTIME_UNAVAILABLE');
    return config;
  };
  const bearer = (session: BrowserSessionRef) => ({ Authorization: `Bearer ${session.token}` });
  return {
    configured: () => runtimeConfig().configured,
    async createSession(ownerId) {
      const { internalUrl, secret } = worker();
      const response = await fetchImpl(`${internalUrl}/sessions`, {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(35_000),
        headers: { 'content-type': 'application/json', 'x-studio-browser-secret': secret },
        body: JSON.stringify({ ownerId }),
      });
      const payload = (await response.json().catch(() => null)) as { id?: unknown; token?: unknown } | null;
      if (!response.ok || typeof payload?.id !== 'string' || typeof payload?.token !== 'string') {
        throw new Error('INVICTA_BROWSER_SESSION_UNAVAILABLE');
      }
      return { id: payload.id, token: payload.token };
    },
    async identity(session) {
      const { internalUrl } = worker();
      const response = await fetchImpl(`${internalUrl}/sessions/${encodeURIComponent(session.id)}/identity`, {
        headers: bearer(session), cache: 'no-store', signal: AbortSignal.timeout(10_000),
      });
      const payload = (await response.json().catch(() => ({}))) as { ownerId?: unknown };
      if (!response.ok) throw new Error('INVICTA_BROWSER_SESSION_UNAVAILABLE');
      return { ownerId: typeof payload.ownerId === 'string' ? payload.ownerId : null };
    },
    async snapshot(session) {
      const { internalUrl } = worker();
      const response = await fetchImpl(`${internalUrl}/sessions/${encodeURIComponent(session.id)}/snapshot`, {
        headers: bearer(session), cache: 'no-store', signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json().catch(() => ({}))) as never;
      return { ok: response.ok, status: response.status, body };
    },
    async actions(session, actions) {
      const { internalUrl } = worker();
      const response = await fetchImpl(`${internalUrl}/sessions/${encodeURIComponent(session.id)}/actions`, {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(35_000),
        headers: { ...bearer(session), 'content-type': 'application/json' },
        body: JSON.stringify({ actions, actor: 'automation' }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; url?: string; durationMs?: number };
      return { ok: response.ok, status: response.status, body };
    },
  };
}

/** The bound browser.execute task as a store: created through the
 * canonical task runtime exactly as the browser agent route creates
 * it, then checkpointed by direct owner-scoped writes, exactly as the
 * route's own updateTask/appendLog helpers write it. */
export function createBrowserTaskStore(db: SupabaseClient<any>): BrowserTaskStore {
  const stepProjection = async (taskId: string, status: string, errorMessage?: string | null) => {
    // Best-effort mirror of the agent route's ai_task_steps writes;
    // the task row itself is the durable checkpoint.
    try {
      if (status === 'running') {
        await db.from('ai_task_steps').update({ status: 'completed', completed_at: new Date().toISOString() })
          .eq('task_id', taskId).eq('action_type', 'resolve');
        await db.from('ai_task_steps').update({ status: 'running', started_at: new Date().toISOString() })
          .eq('task_id', taskId).eq('action_type', 'execute');
      } else if (status === 'completed') {
        const now = new Date().toISOString();
        await db.from('ai_task_steps').update({ status: 'completed', completed_at: now })
          .eq('task_id', taskId).eq('action_type', 'execute');
        await db.from('ai_task_steps').update({ status: 'completed', started_at: now, completed_at: now })
          .eq('task_id', taskId).eq('action_type', 'record');
      } else if (status === 'failed') {
        await db.from('ai_task_steps').update({ status: 'failed', error_message: errorMessage ?? null, completed_at: new Date().toISOString() })
          .eq('task_id', taskId).eq('action_type', 'execute');
      }
    } catch { /* the task row remains the record */ }
  };
  return {
    async create(input) {
      const created = await createAiTask(
        db,
        {
          title: `Browser: ${input.command.slice(0, 120)}`,
          description: input.command,
          command: input.command,
          requestedBy: input.ownerId,
          toolName: 'browser.execute',
          toolInput: { task: input.command, sessionId: input.sessionId },
          executionMode: 'interactive',
          studioRunId: input.runId,
        },
        { actorRoles: [], tenantId: input.tenantId },
      );
      return { id: String(created.id) };
    },
    async load(taskId, ownerId) {
      const { data, error } = await db.from('ai_tasks')
        .select('id,status,approval_status,tool_input,result_json,tool_output,error_message,started_at,attempts,updated_at')
        .eq('id', taskId).eq('requested_by', ownerId).eq('tool_name', 'browser.execute').maybeSingle();
      if (error) throw new Error('INVICTA_BROWSER_TASK_UNAVAILABLE');
      return (data as never) ?? null;
    },
    async rebindSession(taskId, ownerId, sessionId) {
      const { data } = await db.from('ai_tasks').select('tool_input').eq('id', taskId).eq('requested_by', ownerId).maybeSingle();
      const toolInput = { ...((data as { tool_input?: Record<string, unknown> } | null)?.tool_input ?? {}), sessionId };
      const { error } = await db.from('ai_tasks').update({ tool_input: toolInput, updated_at: new Date().toISOString() })
        .eq('id', taskId).eq('requested_by', ownerId);
      if (error) throw new Error('INVICTA_BROWSER_TASK_UNAVAILABLE');
    },
    async update(taskId, ownerId, updates) {
      const { error } = await db.from('ai_tasks')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', taskId).eq('requested_by', ownerId);
      if (error) throw new Error('INVICTA_BROWSER_TASK_UNAVAILABLE');
      if (typeof updates.status === 'string') {
        await stepProjection(taskId, updates.status, typeof updates.error_message === 'string' ? updates.error_message : null);
      }
    },
    async appendLog(taskId, ownerId, tenantId, message, level) {
      await db.from('ai_task_logs').insert({ task_id: taskId, level, message, tenant_id: tenantId, user_id: ownerId });
    },
  };
}

/**
 * The dedicated browser-job worker entrypoint. It has no shell and no
 * Admin panel: it opens an isolated browser session owned by the
 * customer, plans with the canonical browser planner billed against
 * the bound task, executes validated actions on the Studio browser
 * service, checkpoints every step on the task record the live feed
 * reads, and settles through the lane's transition RPC — verified
 * completion from the task record, refund only before a session is
 * bound, truthful failure with its named reason after it. A pass that
 * finds another driver live on the task settles nothing. A work-tier
 * pass that returns 'awaiting_confirmation' also settles nothing:
 * the job is parked at its checkpoint for the customer's own
 * confirmation of a payment step, and a later drain pass resumes it.
 */
export async function runCustomerBrowserJob(db: SupabaseClient<any>, runId: string, ownerId: string) {
  await hydrateProcessEnv().catch(() => undefined);
  const store = createCustomerBrowserStore(db);
  const job = await store.load(runId, ownerId);
  if (!job) throw new Error('INVICTA_BROWSER_MISSING');
  const { internalUrl } = runtimeConfig();
  let lastFrameSyncAt = 0;
  const deps: BrowserJobDeps = {
    store,
    runtime: createStudioBrowserRuntime(fetch),
    planner: (input) => runWithPaidInferenceContext(input.taskId, () =>
      planBrowserTurn({
        command: input.command, instructions: input.instructions,
        snapshot: input.snapshot, history: input.history,
      })),
    tasks: createBrowserTaskStore(db),
    vault: {
      // The label comes from the metadata-only list (never the
      // sealed payload); the payload itself is opened by the
      // vault's own use door, which ledgers the use with the actor
      // named. Only 'login' items can sign a job in.
      async use(ownerId, itemId, actor) {
        const items = await listInvictaVaultItems(db, ownerId).catch(() => []);
        const meta = items.find((item) => item.id === itemId);
        if (!meta || meta.kind !== 'login') return null;
        const payload = await useInvictaVaultItem(db, ownerId, itemId, actor).catch(() => null);
        if (!payload) return null;
        return { label: meta.label, username: payload.username, secret: payload.secret };
      },
    },
    confirmations: {
      async list(runId, owner) {
        const { data, error } = await db.from('studio_run_events')
          .select('payload')
          .eq('run_id', runId)
          .eq('event_type', 'invicta.browser.payment_confirmed')
          .order('id', { ascending: true })
          .limit(50);
        if (error || !data) return [];
        return (data as Array<{ payload: Record<string, unknown> | null }>)
          .map((row) => row.payload?.confirmation_id)
          .filter((id): id is string => typeof id === 'string');
      },
    },
    frames: {
      enable: (session) => {
        if (!internalUrl) return;
        void enableBrowserFrameRecording({ workerUrl: internalUrl, sessionId: session.id, sessionToken: session.token });
      },
      sync: async ({ runId: syncRunId, userId, session, force }) => {
        if (!internalUrl) return;
        const now = Date.now();
        if (!force && now - lastFrameSyncAt < 10_000) return;
        lastFrameSyncAt = now;
        await syncBrowserFramesToRun(db, {
          workerUrl: internalUrl, sessionId: session.id, sessionToken: session.token,
          runId: syncRunId, userId,
        }).catch(() => null);
      },
    },
    tenantId: (id) => resolveTenantIdForUser(id).catch(() => null),
    now: () => Date.now(),
  };
  try {
    return await executeCustomerBrowserJob(deps, runId, ownerId);
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'INVICTA_BROWSER_EXECUTION_ACTIVE') {
      // Another driver holds the bound task inside its liveness
      // window. Settle nothing; the run stays exactly as it is.
      return { status: 'active' as const };
    }
    // Settle the job truthfully before surfacing the failure. The SQL
    // refund permits only a provably pre-execution failure (no session
    // or task ever bound); anything later is recorded as a failure
    // with its reason, so the run never sits non-terminal and credits
    // are never returned for work that may already have run.
    const reason = cause instanceof Error && /^INVICTA_BROWSER_[A-Z0-9_]{1,64}$/.test(cause.message)
      ? cause.message : 'INVICTA_BROWSER_EXECUTION_FAILED';
    try {
      const current = await store.load(runId, ownerId).catch(() => null);
      if (current) {
        const refunded = await store.refund(current, current.executionId).catch(() => false);
        if (!refunded && current.state === 'executing') await store.fail(current, reason).catch(() => undefined);
      }
    } catch { /* the original failure is the one that matters */ }
    throw cause;
  }
}

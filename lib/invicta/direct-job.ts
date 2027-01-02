import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { getInvictaAccess, type InvictaAccess } from './access';
import { getInvictaSessionLimit } from './sessions';
import { getInvictaWorkspace, type InvictaCustomerWorkspace } from './provisioning';
import { isWorkspaceInspectionGoal } from './customer-workspace-inspection';
import { recordChatMessage } from './hub';
import { isInvictaIntensity, isInvictaModelId, type InvictaModelId, type InvictaIntensity } from './model-catalog';
import type { InvictaEnvironmentId } from './environments';

export type InvictaJobKind = 'studio' | 'browser';

export type DirectInvictaJobResult =
  | {
      ok: true;
      runId: string;
      kind: InvictaJobKind;
      /** Browser jobs only: the admitted tier ('browse' | 'work'). */
      tier?: string;
      creditCost: number;
      creditReceiptId?: string;
      creditBalance: number | null;
      model: InvictaModelId | null;
      intensity: InvictaIntensity | null;
      environment: InvictaEnvironmentId;
      plan: {
        id: string;
        goal: string;
        status: string;
        stepCount: number;
        steps: Array<{ order: number; title: string; runner: string | null; status: string }>;
      };
      target: {
        repo: string | null;
        repoUrl: string | null;
        supabaseProjectRef: string | null;
        supabaseProjectName: string | null;
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      workspaceStatus?: string;
      upgradeUrl?: string;
      /**
       * The credit purse an INSUFFICIENT_CREDITS refusal names
       * ('regular' for Studio lanes, 'work' for the Browser lane) —
       * the two purses never pool, so the buy prompt must offer the
       * purse that is actually exhausted (owner ruling, Dec 28, 2026).
       */
      purse?: 'regular' | 'work';
      connectUrl?: string;
      activeSessions?: number;
      sessionLimit?: number | null;
      /** The job was parked as a durable waiting run (see below). */
      waiting?: boolean;
      runId?: string;
      missingConnections?: string[];
    };

type DirectInvictaJobInput = {
  goal: string; kind: InvictaJobKind; targetContext?: string;
  model?: InvictaModelId | null; intensity?: InvictaIntensity | null;
  environment?: InvictaEnvironmentId | null; spaceId?: string | null; goalId?: string | null;
  access?: InvictaAccess | null; requestId?: string | null;
  candidatePath?: string | null; candidateBaseSha?: string | null;
  /** Browser jobs only: 'browse' (read-only) or 'work' (transacting
   * tier), plus the customer's own vault login item the work tier
   * may sign in with. The jobs door has already decided the tier
   * permissions before admission is reached. */
  browserTier?: 'browse' | 'work'; browserVaultItemId?: string | null;
};

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/**
 * Which workspace connections a job still needs, in the customer's
 * words. Empty when the workspace is fully ready. Connecting accounts
 * is an OPTIONAL plug-in (Elizabeth's ruling, Dec 26, 2026): it is
 * only ever asked for at the point a specific job needs the workspace,
 * never as a precondition for using the Studio.
 */
export function missingWorkspaceConnections(
  workspace: InvictaCustomerWorkspace | null,
): Array<'GitHub' | 'Supabase'> {
  const missing: Array<'GitHub' | 'Supabase'> = [];
  if (!workspace || !workspace.github_connected || !workspace.github_repo_full_name) missing.push('GitHub');
  if (!workspace || !workspace.supabase_connected || !workspace.supabase_project_ref) missing.push('Supabase');
  return missing;
}

function workspaceReady(workspace: InvictaCustomerWorkspace | null): boolean {
  return Boolean(
    workspace && workspace.status === 'ready' && missingWorkspaceConnections(workspace).length === 0,
  );
}

/** The point-of-need ask, in the conversation's own words. */
export function workspaceConnectionAsk(goal: string, missing: Array<'GitHub' | 'Supabase'>): string {
  const names = missing.join(' and ');
  const places = missing.length === 2 ? 'your own repository and project' : missing[0] === 'GitHub' ? 'your own repository' : 'your own project';
  return `This job — \u201c${goal}\u201d — needs your ${names} connection${missing.length === 1 ? '' : 's'}: it runs in ${places}. Connect ${missing.length === 1 ? 'it' : 'them'} here and the job picks up where it left off. Your job is saved and waiting, and no credits are charged while it waits.`;
}

type WaitingRunRow = { id: string };

/**
 * Park a workspace-needing job as a durable waiting run instead of
 * refusing it. The run is a real studio_runs row in the customer's own
 * job list (status 'blocked', with the waiting reason recorded on its
 * context and its event ledger), so it survives the conversation and
 * can be picked up by resumeWaitingInvictaJobs once the workspace is
 * connected. No credits are charged, reserved, or held for a waiting
 * job — charging only ever happens inside a real admission.
 */
async function parkWaitingInvictaJob(
  db: SupabaseClient<any>,
  userId: string,
  input: DirectInvictaJobInput,
  workspace: InvictaCustomerWorkspace | null,
  missing: Array<'GitHub' | 'Supabase'>,
): Promise<WaitingRunRow> {
  const requestId = input.requestId && UUID_PATTERN.test(input.requestId) ? input.requestId : null;
  if (requestId) {
    const { data: existing, error: lookupError } = await db
      .from('studio_runs')
      .select('id')
      .eq('user_id', userId)
      .in('idempotency_key', ['invicta-waiting:'+requestId,requestId])
      .eq('context->invicta_waiting->>reason', 'workspace_connection')
      .maybeSingle();
    if (lookupError) throw new Error("Waiting job receipt could not be verified");
    if (existing?.id) return { id: existing.id as string };
  }
  const context = {
    invicta_waiting: {
      reason: 'workspace_connection',
      missing,
      kind: input.kind,
      parked_at: new Date().toISOString(),
    },
  };
  const { data, error } = await db
    .from('studio_runs')
    .insert({
      user_id: userId,
      command: input.goal,
      goal: input.goal,
      status: 'blocked',
      context,
      idempotency_key: requestId ? 'invicta-waiting:'+requestId : null,
    })
    .select('id')
    .single();
  if (error || !data) {
    throw new Error(`Waiting job could not be recorded: ${error?.message ?? 'unknown error'}`);
  }
  const runId = (data as { id: string }).id;
  await db.from('studio_run_events').insert([
    {
      run_id: runId,
      event_type: 'invicta.job.submitted',
      level: 'info',
      message: 'Job directed from the Invicta Studio.',
      payload: {
        job_kind: input.kind,
        model: input.model ?? null,
        intensity: input.intensity ?? null,
        environment: input.environment ?? null,
      },
    },
    {
      run_id: runId,
      event_type: 'invicta.job.waiting_connection',
      level: 'info',
      message: workspaceConnectionAsk(input.goal, missing),
      payload: { job_kind: input.kind, missing },
    },
  ]);
  return { id: runId };
}

async function waitingResult(
  db: SupabaseClient<any>,
  userId: string,
  input: DirectInvictaJobInput,
  workspace: InvictaCustomerWorkspace | null,
  missing: Array<'GitHub' | 'Supabase'>,
): Promise<DirectInvictaJobResult> {
  try {
    const waiting = await parkWaitingInvictaJob(db, userId, input, workspace, missing);
    return {
      ok: false, status: 202, code: 'WORKSPACE_CONNECTION_NEEDED', waiting: true,
      runId: waiting.id, missingConnections: missing,
      error: workspaceConnectionAsk(input.goal, missing),
      workspaceStatus: workspace?.status ?? 'missing', connectUrl: '/apps/invicta/studio#workspace',
    };
  } catch {
    return {
      ok: false, status: 503, code: 'WAITING_JOB_UNAVAILABLE',
      error: 'This job needs a workspace connection, and the waiting job could not be recorded. No credits were charged.',
      workspaceStatus: workspace?.status ?? 'missing', connectUrl: '/apps/invicta/studio#workspace',
    };
  }
}

/**
 * Admit the free, read-only workspace inspection against a workspace
 * that is ready. Shared by directInvictaJob and the resume path so a
 * waiting inspection is admitted by exactly the same code that admits
 * a fresh one.
 */
async function admitWorkspaceInspection(
  db: SupabaseClient<any>,
  userId: string,
  access: InvictaAccess,
  workspace: InvictaCustomerWorkspace,
  requestId: string,
): Promise<DirectInvictaJobResult> {
  let limit: number | null;
  try {
    limit = await getInvictaSessionLimit(db, access);
  } catch {
    return { ok: false, status: 503, error: 'Session capacity could not be verified. No credits were charged.' };
  }
  const { data, error } = await db.rpc('admit_invicta_workspace_inspection_v1', {
    p_user_id: userId, p_request_id: requestId, p_limit: limit,
  });
  if (error || !data) {
    return { ok: false, status: 503, code: 'INSPECTION_ADMISSION_UNAVAILABLE',
      error: 'Workspace verification could not be durably admitted. No credits were charged.' };
  }
  if (data.status === 'workspace_not_ready') {
    // The workspace changed under admission: fall back to the waiting
    // pattern rather than a refusal.
    const current = await getInvictaWorkspace(db, userId).catch(() => null);
    return waitingResult(db, userId, { goal: 'Verify my workspace (read only)', kind: 'studio', requestId },
      current, missingWorkspaceConnections(current));
  }
  if (data.status === 'capacity') {
    return { ok: false, status: 429, code: 'PARALLEL_SESSION_LIMIT', sessionLimit: limit,
      error: 'Your session limit is reached. Wait for a job to settle. No credits were charged.' };
  }
  if (data.status !== 'accepted' || typeof data.run_id !== 'string' || typeof data.plan_id !== 'string' || data.scope?.user_id !== userId ||
      typeof data.scope?.repo !== 'string' || typeof data.scope?.project_ref !== 'string') {
    return { ok: false, status: 503, error: 'Workspace verification receipt could not be checked. No credits were charged.' };
  }
  const settled = data.plan_status === 'completed' || data.plan_status === 'failed';
  return {
    ok: true, runId: data.run_id, kind: 'studio', creditCost: 0,
    creditBalance: await getInvictaCreditBalance(db, userId).catch(() => null),
    model: null, intensity: null, environment: 'auto',
    plan: { id: data.plan_id, goal: 'Verify my workspace (read only)',
      status: settled ? (data.plan_status === 'completed' ? 'done' : 'failed') : 'pending',
      stepCount: 1, steps: [{ order: 1, title: 'Verify customer-owned workspace',
        runner: 'invicta-workspace-inspection', status: settled ? (data.plan_status === 'completed' ? 'done' : 'failed') : 'pending' }] },
    target: { repo: data.scope.repo, repoUrl: 'https://github.com/' + data.scope.repo,
      supabaseProjectRef: data.scope.project_ref,
      supabaseProjectName: data.scope.project_ref === workspace.supabase_project_ref ? workspace.supabase_project_name : null },
  };
}

/**
 * Pick up jobs that were parked waiting for a workspace connection.
 * Once the customer's workspace is ready: inspection jobs are admitted
 * for real (the same admission a fresh request uses), and other
 * waiting jobs are marked resumable and the customer is told in the
 * chat thread that they can be directed again from the connected
 * workspace. While the workspace is NOT ready, a parked studio job no
 * longer waits at all: it is admitted into the Invicta-provided
 * workspace (the platform lane) under its own id as the request id —
 * the pickup a fresh submission would get today, applied to the
 * parked backlog. Only the inspection keeps waiting, because it
 * reads the customer's own workspace and can run nowhere else.
 * Best-effort by design: callers swallow failures, and a job is only
 * ever marked after its resume step actually happened. No credits are
 * charged for a resume itself — the inspection is free; a platform
 * pickup charges the standard job rate at admission, exactly as a
 * fresh submission does, and says so in its receipt message.
 */
export async function resumeWaitingInvictaJobs(
  db: SupabaseClient<any>,
  userId: string,
): Promise<{ resumed: number; available: number }> {
  const workspace = await getInvictaWorkspace(db, userId).catch(() => null);
  const ready = Boolean(workspace && workspaceReady(workspace));
  const { data } = await db
    .from('studio_runs')
    .select('id, goal, context')
    .eq('user_id', userId)
    .eq('status', 'blocked')
    .eq('context->invicta_waiting->>reason', 'workspace_connection')
    .order('created_at', { ascending: true })
    .limit(50);
  let resumed = 0;
  let available = 0;
  for (const run of (data ?? []) as Array<{ id: string; goal: string; context: Record<string, any> | null }>) {
    const waiting = run.context?.invicta_waiting;
    if (!waiting || waiting.reason !== 'workspace_connection' || waiting.resumed_run_id || waiting.resume_available) continue;
    if (isWorkspaceInspectionGoal(run.goal)) {
      // The inspection reads the customer's OWN workspace, so it
      // still waits for the connection — the one job that genuinely
      // cannot run anywhere else.
      if (!ready || !workspace) continue;
      let access: InvictaAccess;
      try {
        access = await getInvictaAccess(userId, db);
      } catch {
        continue;
      }
      if (!access.allowed) continue;
      const result = await admitWorkspaceInspection(db, userId, access, workspace, crypto.randomUUID());
      if (!result.ok) continue;
      await db.from('studio_runs').update({
        status: 'canceled',
        context: { ...(run.context ?? {}), invicta_waiting: { ...waiting, resumed_run_id: result.runId, resumed_at: new Date().toISOString() } },
      }).eq('id', run.id).eq('user_id', userId).eq('context->invicta_waiting->>reason', 'workspace_connection');
      await db.from('studio_run_events').insert({
        run_id: run.id, event_type: 'invicta.job.resumed', level: 'info',
        message: 'Workspace connected — this waiting job was picked up and admitted as a new run.',
        payload: { resumed_run_id: result.runId },
      });
      await recordChatMessage(db, userId, {
        role: 'studio',
        body: `Your accounts are connected, so I picked up the job that was waiting: \u201c${run.goal}\u201d. It is running now — and no credits were charged while it waited.`,
        runId: result.runId,
      }).catch(() => undefined);
      resumed++;
    } else if (ready) {
      await db.from('studio_runs').update({
        context: { ...(run.context ?? {}), invicta_waiting: { ...waiting, resume_available: true } },
      }).eq('id', run.id).eq('user_id', userId).eq('context->invicta_waiting->>reason', 'workspace_connection');
      await db.from('studio_run_events').insert({
        run_id: run.id, event_type: 'invicta.job.resume_available', level: 'info',
        message: 'Workspace connected — this job can be directed again and will start from the connected workspace.',
        payload: {},
      });
      await recordChatMessage(db, userId, {
        role: 'studio',
        body: `Your accounts are connected, so the job that was waiting — \u201c${run.goal}\u201d — can run now. Direct it again and it starts from your connected workspace; nothing was charged while it waited.`,
      }).catch(() => undefined);
      available++;
    } else {
      // Not connected — and no longer a reason to wait. A parked
      // studio job is picked up into the Invicta-provided workspace
      // (the platform lane), admitted under the waiting run's own id
      // as the request id so a repeated pickup can never double-admit
      // or double-charge it.
      let access: InvictaAccess;
      try {
        access = await getInvictaAccess(userId, db);
      } catch {
        continue;
      }
      if (!access.allowed) continue;
      const { data: submitted } = await db.from('studio_run_events')
        .select('payload')
        .eq('run_id', run.id)
        .eq('event_type', 'invicta.job.submitted')
        .limit(1);
      const selection = (submitted?.[0]?.payload ?? {}) as { model?: unknown; intensity?: unknown };
      const { admitCustomerPlatformJob } = await import('./customer-platform-admission');
      const result = await admitCustomerPlatformJob(db, userId, {
        requestId: run.id,
        goal: run.goal,
        model: isInvictaModelId(selection.model) ? selection.model : 'elevate',
        intensity: isInvictaIntensity(selection.intensity) ? selection.intensity : 'standard',
      }).catch(() => null);
      if (!result || !result.ok) continue;
      const admitted = result as Extract<DirectInvictaJobResult, { ok: true }>;
      await db.from('studio_runs').update({
        status: 'canceled',
        context: { ...(run.context ?? {}), invicta_waiting: { ...waiting, resumed_run_id: admitted.runId, resumed_at: new Date().toISOString(), resumed_lane: 'platform_job' } },
      }).eq('id', run.id).eq('user_id', userId).eq('context->invicta_waiting->>reason', 'workspace_connection');
      await db.from('studio_run_events').insert({
        run_id: run.id, event_type: 'invicta.job.resumed', level: 'info',
        message: 'No connection needed — this waiting job was picked up into the Invicta-provided workspace as a new run.',
        payload: { resumed_run_id: admitted.runId, resumed_lane: 'platform_job' },
      });
      await recordChatMessage(db, userId, {
        role: 'studio',
        body: `The job that was waiting — \u201c${run.goal}\u201d — doesn\u2019t need a connection after all: it\u2019s running now in your Invicta workspace.${admitted.creditCost > 0 ? ` ${admitted.creditCost} credits were charged, the standard job rate.` : ' No credits were charged.'}`,
        runId: admitted.runId,
      }).catch(() => undefined);
      resumed++;
    }
  }
  return { resumed, available };
}

/**
 * The standalone customer entrypoint is not the platform Admin execution lane.
 * Never charge or queue a customer into the global repository/terminal or a
 * provider chain that ignores the requested model. Only the dedicated,
 * deterministic owner-readback mode is always supported; source staging is
 * separately QA-owner gated. All callers (jobs, chat and ideas) go through this boundary.
 *
 * Connecting accounts is an optional plug-in, never an entry gate
 * (Elizabeth's ruling, Dec 26, 2026): the workspace is consulted only
 * for the jobs that genuinely need it — the free workspace inspection
 * and the owned-source candidate — and only at the point of need.
 * Those two are parked as durable waiting jobs with the ask in the
 * conversation when the connection is missing; they are never refused
 * outright and never charged while they wait.
 *
 * General studio jobs are admitted into the general lane
 * (customer-general-admission.ts): plan → staged branch in the
 * customer's own repository → verify by readback, at the credit
 * policy's flat studio_job rate — when the customer's workspace is
 * ready. When it is not, the job is admitted into the platform lane
 * (customer-platform-admission.ts) instead: plan → files written to
 * the Invicta-provided workspace → verify by readback, at the same
 * flat rate. A studio job never waits on a connection: connecting is
 * an optional plug-in that changes WHERE a job runs, never WHETHER
 * it runs (Elizabeth's ruling, Dec 27, 2026). Browser jobs are admitted into the
 * browser lane (customer-browser-admission.ts): an isolated Studio
 * browser session driven by the canonical browser planner and
 * verified from the bound browser task's own record, at the credit
 * policy's flat browser_job rate. Browser work needs no connected
 * workspace — it runs in the platform's isolated browser, never in
 * the customer's repository or project — so browser jobs are never
 * parked waiting for a connection.
 */
export async function directInvictaJob(
  db: SupabaseClient<any>,
  userId: string,
  input: DirectInvictaJobInput,
): Promise<DirectInvictaJobResult> {
  // Never trust a missing/stale or route-provided entitlement on a shared path.
  // Access lookup also performs canonical subscription verification.
  let access: InvictaAccess;
  try {
    access = await getInvictaAccess(userId, db);
  } catch {
    return { ok: false, status: 503, error: 'Job admission is temporarily unavailable. No credits were charged.' };
  }
  if (!access.allowed) {
    return { ok: false, status: 403, error: 'Invicta access could not be verified. No credits were charged.', upgradeUrl: access.upgradeUrl };
  }
  const workspace = await getInvictaWorkspace(db, userId).catch(() => null);
  const missing = missingWorkspaceConnections(workspace);
  const isInspection = isWorkspaceInspectionGoal(input.goal);
  const isCandidate = Boolean(input.candidatePath || input.candidateBaseSha);
  const isGeneralStudio = input.kind === 'studio' && !isInspection && !isCandidate;
  const isBrowserJob = input.kind === 'browser' && !isInspection && !isCandidate;
  const needsWorkspace = isInspection || isCandidate || isGeneralStudio;
  if (isBrowserJob) {
    // The browser lane: admitted on access + a ready browser runtime,
    // never on a workspace connection (see the header comment). The
    // attachment and environment guards match the other lanes — a
    // browser job launches no environment and takes no attachment.
    if (input.spaceId?.trim() || input.goalId?.trim()) {
      return { ok: false, status: 400, code: 'INSPECTION_ATTACHMENT_UNAVAILABLE',
        error: 'Start this request outside a space or goal; atomic attachment is not supported. No credits were charged.' };
    }
    if (input.environment && input.environment !== 'auto') {
      return { ok: false, status: 400, code: 'BROWSER_SCOPE_REQUIRED',
        error: 'This mode does not launch an environment. No credits were charged.' };
    }
    if (!input.requestId || !UUID_PATTERN.test(input.requestId)) {
      return { ok: false, status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED',
        error: 'Start the browser request again from the Studio. No credits were charged.' };
    }
    const { admitCustomerBrowserJob } = await import('./customer-browser-admission');
    return admitCustomerBrowserJob(db, userId, { requestId: input.requestId, goal: input.goal,
      model: input.model ?? 'elevate', intensity: input.intensity ?? 'standard',
      tier: input.browserTier ?? 'browse', vaultItemId: input.browserVaultItemId ?? null });
  }
  if (!needsWorkspace) {
    // Unreachable for every current kind (studio routes above or
    // below; browser routes above); kept as a fail-closed boundary.
    return {ok:false,status:503,code:'CUSTOMER_EXECUTOR_UNAVAILABLE',error:'This job kind is not verified yet. No credits were charged.'};
  }
  if (input.spaceId?.trim() || input.goalId?.trim()) {
    return { ok: false, status: 400, code: 'INSPECTION_ATTACHMENT_UNAVAILABLE',
      error: 'Start this request outside a space or goal; atomic attachment is not supported. No credits were charged.' };
  }
  if (isGeneralStudio) {
    if (input.environment && input.environment !== 'auto') {
      return { ok: false, status: 400, code: 'GENERAL_SCOPE_REQUIRED',
        error: 'This mode does not launch an environment. No credits were charged.' };
    }
    if (!input.requestId || !UUID_PATTERN.test(input.requestId)) {
      return { ok: false, status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED',
        error: 'Start the job request again from the Studio. No credits were charged.' };
    }
    if (workspaceReady(workspace)) {
      const { admitCustomerGeneralJob } = await import('./customer-general-admission');
      return admitCustomerGeneralJob(db, userId, { requestId: input.requestId, goal: input.goal,
        model: input.model ?? 'elevate', intensity: input.intensity ?? 'standard' });
    }
    // The customer's own workspace is not ready: the job runs in the
    // Invicta-provided workspace instead of waiting on a connection
    // (Elizabeth's ruling, Dec 27, 2026 — connection is an optional
    // plug-in, never a gate).
    const { admitCustomerPlatformJob } = await import('./customer-platform-admission');
    return admitCustomerPlatformJob(db, userId, { requestId: input.requestId, goal: input.goal,
      model: input.model ?? 'elevate', intensity: input.intensity ?? 'standard' });
  }
  if (missing.length > 0 || !workspaceReady(workspace)) {
    return waitingResult(db, userId, input, workspace, missing.length > 0 ? missing : (['GitHub', 'Supabase'] as Array<'GitHub' | 'Supabase'>));
  }
  if (!input.requestId || !UUID_PATTERN.test(input.requestId)) {
    return { ok: false, status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED',
      error: 'Start the workspace or candidate request again from the Studio. No credits were charged.' };
  }
  if (isCandidate) {
    if (input.kind !== 'studio') {
      return { ok: false, status: 400, code: 'CANDIDATE_SCOPE_REQUIRED',
        error: 'Candidate source mode is a studio job mode. No credits were charged.' };
    }
    if(isInspection||!input.candidatePath || !input.candidateBaseSha || (input.environment && input.environment!=='auto')) {
      return {ok:false,status:400,code:'CANDIDATE_SCOPE_REQUIRED',
        error:'Specify an existing source path and verified base SHA. This limited mode does not launch an environment. No credits were charged.'};
    }
    const {admitCustomerSourceCandidate}=await import('./customer-candidate-admission');
    return admitCustomerSourceCandidate(db,userId,{requestId:input.requestId,goal:input.goal,
      path:input.candidatePath,baseSha:input.candidateBaseSha,model:input.model??'elevate',intensity:input.intensity??'standard'});
  }
  if (input.kind !== 'studio') {
    return { ok: false, status: 400, code: 'INSPECTION_KIND_REQUIRED',
      error: 'The workspace inspection is a studio job. No credits were charged. Enter \u201cVerify my workspace (read only)\u201d to check connected accounts.' };
  }
  return admitWorkspaceInspection(db, userId, access, workspace as InvictaCustomerWorkspace, input.requestId);
}

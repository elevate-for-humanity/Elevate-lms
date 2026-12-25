import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { getInvictaAccess, type InvictaAccess } from './access';
import { getInvictaSessionLimit } from './sessions';
import { getInvictaWorkspace } from './provisioning';
import { isWorkspaceInspectionGoal } from './customer-workspace-inspection';
import type { InvictaModelId, InvictaIntensity } from './model-catalog';
import type { InvictaEnvironmentId } from './environments';

export type InvictaJobKind = 'studio' | 'browser';

export type DirectInvictaJobResult =
  | {
      ok: true;
      runId: string;
      kind: InvictaJobKind;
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
      connectUrl?: string;
      activeSessions?: number;
      sessionLimit?: number | null;
    };


/**
 * The standalone customer entrypoint is not the platform Admin execution lane.
 * Never charge or queue a customer into the global repository/terminal or a
 * provider chain that ignores the requested model. Only the dedicated,
 * deterministic owner-readback mode is always supported; source staging is
 * separately QA-owner gated. All callers (jobs, chat and ideas) go through this boundary.
 */
export async function directInvictaJob(
  db: SupabaseClient<any>,
  userId: string,
  input: {
    goal: string; kind: InvictaJobKind; targetContext?: string;
    model?: InvictaModelId | null; intensity?: InvictaIntensity | null;
    environment?: InvictaEnvironmentId | null; spaceId?: string | null; goalId?: string | null;
    access?: InvictaAccess | null; requestId?: string | null;
    candidatePath?: string | null; candidateBaseSha?: string | null;
  },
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
  if (!workspace || workspace.status !== 'ready' || !workspace.github_connected ||
      !workspace.supabase_connected || !workspace.github_repo_full_name || !workspace.supabase_project_ref) {
    return { ok: false, status: 403, code: 'WORKSPACE_NOT_READY',
      error: 'Connect your own GitHub repository and Supabase project first. No credits were charged.',
      workspaceStatus: workspace?.status ?? 'missing', connectUrl: '/apps/invicta/studio#workspace' };
  }
  if (!(input.kind==='studio'&&(input.candidatePath||input.candidateBaseSha||isWorkspaceInspectionGoal(input.goal)))) {
    return {ok:false,status:503,code:'CUSTOMER_EXECUTOR_UNAVAILABLE',error:'General customer coding and browser execution are not verified. No credits were charged.'};
  }
  if (!input.requestId || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.requestId)) {
    return { ok: false, status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED',
      error: 'Start the workspace or candidate request again from the Studio. No credits were charged.' };
  }
  if (input.spaceId?.trim() || input.goalId?.trim()) {
    return { ok: false, status: 400, code: 'INSPECTION_ATTACHMENT_UNAVAILABLE',
      error: 'Start this request outside a space or goal; atomic attachment is not supported. No credits were charged.' };
  }
  if (input.kind==='studio' && (input.candidatePath || input.candidateBaseSha)) {
    if(isWorkspaceInspectionGoal(input.goal)||!input.candidatePath || !input.candidateBaseSha || (input.environment && input.environment!=='auto')) {
      return {ok:false,status:400,code:'CANDIDATE_SCOPE_REQUIRED',
        error:'Specify an existing source path and verified base SHA. This limited mode does not launch an environment. No credits were charged.'};
    }
    const {admitCustomerSourceCandidate}=await import('./customer-candidate-admission');
    return admitCustomerSourceCandidate(db,userId,{requestId:input.requestId,goal:input.goal,
      path:input.candidatePath,baseSha:input.candidateBaseSha,model:input.model??'elevate',intensity:input.intensity??'standard'});
  }
  if (input.kind !== 'studio' || !isWorkspaceInspectionGoal(input.goal)) {
    return { ok: false, status: 503, code: 'CUSTOMER_EXECUTOR_UNAVAILABLE',
      error: 'General customer coding and browser execution are not verified. No credits were charged. Enter “Verify my workspace (read only)” to check connected accounts.' };
  }
  let limit: number | null;
  try {
    limit = await getInvictaSessionLimit(db, access);
  } catch {
    return { ok: false, status: 503, error: 'Session capacity could not be verified. No credits were charged.' };
  }
  const { data, error } = await db.rpc('admit_invicta_workspace_inspection_v1', {
    p_user_id: userId, p_request_id: input.requestId, p_limit: limit,
  });
  if (error || !data) {
    return { ok: false, status: 503, code: 'INSPECTION_ADMISSION_UNAVAILABLE',
      error: 'Workspace verification could not be durably admitted. No credits were charged.' };
  }
  if (data.status === 'workspace_not_ready') {
    return { ok: false, status: 403, code: 'WORKSPACE_NOT_READY', error: 'Workspace changed during admission. Reconnect before retrying.' };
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

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaWorkspace } from './provisioning';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { inspectCustomerWorkspace } from './customer-workspace-inspection';
import { createCustomerGeneralStore } from './customer-general-store';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { INVICTA_GENERAL_BUDGETS, exactInvictaModelRoute, isInvictaModelId } from './model-catalog';
import { preflightCustomerGeneralJob, type GeneralJob } from './customer-general-executor';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_CREDIT_COSTS, INVICTA_REGULAR_CREDITS_BUY_CTA } from './credit-policy';
import type { DirectInvictaJobResult } from './direct-job';

/**
 * Admission for the general customer job lane: a free-form studio goal
 * executed in the customer's own repository as a staged branch
 * (plan → write files → verify by readback). It never uses the global
 * Admin checkout. Every model in the catalog is admissible: the owned
 * Elevate engine directly, and the external providers (Gemini,
 * OpenAI, Cloudflare Workers AI) through the exact-model adapter
 * under the paid-inference governor — the admission RPC seeds the
 * customer's own Invicta scope policy on first external admission, so
 * a selected model is never admitted against an unconfigured budget.
 * A selection with no catalog route is refused before any charge.
 */
export async function admitCustomerGeneralJob(db: SupabaseClient<any>, userId: string, input: {
  requestId: string; goal: string; model: GeneralJob['modelId']; intensity: GeneralJob['intensity'];
}): Promise<DirectInvictaJobResult> {
  const refuse = (error: string, code = 'CUSTOMER_EXECUTOR_UNAVAILABLE', status = 503): DirectInvictaJobResult => ({ ok: false, status, code, error });
  if (!isInvictaModelId(input.model) || !exactInvictaModelRoute(input.model)) return refuse('This selected model is not available for customer runs. No credits were charged.', 'SELECTED_MODEL_UNAVAILABLE');
  const present = await db.from('invicta_general_jobs').select('run_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost,state')
    .eq('owner_id', userId).eq('request_id', input.requestId).maybeSingle();
  if (present.error) return refuse('General job admission could not be checked. No additional credits were charged.');
  let receipt: any;
  if (present.data) {
    const prior = present.data;
    if (prior.goal !== input.goal || prior.model_id !== input.model || prior.intensity !== input.intensity) {
      return refuse('This request ID already belongs to a different job.', 'IDEMPOTENCY_COLLISION', 409);
    }
    receipt = { status: 'accepted', run_id: prior.run_id, scope: prior.scope, credit_cost: prior.credit_cost, credit_receipt_id: prior.credit_receipt_id, state: prior.state };
  } else {
    const workspace = await getInvictaWorkspace(db, userId).catch(() => null);
    if (!workspace || workspace.status !== 'ready' || !workspace.github_connected || !workspace.supabase_connected ||
      !workspace.github_repo_full_name || !workspace.supabase_project_ref) return refuse('The owned workspace could not be verified. No credits were charged.', 'WORKSPACE_NOT_READY', 403);
    const scope = { user_id: userId, workspace_id: workspace.id, repo: workspace.github_repo_full_name, project_ref: workspace.supabase_project_ref };
    // This ephemeral draft is only used by a read-only preflight. No job,
    // credit, dispatch or provider call is created until the atomic RPC.
    const draft: GeneralJob = {
      runId: input.requestId, ownerId: userId, scope, goal: input.goal,
      modelId: input.model, intensity: input.intensity, creditReceiptId: input.requestId,
      creditCost: INVICTA_CREDIT_COSTS.studio_job, state: 'reserved',
    };
    try {
      await preflightCustomerGeneralJob({
        store: createCustomerGeneralStore(db), fetch,
        credential: (id) => getConnectionCredentialForUser({ userId: id, provider: 'github' }),
        verifyWorkspace: (s) => inspectCustomerWorkspace(s, { credential: (id, provider) => getConnectionCredentialForUser({ userId: id, provider }), fetch }),
        adapter: async (profile) => createCustomerModelAdapter(db, draft, profile, INVICTA_GENERAL_BUDGETS),
      }, draft);
    } catch { return refuse('General job preflight did not pass. Check the exact model, repository ownership, file scope and execution settings. No credits were charged.', 'GENERAL_PREFLIGHT_UNVERIFIED'); }
    const { data, error } = await db.rpc('admit_invicta_general_job_v1', {
      p_user_id: userId, p_request_id: input.requestId,
      p_goal: input.goal, p_model: input.model, p_intensity: input.intensity,
    });
    if (error) return refuse('Admission receipt could not be read. Retry the same request ID to reconcile; do not submit another job.', 'ADMISSION_RECEIPT_UNVERIFIED');
    receipt = data;
  }
  if (receipt?.status === 'capacity') return refuse('Your session limit is reached. No credits were charged.', 'PARALLEL_SESSION_LIMIT', 429);
  if (receipt?.status === 'insufficient_credits') {
    // Studio jobs spend the REGULAR purse (owner ruling, Dec 28,
    // 2026): the refusal names that purse and carries its buy call to
    // action — regular credit packs, never the Browser's work
    // credits (trial-wall defect, Dec 28, 2026).
    return {
      ok: false,
      status: 403,
      code: 'INSUFFICIENT_CREDITS',
      error:
        'Your Invicta credits cannot cover this job. Studio jobs spend your regular credits — your Browser work credits are a separate purse. Buy more credits to keep building.',
      upgradeUrl: INVICTA_REGULAR_CREDITS_BUY_CTA.url,
      purse: 'regular',
    };
  }
  if (receipt?.status === 'access_denied') return refuse('Active access is required. No credits were charged.', 'ACCESS_DENIED', 403);
  if (receipt?.status === 'workspace_not_ready') return refuse('The owned workspace could not be verified. No credits were charged.', 'WORKSPACE_NOT_READY', 403);
  if (receipt?.status !== 'accepted' || typeof receipt.run_id !== 'string' || receipt.scope?.user_id !== userId ||
    typeof receipt.scope.repo !== 'string' || typeof receipt.scope.project_ref !== 'string' || typeof receipt.credit_receipt_id !== 'string')
    return refuse('General job admission receipt is unverified; reconcile the same request ID.', 'ADMISSION_RECEIPT_UNVERIFIED');
  const state = typeof receipt.state === 'string' ? receipt.state : 'reserved';
  const status = state === 'staged' ? 'done' : state === 'refunded' || state === 'failed' ? 'failed' : 'pending';
  const stepStatus = (order: number) => status === 'pending' && order > 1 ? 'pending' : status;
  return {
    ok: true, runId: receipt.run_id, kind: 'studio',
    creditCost: state === 'refunded' ? 0 : receipt.credit_cost, creditReceiptId: receipt.credit_receipt_id,
    creditBalance: await getInvictaCreditBalance(db, userId).catch(() => null), model: input.model, intensity: input.intensity, environment: 'auto',
    plan: {
      id: 'invicta-general:' + input.requestId, goal: input.goal, status, stepCount: 3,
      steps: [
        { order: 1, title: 'Plan the job', runner: 'invicta-customer-general', status: stepStatus(1) },
        { order: 2, title: 'Write the files to a staged branch', runner: 'invicta-customer-general', status: stepStatus(2) },
        { order: 3, title: 'Verify the staged files by readback', runner: 'invicta-customer-general', status: stepStatus(3) },
      ],
    },
    target: {
      repo: receipt.scope.repo, repoUrl: 'https://github.com/' + receipt.scope.repo,
      supabaseProjectRef: receipt.scope.project_ref, supabaseProjectName: null,
    },
  };
}

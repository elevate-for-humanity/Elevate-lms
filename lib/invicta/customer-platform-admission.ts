import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { exactInvictaModelRoute, isInvictaModelId } from './model-catalog';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_REGULAR_CREDITS_BUY_CTA } from './credit-policy';
import type { DirectInvictaJobResult } from './direct-job';
import type { PlatformJob } from './customer-platform-executor';

/**
 * Admission for the platform-workspace lane: a free-form studio goal
 * executed in the Invicta-provided workspace (plan → write files →
 * verify by readback) for a customer who has not connected their own
 * GitHub/Supabase. Connecting accounts is an optional plug-in, never
 * a gate (Elizabeth's ruling, Dec 27, 2026): this lane is where a
 * studio job lands when the customer's own workspace is not ready,
 * so a basic job always runs. A customer whose workspace IS ready
 * keeps the general lane (their own repository) — admission there is
 * customer-general-admission.ts, and directInvictaJob chooses
 * between the two.
 *
 * The price is the credit policy's flat studio_job rate, identical
 * to the general lane: where a job runs never changes what it costs.
 */
export async function admitCustomerPlatformJob(db: SupabaseClient<any>, userId: string, input: {
  requestId: string; goal: string; model: PlatformJob['modelId']; intensity: PlatformJob['intensity'];
}): Promise<DirectInvictaJobResult> {
  const refuse = (error: string, code = 'CUSTOMER_EXECUTOR_UNAVAILABLE', status = 503): DirectInvictaJobResult => ({ ok: false, status, code, error });
  if (!isInvictaModelId(input.model) || !exactInvictaModelRoute(input.model)) return refuse('This selected model is not available for customer runs. No credits were charged.', 'SELECTED_MODEL_UNAVAILABLE');
  const present = await db.from('invicta_platform_jobs').select('run_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost,state')
    .eq('owner_id', userId).eq('request_id', input.requestId).maybeSingle();
  if (present.error) return refuse('Platform job admission could not be checked. No additional credits were charged.');
  let receipt: any;
  if (present.data) {
    const prior = present.data;
    if (prior.goal !== input.goal || prior.model_id !== input.model || prior.intensity !== input.intensity) {
      return refuse('This request ID already belongs to a different job.', 'IDEMPOTENCY_COLLISION', 409);
    }
    receipt = { status: 'accepted', run_id: prior.run_id, scope: prior.scope, credit_cost: prior.credit_cost, credit_receipt_id: prior.credit_receipt_id, state: prior.state };
  } else {
    const { data, error } = await db.rpc('admit_invicta_platform_job_v1', {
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
  if (receipt?.status !== 'accepted' || typeof receipt.run_id !== 'string' || receipt.scope?.user_id !== userId ||
    receipt.scope?.workspace !== 'invicta_platform' || typeof receipt.credit_receipt_id !== 'string')
    return refuse('Platform job admission receipt is unverified; reconcile the same request ID.', 'ADMISSION_RECEIPT_UNVERIFIED');
  const state = typeof receipt.state === 'string' ? receipt.state : 'reserved';
  const status = state === 'staged' ? 'done' : state === 'refunded' || state === 'failed' ? 'failed' : 'pending';
  const stepStatus = (order: number) => status === 'pending' && order > 1 ? 'pending' : status;
  return {
    ok: true, runId: receipt.run_id, kind: 'studio',
    creditCost: state === 'refunded' ? 0 : receipt.credit_cost, creditReceiptId: receipt.credit_receipt_id,
    creditBalance: await getInvictaCreditBalance(db, userId).catch(() => null), model: input.model, intensity: input.intensity, environment: 'auto',
    plan: {
      id: 'invicta-platform:' + input.requestId, goal: input.goal, status, stepCount: 3,
      steps: [
        { order: 1, title: 'Plan the job', runner: 'invicta-customer-platform', status: stepStatus(1) },
        { order: 2, title: 'Write the files to your Invicta workspace', runner: 'invicta-customer-platform', status: stepStatus(2) },
        { order: 3, title: 'Verify the files by readback', runner: 'invicta-customer-platform', status: stepStatus(3) },
      ],
    },
    target: {
      repo: null, repoUrl: null,
      supabaseProjectRef: null, supabaseProjectName: null,
    },
  };
}

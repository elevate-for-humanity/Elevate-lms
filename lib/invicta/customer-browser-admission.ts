import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaWorkCreditBalance } from './credits';
import { INVICTA_WORK_CREDITS_BUY_CTA } from './credit-policy';
import { browserConfiguration } from '@/lib/devstudio/browser-configuration';
import { describeBrowserReadiness } from '@/lib/devstudio/browser-readiness';
import { hydrateProcessEnv } from '@/lib/secrets';
import type { BrowserJob, BrowserTier } from './customer-browser-executor';
import type { DirectInvictaJobResult } from './direct-job';

/**
 * Admission for the browser customer job lane: a free-form browser
 * goal executed in the platform's isolated Studio browser by the
 * canonical browser planner, checkpointed on a bound browser.execute
 * task (customer-browser-executor.ts). It never uses the Admin
 * browser panel and never the customer's own accounts as a browser.
 *
 * Two gates stand before the atomic admission RPC, both charge-free:
 * the selected model must be the owned Elevate engine (the browser
 * planner is a governed platform capability; admitting a customer's
 * credits against an unproven provider route is the refusal the
 * other lanes already make), and the Studio browser runtime must
 * report ready — a job is never sold against an engine that is down.
 * A browser job needs no connected workspace: the work runs in the
 * isolated browser, not in the customer's repository or project.
 *
 * The tier rides the same admission (v2 RPC, migration
 * 20261227180000): 'browse' is the lane's original read-only work;
 * 'work' is the transacting tier. The tier's customer name is the
 * Browser (owner naming, Dec 28, 2026), and the lane meters the
 * WORK purse only (migration 20261228120000): the job may sign in with the
 * customer's own vault login (the item is named here, validated in
 * SQL to be the customer's own login item, and recorded on the
 * ledger row where only this admission can put it) and submit
 * forms under the customer's instruction. The tier never changes
 * the price, and a purchase or payment step is never admitted
 * here at all — the executor parks for the customer's own
 * confirmation of that step, whatever the tier.
 */
export async function browserRuntimeReady(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  await hydrateProcessEnv().catch(() => undefined);
  const { internalUrl } = browserConfiguration(process.env);
  if (!internalUrl) return false;
  try {
    const response = await fetchImpl(`${internalUrl}/health`, {
      cache: 'no-store', signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json().catch(() => null);
    return describeBrowserReadiness(response.ok, body).ready;
  } catch {
    return false;
  }
}

export async function admitCustomerBrowserJob(db: SupabaseClient<any>, userId: string, input: {
  requestId: string; goal: string; model: BrowserJob['modelId']; intensity: BrowserJob['intensity'];
  tier?: BrowserTier; vaultItemId?: string | null;
}): Promise<DirectInvictaJobResult> {
  const refuse = (error: string, code = 'CUSTOMER_EXECUTOR_UNAVAILABLE', status = 503): DirectInvictaJobResult => ({ ok: false, status, code, error });
  if (input.model !== 'elevate') return refuse('This selected model has not passed customer-run acceptance. No credits were charged.', 'SELECTED_MODEL_UNAVAILABLE');
  const tier: BrowserTier = input.tier === 'work' ? 'work' : 'browse';
  const vaultItemId = tier === 'work' ? (input.vaultItemId ?? null) : null;
  if (tier === 'browse' && input.vaultItemId) {
    return refuse('A vault login can only be named on a do-work browser job. No credits were charged.', 'BROWSER_VAULT_TIER_REQUIRED', 400);
  }
  const present = await db.from('invicta_browser_jobs').select('run_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost,state,tier,vault_item_id')
    .eq('owner_id', userId).eq('request_id', input.requestId).maybeSingle();
  if (present.error) return refuse('Browser job admission could not be checked. No additional credits were charged.');
  let receipt: any;
  if (present.data) {
    const prior = present.data;
    if (prior.goal !== input.goal || prior.model_id !== input.model || prior.intensity !== input.intensity ||
      (prior.tier ?? 'browse') !== tier || (prior.vault_item_id ?? null) !== vaultItemId) {
      return refuse('This request ID already belongs to a different job.', 'IDEMPOTENCY_COLLISION', 409);
    }
    receipt = { status: 'accepted', run_id: prior.run_id, scope: prior.scope, credit_cost: prior.credit_cost, credit_receipt_id: prior.credit_receipt_id, state: prior.state, tier: prior.tier ?? 'browse' };
  } else {
    if (!await browserRuntimeReady()) {
      return refuse('The browser runtime is not ready, so this job was not started. No credits were charged.', 'BROWSER_RUNTIME_UNAVAILABLE');
    }
    const { data, error } = await db.rpc('admit_invicta_browser_job_v2', {
      p_user_id: userId, p_request_id: input.requestId,
      p_goal: input.goal, p_model: input.model, p_intensity: input.intensity,
      p_tier: tier, p_vault_item_id: vaultItemId,
    });
    if (error) {
      if (String(error.message ?? '').includes('INVICTA_BROWSER_VAULT_ITEM_INVALID')) {
        return refuse('That vault login is not available for this job. Pick one of your own logins in the vault. No credits were charged.', 'BROWSER_VAULT_ITEM_INVALID', 400);
      }
      return refuse('Admission receipt could not be read. Retry the same request ID to reconcile; do not submit another job.', 'ADMISSION_RECEIPT_UNVERIFIED');
    }
    receipt = data;
  }
  if (receipt?.status === 'capacity') return refuse('Your session limit is reached. No credits were charged.', 'PARALLEL_SESSION_LIMIT', 429);
  if (receipt?.status === 'insufficient_credits') {
    // The zero-work-credit prompt (owner ruling, Dec 28, 2026): the
    // refusal carries the buy call to action — the pack surface —
    // never a dead end. The chatbot and regular work are unaffected;
    // only the Browser stops at an empty work purse.
    return {
      ok: false,
      status: 403,
      code: 'INSUFFICIENT_CREDITS',
      error:
        'Your work credits cannot cover this job. The Browser spends work credits only — your regular credits stay in their own purse. Buy more work credits to keep using the Browser.',
      upgradeUrl: INVICTA_WORK_CREDITS_BUY_CTA.url,
      purse: 'work',
    };
  }
  if (receipt?.status === 'access_denied') return refuse('Active access is required. No credits were charged.', 'ACCESS_DENIED', 403);
  if (receipt?.status !== 'accepted' || typeof receipt.run_id !== 'string' || receipt.scope?.user_id !== userId ||
    typeof receipt.credit_receipt_id !== 'string')
    return refuse('Browser job admission receipt is unverified; reconcile the same request ID.', 'ADMISSION_RECEIPT_UNVERIFIED');
  const state = typeof receipt.state === 'string' ? receipt.state : 'reserved';
  const status = state === 'completed' ? 'done' : state === 'refunded' || state === 'failed' ? 'failed' : 'pending';
  const stepStatus = (order: number) => status === 'pending' && order > 1 ? 'pending' : status;
  return {
    ok: true, runId: receipt.run_id, kind: 'browser', tier,
    creditCost: state === 'refunded' ? 0 : receipt.credit_cost, creditReceiptId: receipt.credit_receipt_id,
    creditBalance: await getInvictaWorkCreditBalance(db, userId).catch(() => null), model: input.model, intensity: input.intensity, environment: 'auto',
    plan: {
      id: 'invicta-browser:' + input.requestId, goal: input.goal, status, stepCount: 3,
      steps: [
        { order: 1, title: 'Open the browser session', runner: 'invicta-customer-browser', status: stepStatus(1) },
        { order: 2, title: 'Do the work in the browser', runner: 'invicta-customer-browser', status: stepStatus(2) },
        { order: 3, title: 'Verify the result from the task record', runner: 'invicta-customer-browser', status: stepStatus(3) },
      ],
    },
    target: { repo: null, repoUrl: null, supabaseProjectRef: null, supabaseProjectName: null },
  };
}

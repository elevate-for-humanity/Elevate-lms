import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { browserConfiguration } from '@/lib/devstudio/browser-configuration';
import { describeBrowserReadiness } from '@/lib/devstudio/browser-readiness';
import { hydrateProcessEnv } from '@/lib/secrets';
import type { BrowserJob } from './customer-browser-executor';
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
}): Promise<DirectInvictaJobResult> {
  const refuse = (error: string, code = 'CUSTOMER_EXECUTOR_UNAVAILABLE', status = 503): DirectInvictaJobResult => ({ ok: false, status, code, error });
  if (input.model !== 'elevate') return refuse('This selected model has not passed customer-run acceptance. No credits were charged.', 'SELECTED_MODEL_UNAVAILABLE');
  const present = await db.from('invicta_browser_jobs').select('run_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost,state')
    .eq('owner_id', userId).eq('request_id', input.requestId).maybeSingle();
  if (present.error) return refuse('Browser job admission could not be checked. No additional credits were charged.');
  let receipt: any;
  if (present.data) {
    const prior = present.data;
    if (prior.goal !== input.goal || prior.model_id !== input.model || prior.intensity !== input.intensity) {
      return refuse('This request ID already belongs to a different job.', 'IDEMPOTENCY_COLLISION', 409);
    }
    receipt = { status: 'accepted', run_id: prior.run_id, scope: prior.scope, credit_cost: prior.credit_cost, credit_receipt_id: prior.credit_receipt_id, state: prior.state };
  } else {
    if (!await browserRuntimeReady()) {
      return refuse('The browser runtime is not ready, so this job was not started. No credits were charged.', 'BROWSER_RUNTIME_UNAVAILABLE');
    }
    const { data, error } = await db.rpc('admit_invicta_browser_job_v1', {
      p_user_id: userId, p_request_id: input.requestId,
      p_goal: input.goal, p_model: input.model, p_intensity: input.intensity,
    });
    if (error) return refuse('Admission receipt could not be read. Retry the same request ID to reconcile; do not submit another job.', 'ADMISSION_RECEIPT_UNVERIFIED');
    receipt = data;
  }
  if (receipt?.status === 'capacity') return refuse('Your session limit is reached. No credits were charged.', 'PARALLEL_SESSION_LIMIT', 429);
  if (receipt?.status === 'insufficient_credits') return refuse('Your current wallet cannot cover this job.', 'INSUFFICIENT_CREDITS', 403);
  if (receipt?.status === 'access_denied') return refuse('Active access is required. No credits were charged.', 'ACCESS_DENIED', 403);
  if (receipt?.status !== 'accepted' || typeof receipt.run_id !== 'string' || receipt.scope?.user_id !== userId ||
    typeof receipt.credit_receipt_id !== 'string')
    return refuse('Browser job admission receipt is unverified; reconcile the same request ID.', 'ADMISSION_RECEIPT_UNVERIFIED');
  const state = typeof receipt.state === 'string' ? receipt.state : 'reserved';
  const status = state === 'completed' ? 'done' : state === 'refunded' || state === 'failed' ? 'failed' : 'pending';
  const stepStatus = (order: number) => status === 'pending' && order > 1 ? 'pending' : status;
  return {
    ok: true, runId: receipt.run_id, kind: 'browser',
    creditCost: state === 'refunded' ? 0 : receipt.credit_cost, creditReceiptId: receipt.credit_receipt_id,
    creditBalance: await getInvictaCreditBalance(db, userId).catch(() => null), model: input.model, intensity: input.intensity, environment: 'auto',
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

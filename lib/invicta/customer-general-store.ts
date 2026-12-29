import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaWorkspace } from './provisioning';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { inspectCustomerWorkspace } from './customer-workspace-inspection';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { getInvictaComputeGate } from './compute-tier';
import { INVICTA_GENERAL_BUDGETS } from './model-catalog';
import {
  prepareCustomerGeneralJob, publishCustomerGeneralJob,
  type GeneralJob, type GeneralCheckpoint, type GeneralResult, type GeneralJobStore,
} from './customer-general-executor';
import type { CandidateJob } from './customer-coding-candidate';

/** Database-backed store for the general customer job lane. No customer
 * source is persisted here; only scoped blob identities and immutable
 * receipts, exactly as the candidate ledger. */
export function createCustomerGeneralStore(db: SupabaseClient<any>): GeneralJobStore {
  const transition = async (runId: string, ownerId: string, action: string, payload: unknown = {}) => {
    const { data, error } = await db.rpc('transition_invicta_general_job_v1',
      { p_run_id: runId, p_owner_id: ownerId, p_action: action, p_payload: payload });
    if (error) throw new Error('INVICTA_GENERAL_TRANSITION_UNVERIFIED');
    return data as Record<string, unknown> | null;
  };
  async function row(runId: string, ownerId: string) {
    const { data, error } = await db.from('invicta_general_jobs').select('*').eq('run_id', runId).eq('owner_id', ownerId).maybeSingle();
    if (error) throw new Error('INVICTA_GENERAL_LEDGER_UNAVAILABLE');
    return data as any;
  }
  return {
    async load(runId, ownerId) {
      const j = await row(runId, ownerId);
      if (!j || j.state === 'refunded') return null;
      return {
        runId: j.run_id, ownerId: j.owner_id, scope: j.scope, goal: j.goal,
        modelId: j.model_id, intensity: j.intensity, creditReceiptId: j.credit_receipt_id,
        creditCost: j.credit_cost, state: j.state, result: (j.result as GeneralResult | null) ?? null,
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
    async beginInference(job) { const r = await transition(job.runId, job.ownerId, 'begin_inference'); return typeof r?.dispatch_id === 'string' ? r.dispatch_id : null; },
    async savePlan(job, checkpoint: GeneralCheckpoint) { return (await transition(job.runId, job.ownerId, 'record_plan', checkpoint))?.ok === true; },
    async loadCheckpoint(runId, ownerId) { const j = await row(runId, ownerId); return (j?.checkpoint as GeneralCheckpoint | null) ?? null; },
    async recordStaged(job, result: GeneralResult) { return (await transition(job.runId, job.ownerId, 'staged', result))?.ok === true; },
    async refund(job, dispatchId) { return (await transition(job.runId, job.ownerId, 'refund', { dispatchId }))?.ok === true; },
    async fail(job, reason) { return (await transition(job.runId, job.ownerId, 'fail', { reason }))?.ok === true; },
  };
}

/**
 * The dedicated general-job worker entrypoint. It has no shell, no
 * Supabase mutation tool and no global platform-repository executor:
 * it plans with the customer's selected model under the general-lane
 * budgets, stages complete files on a run-specific branch in the
 * customer's own repository, and verifies them by readback. A failure
 * before the plan is durably recorded returns the credit reservation;
 * a failure after it ends the job truthfully failed with the reason
 * on the run ledger — never a fake success, never a silent strand.
 */
export async function runCustomerGeneralJob(db: SupabaseClient<any>, runId: string, ownerId: string) {
  const store = createCustomerGeneralStore(db);
  const job = await store.load(runId, ownerId);
  if (!job) throw new Error('INVICTA_GENERAL_MISSING');
  let ownedDispatchId: string | null = null;
  const workerStore: GeneralJobStore = {
    ...store,
    beginInference: async (candidate: GeneralJob) => {
      const dispatchId = await store.beginInference(candidate);
      if (dispatchId) ownedDispatchId = dispatchId;
      return dispatchId;
    },
  };
  const adapterJob: Pick<CandidateJob, 'modelId' | 'intensity' | 'ownerId' | 'runId'> = job;
  const dependencies = {
    store: workerStore,
    fetch,
    credential: (userId: string) => getConnectionCredentialForUser({ userId, provider: 'github' }),
    verifyWorkspace: async (scope: GeneralJob['scope']) => {
      const current = await getInvictaWorkspace(db, scope.user_id);
      if (!current || current.id !== scope.workspace_id || current.status !== 'ready' || !current.github_connected ||
        !current.supabase_connected || current.github_repo_full_name !== scope.repo || current.supabase_project_ref !== scope.project_ref) {
        throw new Error('INVICTA_GENERAL_SCOPE_CHANGED');
      }
      return inspectCustomerWorkspace(scope, { credential: (userId, provider) => getConnectionCredentialForUser({ userId, provider }), fetch });
    },
    adapter: async (profile: Parameters<typeof createCustomerModelAdapter>[2]) =>
      createCustomerModelAdapter(db, adapterJob, profile, INVICTA_GENERAL_BUDGETS, await getInvictaComputeGate(db, adapterJob.ownerId)),
  };
  try {
    await prepareCustomerGeneralJob(dependencies, runId, ownerId);
    return await publishCustomerGeneralJob(dependencies, runId, ownerId);
  } catch (cause) {
    // Settle the job truthfully before surfacing the failure. The SQL
    // refund permits only a provably pre-plan failure (no branch write
    // can have started); anything later is recorded as a failure with
    // its reason, so the run never sits non-terminal and credits are
    // never returned for work that may already be staged.
    const reason = cause instanceof Error && /^INVICTA_[A-Z0-9_]{1,70}$/.test(cause.message)
      ? cause.message : 'INVICTA_GENERAL_EXECUTION_FAILED';
    try {
      const refunded = await store.refund(job, ownedDispatchId).catch(() => false);
      if (!refunded) await store.fail(job, reason).catch(() => undefined);
    } catch { /* the original failure is the one that matters */ }
    throw cause;
  }
}

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaWorkspace } from './provisioning';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { inspectCustomerWorkspace } from './customer-workspace-inspection';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { getInvictaComputeGate } from './compute-tier';
import { INVICTA_GENERAL_BUDGETS } from './model-catalog';
import { createInvictaImageBytes } from './media';
import { runWithPaidInferenceContext } from '@/lib/ai/paid-inference-context';
import {
  GENERAL_CORRECTION_TURN_LIMIT,
  prepareCustomerGeneralJob, publishCustomerGeneralJob,
  type GeneralJob, type GeneralCheckpoint, type GeneralResult, type GeneralJobStore,
  type GeneralFailureDetail, type GeneralTurnRecord,
} from './customer-general-executor';
import {
  correctionTurnMessage, NARRATION_CHECK_EVENT_TYPES, type JobNarrationEvent,
} from './job-narration';

/** The rejection evidence the executor attaches to a terminal
 * model-output failure (GeneralFailureDetail), re-validated and
 * bounded here before it is recorded: the store persists only
 * the named defects, the unresolved references, the stage, and a
 * capped excerpt — never the customer's full source. */
function failureDetailOf(cause: unknown): GeneralFailureDetail | null {
  const detail = (cause as { failureDetail?: unknown } | null)?.failureDetail as
    Partial<GeneralFailureDetail> | undefined;
  if (!detail || typeof detail !== 'object' || typeof detail.stage !== 'string' || !Array.isArray(detail.defects)) return null;
  return {
    stage: detail.stage,
    defects: detail.defects.filter((d): d is string => typeof d === 'string').slice(0, 8).map((d) => d.slice(0, 600)),
    ...(Array.isArray(detail.unresolved)
      ? { unresolved: detail.unresolved.filter((r): r is string => typeof r === 'string').slice(0, 20) }
      : {}),
    ...(typeof detail.outputExcerpt === 'string' ? { outputExcerpt: detail.outputExcerpt.slice(0, 400) } : {}),
  };
}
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
        dispatchId: (j.dispatch_id as string | null) ?? null,
        stateChangedAt: (j.updated_at as string | null) ?? null,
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
    async loadCheckpoint(runId, ownerId) {
      // The plan is read back from the staging table, not from a
      // dictionary on the job row: the header from the job's own
      // columns (base_sha, branch, model_receipt) and one entry per
      // file row in invicta_general_job_files, in ordinal order,
      // each carrying its recorded source. The rebuilt key set and
      // file order are exactly what the executor's canonical
      // comparison expects, so a plan read from the table is
      // identical to the plan that was written to it.
      const j = await row(runId, ownerId);
      if (!j || !j.base_sha || !j.branch || !j.model_receipt) return null;
      const { data, error } = await db.from('invicta_general_job_files')
        .select('path,action,source,original_blob_sha,new_blob_sha,content_digest')
        .eq('run_id', runId).order('ordinal', { ascending: true });
      if (error) throw new Error('INVICTA_GENERAL_LEDGER_UNAVAILABLE');
      const files = (data ?? []) as Array<Record<string, unknown>>;
      if (!files.length) return null;
      return {
        runId: j.run_id, ownerId: j.owner_id, repo: j.scope?.repo, projectRef: j.scope?.project_ref,
        baseSha: j.base_sha, branch: j.branch,
        files: files.map((f) => ({
          path: f.path as string, action: f.action as 'create' | 'modify',
          source: f.source as 'model' | 'provisioned',
          originalBlobSha: (f.original_blob_sha as string | null) ?? null,
          newBlobSha: f.new_blob_sha as string, contentDigest: f.content_digest as string,
        })),
        inference: j.model_receipt, creditReceiptId: j.credit_receipt_id,
      } as GeneralCheckpoint;
    },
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
  // The owner's subscription compute gate (lib/invicta/compute-tier.ts),
  // resolved once for this job: it sets the model adapter's tier (GPU
  // only on an active paid plan) and whether picture creation exists
  // inside this job at all (below).
  const computeGate = await getInvictaComputeGate(db, ownerId);
  const dependencies = {
    store: workerStore,
    fetch,
    // Image creation from inside the job (owner's governing rule,
    // Dec 28, 2026: "if it needs something, we create what it
    // needs"). The platform lane wired this seam on Dec 28; this
    // lane never got it, so a page that referenced the picture its
    // own brief demanded died at the phantom-asset fence after its
    // inference had already succeeded. The wiring mirrors the
    // platform store's exactly: the paid-inference context is
    // established with the job's own run identity, metering is
    // image creation's own, and the seam exists only when the job
    // owner's gate allows media generation — on free, trial,
    // standard, or pay-as-you-go standing the capability is absent
    // (never presented, never failed mid-job) and the fence's true
    // reason is recorded by the settle below.
    ...(computeGate.mediaGenerationAllowed
      ? {
          createImage: async (prompt: string) =>
            runWithPaidInferenceContext(runId, () => createInvictaImageBytes(db, ownerId, prompt)),
        }
      : {}),
    // The job's own record of its in-job correction turns:
    // defects named, pictures created — on the run's event
    // ledger, where the job's other events live (the platform
    // lane records the same event for its turns). The message
    // is the customer's telling of the turn (Dec 31, 2026,
    // lib/invicta/job-narration.ts): a correction named as a
    // correction, in plain words; the payload is unchanged.
    recordTurn: async (record: GeneralTurnRecord) => {
      await db.from('studio_run_events').insert({
        run_id: runId,
        event_type: 'invicta.job.correction_turn',
        level: record.defects.length ? 'warning' : 'info',
        message: correctionTurnMessage(record, GENERAL_CORRECTION_TURN_LIMIT),
        payload: { lane: 'general_job', ...record },
      }).then(() => undefined, () => undefined);
    },
    // The crew talking through its work (Dec 31, 2026): the
    // executor's narration events — plan, build, and each
    // self-check as it actually happens, the closing work-count
    // line, and the post-build question when the delivery ships
    // with placeholders — on the same event ledger the Studio
    // reads.
    recordNarration: async (event: JobNarrationEvent) => {
      await db.from('studio_run_events').insert({
        run_id: runId,
        event_type: event.eventType,
        level: event.level,
        message: event.message,
        payload: { lane: 'general_job', ...event.payload },
      }).then(() => undefined, () => undefined);
    },
    // The closing summary's counts, read from the ledger itself:
    // every correction-loop turn (each ran the delivery gates)
    // plus each named check event is a check; a turn recorded at
    // warning level is a correction the loop actually made (the
    // level rule recordTurn above has always used).
    countJobChecks: async () => {
      const count = async (types: string[], level?: string) => {
        let query = db.from('studio_run_events')
          .select('id', { count: 'exact', head: true })
          .eq('run_id', runId)
          .in('event_type', types);
        if (level) query = query.eq('level', level);
        const { count: total } = await query;
        return total ?? 0;
      };
      return {
        checks: await count(NARRATION_CHECK_EVENT_TYPES),
        corrections: await count(['invicta.job.correction_turn'], 'warning'),
      };
    },
    // The job's own record of the pictures it created for itself,
    // on the run's event ledger, where the job's other events live.
    recordAssets: async (assets: Array<{ path: string; creditsCharged: number; standIn: boolean }>) => {
      await db.from('studio_run_events').insert({
        run_id: runId,
        event_type: 'invicta.job.assets_provisioned',
        level: 'info',
        message: `General job created ${assets.length} picture(s) its plan referenced: ${assets.map((a) => a.path).join(', ')}`,
        payload: { lane: 'general_job', imagesCreated: assets },
      }).then(() => undefined, () => undefined);
    },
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
      createCustomerModelAdapter(db, adapterJob, profile, INVICTA_GENERAL_BUDGETS, computeGate),
  };
  try {
    await prepareCustomerGeneralJob(dependencies, runId, ownerId);
    return await publishCustomerGeneralJob(dependencies, runId, ownerId);
  } catch (cause) {
    const reason = cause instanceof Error && /^INVICTA_[A-Z0-9_]{1,70}$/.test(cause.message)
      ? cause.message : 'INVICTA_GENERAL_EXECUTION_FAILED';
    // In flight is not a failure: another worker's dispatch is still
    // inside its liveness window (the executor proved it from the
    // ledger's own timestamps). Settle nothing, record nothing —
    // the run is still running and a later pass owns its verdict.
    if (reason === 'INVICTA_GENERAL_INFERENCE_IN_FLIGHT') throw cause;
    // Record the cause on the run's event ledger BEFORE settling
    // (best-effort). The refund settle's own step message carries
    // only the generic "not staged; credits returned" — on
    // Dec 29, 2026 four Deep jobs were refunded with the real
    // reason (a phantom-asset fence failure after a successful
    // GPU inference) recorded nowhere, and a failure nobody can
    // diagnose cannot be fixed at the root. When the executor
    // attached the rejection's evidence (the final turn's named
    // defects, the unresolved references, a bounded excerpt of
    // the rejected answer), it is recorded with the cause: on
    // Dec 29, 2026 a fifth Deep job died as INVALID_MODEL_OUTPUT
    // under the fixed build with the verdict recorded but not one
    // word of the evidence, and the diagnosis had to stop at the
    // verdict for want of the answer that produced it.
    const detail = failureDetailOf(cause);
    await db.from('studio_run_events').insert({
      run_id: runId,
      event_type: 'invicta.job.failure_cause',
      level: 'warning',
      message: `General job failed: ${reason}`,
      payload: { reason, lane: 'general_job', ...(detail ? { detail } : {}) },
    }).then(() => undefined, () => undefined);
    // Settle the job truthfully before surfacing the failure. The SQL
    // refund permits only a provably pre-plan failure (no branch write
    // can have started); anything later is recorded as a failure with
    // its reason, so the run never sits non-terminal and credits are
    // never returned for work that may already be staged. The refund
    // dispatch is the one this worker began — or, when this pass is
    // reconciling a provably orphaned 'planning' job, the dispatch
    // the ledger itself recorded for the job.
    const refundDispatch = ownedDispatchId
      ?? (job.state === 'planning' ? job.dispatchId ?? null : null);
    try {
      const refunded = await store.refund(job, refundDispatch).catch(() => false);
      if (!refunded) await store.fail(job, reason).catch(() => undefined);
    } catch { /* the original failure is the one that matters */ }
    throw cause;
  }
}

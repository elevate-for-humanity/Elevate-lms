import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { getInvictaComputeGate } from './compute-tier';
import { INVICTA_GENERAL_BUDGETS } from './model-catalog';
import {
  INVICTA_PLATFORM_BUCKET,
  PLATFORM_CORRECTION_TURN_LIMIT,
  contentTypeForPath,
  platformFilePath,
  prepareCustomerPlatformJob, publishCustomerPlatformJob,
  type PlatformJob, type PlatformCheckpoint, type PlatformResult, type PlatformJobStore, type PlatformFileStore,
  type PlatformFailureDetail, type PlatformTurnRecord,
} from './customer-platform-executor';
import {
  correctionTurnMessage, NARRATION_CHECK_EVENT_TYPES, type JobNarrationEvent,
} from './job-narration';

/** The rejection evidence the executor attaches to a terminal
 * model-output failure (PlatformFailureDetail), re-validated and
 * bounded here before it is recorded — the platform lane's mirror
 * of the general store's failureDetailOf (Dec 30, 2026: this lane
 * recorded no detail at all, so two live jobs died as bare
 * verdicts with the rejected answers nowhere on record). */
function failureDetailOf(cause: unknown): PlatformFailureDetail | null {
  const detail = (cause as { failureDetail?: unknown } | null)?.failureDetail as
    Partial<PlatformFailureDetail> | undefined;
  if (!detail || typeof detail !== 'object' || typeof detail.stage !== 'string' || !Array.isArray(detail.defects)) return null;
  return {
    stage: detail.stage as PlatformFailureDetail['stage'],
    defects: detail.defects.filter((d): d is string => typeof d === 'string').slice(0, 8).map((d) => d.slice(0, 600)),
    ...(typeof detail.outputExcerpt === 'string' ? { outputExcerpt: detail.outputExcerpt.slice(0, 400) } : {}),
    ...(typeof detail.outputTail === 'string' ? { outputTail: detail.outputTail.slice(0, 200) } : {}),
  };
}
import type { CandidateJob } from './customer-coding-candidate';
import { createInvictaImageBytes } from './media';
import { runWithPaidInferenceContext } from '@/lib/ai/paid-inference-context';

/** The workspace bucket as a PlatformFileStore. Writes are scoped to
 * the job's own <owner>/<run> folder; the bucket is private and every
 * access here runs under the caller's already-verified (runId,
 * ownerId) pair from the lane ledger. */
export function createPlatformFileStore(db: SupabaseClient<any>): PlatformFileStore {
  const bucket = () => db.storage.from(INVICTA_PLATFORM_BUCKET);
  return {
    async put(ownerId, runId, path, bytes) {
      const { error } = await bucket().upload(platformFilePath(ownerId, runId, path), bytes, {
        contentType: contentTypeForPath(path), upsert: true,
      });
      if (error) throw new Error('INVICTA_PLATFORM_STORAGE_WRITE_FAILED');
    },
    async get(ownerId, runId, path) {
      const { data, error } = await bucket().download(platformFilePath(ownerId, runId, path));
      if (error || !data) return null;
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

/** Database-backed store for the platform-workspace lane. No file
 * content is persisted here; only scoped content digests and
 * immutable receipts, exactly as the general lane's ledger. */
export function createCustomerPlatformStore(db: SupabaseClient<any>): PlatformJobStore {
  const transition = async (runId: string, ownerId: string, action: string, payload: unknown = {}) => {
    const { data, error } = await db.rpc('transition_invicta_platform_job_v1',
      { p_run_id: runId, p_owner_id: ownerId, p_action: action, p_payload: payload });
    if (error) throw new Error('INVICTA_PLATFORM_TRANSITION_UNVERIFIED');
    return data as Record<string, unknown> | null;
  };
  async function row(runId: string, ownerId: string) {
    const { data, error } = await db.from('invicta_platform_jobs').select('*').eq('run_id', runId).eq('owner_id', ownerId).maybeSingle();
    if (error) throw new Error('INVICTA_PLATFORM_LEDGER_UNAVAILABLE');
    return data as any;
  }
  return {
    async load(runId, ownerId) {
      const j = await row(runId, ownerId);
      if (!j || j.state === 'refunded') return null;
      return {
        runId: j.run_id, ownerId: j.owner_id, scope: j.scope, goal: j.goal,
        modelId: j.model_id, intensity: j.intensity, creditReceiptId: j.credit_receipt_id,
        creditCost: j.credit_cost, state: j.state, result: (j.result as PlatformResult | null) ?? null,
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
    async savePlan(job, checkpoint: PlatformCheckpoint) { return (await transition(job.runId, job.ownerId, 'record_plan', checkpoint))?.ok === true; },
    async loadCheckpoint(runId, ownerId) { const j = await row(runId, ownerId); return (j?.checkpoint as PlatformCheckpoint | null) ?? null; },
    async recordStaged(job, result: PlatformResult) { return (await transition(job.runId, job.ownerId, 'staged', result))?.ok === true; },
    async refund(job, dispatchId) { return (await transition(job.runId, job.ownerId, 'refund', { dispatchId }))?.ok === true; },
    async fail(job, reason) { return (await transition(job.runId, job.ownerId, 'fail', { reason }))?.ok === true; },
  };
}

/**
 * The dedicated platform-workspace worker entrypoint. It has no
 * shell, no Git provider and no global platform-repository executor:
 * it plans with the customer's selected model under the general-lane
 * budgets, writes complete files into the job's own folder in the
 * Invicta-provided workspace bucket, and verifies them by readback.
 * A failure before the plan is durably recorded returns the credit
 * reservation; a failure after it ends the job truthfully failed
 * with the reason on the run ledger — never a fake success, never a
 * silent strand.
 */
export async function runCustomerPlatformJob(db: SupabaseClient<any>, runId: string, ownerId: string) {
  const store = createCustomerPlatformStore(db);
  const job = await store.load(runId, ownerId);
  if (!job) throw new Error('INVICTA_PLATFORM_MISSING');
  let ownedDispatchId: string | null = null;
  const workerStore: PlatformJobStore = {
    ...store,
    beginInference: async (candidate: PlatformJob) => {
      const dispatchId = await store.beginInference(candidate);
      if (dispatchId) ownedDispatchId = dispatchId;
      return dispatchId;
    },
  };
  const adapterJob: Pick<CandidateJob, 'modelId' | 'intensity' | 'ownerId' | 'runId'> = job;
  // The owner's subscription compute gate (Dec 28, 2026, 11:51 PM
  // ET; lib/invicta/compute-tier.ts), resolved once for this job:
  // it sets the model adapter's tier (GPU only on an active paid
  // plan) and whether picture creation exists inside this job at
  // all (below).
  const computeGate = await getInvictaComputeGate(db, ownerId);
  const dependencies = {
    store: workerStore,
    files: createPlatformFileStore(db),
    adapter: async (profile: Parameters<typeof createCustomerModelAdapter>[2]) =>
      createCustomerModelAdapter(db, adapterJob, profile, INVICTA_GENERAL_BUDGETS, computeGate),
    // Image creation from inside the job (owner's blocking
    // question, Dec 28, 2026: "Does it have the tools to create
    // the picture?"). The drain path never established the
    // paid-inference context the image providers require, so a
    // creation call from a job would have thrown
    // PAID_INFERENCE_AUTHORIZATION_REQUIRED — the wiring here
    // establishes it with the job's own dispatch/run identity,
    // the pattern the Browser lane uses for its planner
    // (customer-browser-store.ts). Metering is image creation's
    // own: createInvictaImageBytes rides the media studio's
    // daily included allowance, then 1 credit per image through
    // the same credit ledger, charged only on success and
    // recorded on the media item.
    //
    // PLAN GATE (owner rule, Dec 28, 2026, 11:51 PM ET): picture
    // creation is a paid-tier capability, so the seam exists only
    // when the job owner's gate allows media generation. On free,
    // trial, standard, or pay-as-you-go standing the seam is
    // ABSENT — the executor's correction loop then steers the
    // page to drawn inline SVG/CSS art (its no-createImage
    // correction wording), the page still builds, and no image
    // provider is ever called: the capability is not presented
    // inside the job, never failed mid-job.
    ...(computeGate.mediaGenerationAllowed
      ? {
          createImage: async (prompt: string) =>
            runWithPaidInferenceContext(runId, () => createInvictaImageBytes(db, ownerId, prompt)),
        }
      : {}),
    // The job's own record of its in-job correction turns:
    // defects named, pictures created, stand-ins flagged — on
    // the run's event ledger, where the job's other events live.
    // The message is the customer's telling of the turn (Dec 31,
    // 2026, lib/invicta/job-narration.ts): a correction named as
    // a correction, in plain words; the payload is unchanged.
    recordTurn: async (record: PlatformTurnRecord) => {
      await db.from('studio_run_events').insert({
        run_id: runId,
        event_type: 'invicta.job.correction_turn',
        level: record.defects.length ? 'warning' : 'info',
        message: correctionTurnMessage(record, PLATFORM_CORRECTION_TURN_LIMIT),
        payload: { lane: 'platform_job', ...record },
      }).then(() => undefined, () => undefined);
    },
    // The crew talking through its work (Dec 31, 2026): the
    // executor's narration events — plan, build, and each
    // self-check as it actually happens, the closing work-count
    // line, and the post-build question when the delivery ships
    // with placeholders — on the same event ledger the Studio
    // and the demo panel both read.
    recordNarration: async (event: JobNarrationEvent) => {
      await db.from('studio_run_events').insert({
        run_id: runId,
        event_type: event.eventType,
        level: event.level,
        message: event.message,
        payload: { lane: 'platform_job', ...event.payload },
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
  };
  try {
    await prepareCustomerPlatformJob(dependencies, runId, ownerId);
    return await publishCustomerPlatformJob(dependencies, runId, ownerId);
  } catch (cause) {
    const reason = cause instanceof Error && /^INVICTA_[A-Z0-9_]{1,70}$/.test(cause.message)
      ? cause.message : 'INVICTA_PLATFORM_EXECUTION_FAILED';
    // In flight is not a failure: another worker's dispatch is still
    // inside its liveness window (the executor proved it from the
    // ledger's own timestamps). Settle nothing, record nothing —
    // the run is still running and a later pass owns its verdict.
    if (reason === 'INVICTA_PLATFORM_INFERENCE_IN_FLIGHT') throw cause;
    // Record the cause on the run's event ledger BEFORE settling
    // (best-effort). The refund settle's own event carries only the
    // generic "not built; credits returned" — on Dec 28, 2026 six
    // refunded jobs left no recorded reason anywhere, and a failure
    // nobody can diagnose cannot be fixed at the root.
    const detail = failureDetailOf(cause);
    await db.from('studio_run_events').insert({
      run_id: runId,
      event_type: 'invicta.job.failure_cause',
      level: 'warning',
      message: `Platform job failed: ${reason}`,
      payload: { reason, lane: 'platform_job', ...(detail ? { detail } : {}) },
    }).then(() => undefined, () => undefined);
    // Settle the job truthfully before surfacing the failure. The SQL
    // refund permits only a provably pre-plan failure (no file write
    // can have been recorded in a plan); anything later is recorded
    // as a failure with its reason, so the run never sits non-terminal
    // and credits are never returned for work that may already exist.
    // The refund dispatch is the one this worker began — or, when
    // this pass is reconciling a provably orphaned 'planning' job,
    // the dispatch the ledger itself recorded for the job.
    const refundDispatch = ownedDispatchId
      ?? (job.state === 'planning' ? job.dispatchId ?? null : null);
    try {
      const refunded = await store.refund(job, refundDispatch).catch(() => false);
      if (!refunded) await store.fail(job, reason).catch(() => undefined);
    } catch { /* the original failure is the one that matters */ }
    throw cause;
  }
}

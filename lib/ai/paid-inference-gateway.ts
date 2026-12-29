import 'server-only';
import crypto from 'node:crypto';
import type { SupabaseClient } from '@/lib/supabase';
import { runWithPaidInferenceContext } from './paid-inference-context';
import { computeActualCostMicros, computeMediaCostMicros } from './model-rate-card';
import {
  checkInternalUsage,
  recordInternalUsageEvent,
  type InternalWorkObject,
} from './internal-usage';

export type PaidInferenceDecision =
  | 'approved'
  | 'approval_required'
  | 'budget_exceeded'
  | 'duplicate'
  | 'cache_hit'
  | 'paused'
  | 'retry_exhausted'
  | 'provider_unavailable'
  | 'insufficient_balance'
  | 'invalid_request';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

export function paidArtifactFingerprint(input: Record<string, unknown>): string {
  const stable = JSON.stringify(canonicalize(input));
  return crypto.createHash('sha256').update(stable).digest('hex');
}

export async function reservePaidInference(
  db: SupabaseClient,
  input: {
    scopeKey: string;
    tenantId?: string | null;
    actorId?: string | null;
    courseId?: string | null;
    lessonId?: string | null;
    runId?: string | null;
    jobId?: string | null;
    artifactFingerprint: string;
    idempotencyKey: string;
    provider: string;
    model: string;
    operation: string;
    projectedCostMicros: number;
  },
): Promise<{ decision: PaidInferenceDecision; requestId: string | null }> {
  const { data, error } = await db.rpc(
    'reserve_paid_inference_v1' as never,
    {
      p_scope_key: input.scopeKey,
      p_tenant_id: input.tenantId ?? null,
      p_actor_id: input.actorId ?? null,
      p_course_id: input.courseId ?? null,
      p_lesson_id: input.lessonId ?? null,
      p_run_id: input.runId ?? null,
      p_job_id: input.jobId ?? null,
      p_artifact_fingerprint: input.artifactFingerprint,
      p_idempotency_key: input.idempotencyKey,
      p_provider: input.provider,
      p_model: input.model,
      p_operation: input.operation,
      p_projected_cost_micros: input.projectedCostMicros,
    } as never,
  );
  if (error) throw new Error(`Paid inference authorization unavailable: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error('Paid inference authorization unavailable');
  const result = row as { decision: PaidInferenceDecision; request_id: string | null };
  if (result.decision === 'duplicate' && result.request_id) {
    const { data: existing, error: existingError } = await db
      .from('paid_inference_requests')
      .select('status')
      .eq('id', result.request_id)
      .eq('scope_key', input.scopeKey)
      .maybeSingle();
    if (existingError) {
      throw new Error(
        `Paid inference authorization reconciliation failed: ${existingError.message}`,
      );
    }
    const existingStatus = (existing as { status?: string } | null)?.status;
    if (existingStatus === 'approved') {
      return { decision: 'approved', requestId: result.request_id };
    }
    if (existingStatus === 'approval_required') {
      return { decision: 'approval_required', requestId: result.request_id };
    }
    if (
      existingStatus === 'failed' ||
      existingStatus === 'cancelled' ||
      existingStatus === 'blocked'
    ) {
      return { decision: 'retry_exhausted', requestId: result.request_id };
    }
  }
  return { decision: result.decision, requestId: result.request_id };
}

export async function approvePaidInference(
  db: SupabaseClient,
  requestId: string,
  approvedBy: string,
): Promise<boolean> {
  const { data, error } = await db.rpc(
    'approve_paid_inference_v1' as never,
    {
      p_request_id: requestId,
      p_approved_by: approvedBy,
    } as never,
  );
  if (error) throw new Error(`Paid inference approval failed: ${error.message}`);
  return data === true;
}

async function claimPaidInferenceDispatch(db: SupabaseClient, requestId: string): Promise<void> {
  const { data, error } = await db.rpc(
    'claim_paid_inference_dispatch_v1' as never,
    {
      p_request_id: requestId,
    } as never,
  );
  if (error || data !== true) {
    throw new Error(`Paid inference dispatch claim failed${error ? `: ${error.message}` : ''}`);
  }
}

async function finishPaidInference(
  db: SupabaseClient,
  requestId: string,
  status: 'completed' | 'failed' | 'uncertain',
  latencyMs: number,
  details: {
    actualCostMicros?: number | null;
    providerRequestId?: string | null;
    errorCategory?: string | null;
    errorMessage?: string | null;
    resultLocation?: string | null;
    inputUnits?: number;
    outputUnits?: number;
  } = {},
): Promise<void> {
  const { data, error } = await db.rpc(
    'finish_paid_inference_v2' as never,
    {
      p_request_id: requestId,
      p_status: status,
      p_latency_ms: Math.max(0, Math.round(latencyMs)),
      p_actual_cost_micros: details.actualCostMicros ?? null,
      p_provider_request_id: details.providerRequestId ?? null,
      p_error_category: details.errorCategory ?? null,
      p_error_message: details.errorMessage ?? null,
      p_result_location: details.resultLocation ?? null,
      p_input_units: Math.max(0, Math.floor(details.inputUnits ?? 0)),
      p_output_units: Math.max(0, Math.floor(details.outputUnits ?? 0)),
    } as never,
  );
  if (error || data !== true) {
    throw new Error(
      `Paid inference completion reconciliation failed${error ? `: ${error.message}` : ''}`,
    );
  }
}

export class PaidInferenceReconciliationRequired extends Error {}

function isUncertainProviderOutcome(cause: unknown): boolean {
  if (cause instanceof PaidInferenceReconciliationRequired) return true;
  if (cause && typeof cause === 'object') {
    const record = cause as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code.toLowerCase() : '';
    if (['etimedout', 'econnreset', 'econnaborted', 'abort_err'].includes(code)) return true;
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return /timed?\s*out|timeout|connection reset|socket hang up|aborted/i.test(message);
}

/** Token usage a dispatch result can report, for actual-cost metering. */
export interface ProviderUsage {
  provider?: string | null;
  model?: string | null;
  inputUnits: number;
  outputUnits: number;
  providerRequestId?: string | null;
}

/** Extract usage from a ChatCompletionResult-shaped dispatch value. */
export function usageFromChatResult(value: unknown): ProviderUsage | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as {
    provider?: unknown;
    model?: unknown;
    usage?: { promptTokens?: unknown; completionTokens?: unknown } | null;
  };
  const usage = record.usage;
  if (!usage) return null;
  const inputUnits = Number(usage.promptTokens);
  const outputUnits = Number(usage.completionTokens);
  if (!Number.isFinite(inputUnits) || !Number.isFinite(outputUnits)) return null;
  return {
    provider: typeof record.provider === 'string' ? record.provider : null,
    model: typeof record.model === 'string' ? record.model : null,
    inputUnits,
    outputUnits,
  };
}

export async function executePaidInference<T>(input: {
  db: SupabaseClient;
  authorize: () => Promise<{ decision: PaidInferenceDecision; requestId: string | null }>;
  dispatch: (requestId: string) => Promise<T>;
  /** Provider/model the reservation was made under; the rate card is keyed
   *  by these when the dispatch value carries no usage identity. */
  meterAs?: { provider: string; model: string };
  /** Pull the real token usage out of the dispatch result so the finish
   *  writes actual cost (rate card × units), never a placeholder. */
  usageOf?: (value: T) => ProviderUsage | null;
  /**
   * Internal-use binding (owner rules, Dec 29, 2026 —
   * lib/ai/internal-usage.ts): set when a PERSON is driving the
   * model through a dashboard/internal surface. The call is then
   * refused before any authorization or provider spend when it
   * carries no work object ('invalid_request') or the person is
   * over their daily internal allowance ('budget_exceeded'), the
   * refusal is recorded, and a served call lands in the
   * internal-usage ledger attached to its work object. Omit for
   * customer jobs (credits/plans govern them) and for PARIS crew
   * automation (the house-operations lane) — never both systems.
   */
  internalUse?: { actorId: string; workObject?: InternalWorkObject | null; operation: string };
}): Promise<{ decision: PaidInferenceDecision; requestId?: string; value?: T }> {
  if (input.internalUse) {
    const gate = await checkInternalUsage(input.db, {
      actorId: input.internalUse.actorId,
      workObject: input.internalUse.workObject ?? null,
      operation: input.internalUse.operation,
    });
    if (gate.allowed === false) {
      return {
        decision: gate.reason === 'quota_exceeded' ? 'budget_exceeded' : 'invalid_request',
      };
    }
  }

  const authorization = await input.authorize();
  if (authorization.decision !== 'approved' || !authorization.requestId) {
    return {
      decision: authorization.decision,
      requestId: authorization.requestId ?? undefined,
    };
  }

  const requestId = authorization.requestId;
  await claimPaidInferenceDispatch(input.db, requestId);
  const startedAt = Date.now();
  try {
    const value = await runWithPaidInferenceContext(requestId, () => input.dispatch(requestId));
    try {
      const latencyMs = Date.now() - startedAt;
      const usage = input.usageOf ? input.usageOf(value) : null;
      const provider = usage?.provider || input.meterAs?.provider || '';
      const model = usage?.model || input.meterAs?.model || '';
      const actualCostMicros = usage
        ? computeActualCostMicros({
            provider,
            model,
            inputTokens: usage.inputUnits,
            outputTokens: usage.outputUnits,
            latencyMs,
          })
        : null;
      await finishPaidInference(input.db, requestId, 'completed', latencyMs, {
        actualCostMicros,
        providerRequestId: usage?.providerRequestId ?? null,
        inputUnits: usage?.inputUnits ?? 0,
        outputUnits: usage?.outputUnits ?? 0,
      });
      if (input.internalUse) {
        // The internal-usage ledger row: this person's call, attached
        // to its work object (owner rules, Dec 29, 2026). Best-effort
        // like all metering — it never fails the served call.
        await recordInternalUsageEvent(input.db, {
          actorId: input.internalUse.actorId,
          workObject: input.internalUse.workObject ?? null,
          operation: input.internalUse.operation,
          decision: 'allowed',
          usage,
        }).catch(() => undefined);
      }
    } catch (cause) {
      throw new PaidInferenceReconciliationRequired('Provider returned a result but completion could not be confirmed', { cause });
    }
    return { decision: 'approved', requestId, value };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const uncertain = isUncertainProviderOutcome(cause);
    await finishPaidInference(
      input.db,
      requestId,
      uncertain ? 'uncertain' : 'failed',
      Date.now() - startedAt,
      {
        errorCategory: uncertain ? 'reconciliation_required' : 'provider',
        errorMessage: message,
      },
    ).catch(() => undefined);
    throw new Error(
      `Paid inference dispatch failed after ${Date.now() - startedAt}ms: ${message}`,
      { cause },
    );
  }
}

/**
 * Meter one provider operation that never passes the paid-inference
 * governor — above all the owned 'elevate' stack, whose calls previously
 * left no trace in provider_usage_ledger at all. Computes the actual cost
 * from the rate card (published per-token rates; allocated Cloud Run
 * instance cost for 'elevate') and writes it through
 * record_provider_usage_v1, which also rolls the run's cost up into
 * studio_runs.cost and the Invicta job record. Returns false when the
 * model has no rate on the card: the call stays honestly unmetered
 * rather than carrying an invented number. Callers must treat metering
 * as best-effort — a metering failure never fails the job itself.
 */
export async function recordProviderUsage(
  db: SupabaseClient,
  input: {
    scopeKey: string;
    actorId?: string | null;
    runId?: string | null;
    jobId?: string | null;
    artifactFingerprint: string;
    provider: string;
    model: string;
    operation: string;
    inputUnits: number;
    outputUnits: number;
    latencyMs: number;
    status?: 'completed' | 'failed';
    /**
     * The tier that SERVED the call ('gpu' | 'cpu'), recorded on the
     * ledger row (provider_usage_ledger.inference_tier, migration
     * 20261229030000) so cost per account and the subscription GPU
     * gate are provable from the ledger. Omitted by callers with no
     * tier concept: their rows keep the legacy NULL, and the legacy
     * 13-argument RPC overload serves them exactly as before.
     */
    inferenceTier?: 'gpu' | 'cpu' | null;
  },
): Promise<boolean> {
  const actualCostMicros = computeActualCostMicros({
    provider: input.provider,
    model: input.model,
    inputTokens: input.inputUnits,
    outputTokens: input.outputUnits,
    latencyMs: input.latencyMs,
  });
  if (actualCostMicros === null) return false;
  const { error } = await db.rpc(
    'record_provider_usage_v1' as never,
    {
      p_scope_key: input.scopeKey,
      p_actor_id: input.actorId ?? null,
      p_run_id: input.runId ?? null,
      p_job_id: input.jobId ?? null,
      p_artifact_fingerprint: input.artifactFingerprint,
      p_provider: input.provider,
      p_model: input.model,
      p_operation: input.operation,
      p_input_units: Math.max(0, Math.floor(input.inputUnits || 0)),
      p_output_units: Math.max(0, Math.floor(input.outputUnits || 0)),
      p_actual_cost_micros: actualCostMicros,
      p_latency_ms: Math.max(0, Math.round(input.latencyMs || 0)),
      p_status: input.status ?? 'completed',
      ...(input.inferenceTier !== undefined
        ? { p_inference_tier: input.inferenceTier }
        : {}),
    } as never,
  );
  if (error) throw new Error(`Provider usage could not be recorded: ${error.message}`);
  return true;
}

/**
 * Direct ledger write for a MEDIA call (image generation, speech
 * synthesis, transcription, video generation), Dec 29, 2026. Media
 * calls never pass the token-shaped cost path — before this, no media
 * call wrote a provider-cost row at all, so the owner's real media
 * spend was invisible in provider_usage_ledger even where the customer
 * credit ledger already attributed the charge. The media rate card
 * (computeMediaCostMicros) prices the call from the provider's
 * published per-unit rate; a provider/model with no published rate
 * returns false and stays honestly unmetered. Media units (images,
 * characters, audio minutes, video seconds) ride the row's
 * input_units; output_units is 0 — the units are not tokens and are
 * never presented as tokens.
 */
export async function recordMediaUsage(
  db: SupabaseClient,
  input: {
    scopeKey: string;
    actorId?: string | null;
    runId?: string | null;
    jobId?: string | null;
    artifactFingerprint: string;
    provider: string;
    model: string;
    operation: string;
    /** Media units consumed, in the rate card's unit for the model. */
    units: number;
    /** Size variant for per-image pricing, e.g. '1024x1024'. */
    variant?: string;
    latencyMs: number;
    status?: 'completed' | 'failed';
  },
): Promise<boolean> {
  const actualCostMicros = computeMediaCostMicros({
    provider: input.provider,
    model: input.model,
    units: input.units,
    variant: input.variant,
  });
  if (actualCostMicros === null) return false;
  const { error } = await db.rpc(
    'record_provider_usage_v1' as never,
    {
      p_scope_key: input.scopeKey,
      p_actor_id: input.actorId ?? null,
      p_run_id: input.runId ?? null,
      p_job_id: input.jobId ?? null,
      p_artifact_fingerprint: input.artifactFingerprint,
      p_provider: input.provider,
      p_model: input.model,
      p_operation: input.operation,
      p_input_units: Math.max(0, Math.round((input.units || 0) * 1000) / 1000),
      p_output_units: 0,
      p_actual_cost_micros: actualCostMicros,
      p_latency_ms: Math.max(0, Math.round(input.latencyMs || 0)),
      p_status: input.status ?? 'completed',
    } as never,
  );
  if (error) throw new Error(`Provider usage could not be recorded: ${error.message}`);
  return true;
}

import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';
import { executePaidInference, paidArtifactFingerprint, PaidInferenceReconciliationRequired, reservePaidInference, type ProviderUsage } from './paid-inference-gateway';
import { recordCouncilFailure, type CouncilFailureStage } from './council-diagnostics';
import type { AIProvider } from './types';
import { AnthropicProvider } from './providers/anthropic';
import { GeminiProvider } from './providers/gemini';
import { GroqProvider } from './providers/groq';
import { OpenAIProvider } from './providers/openai';

export type CouncilAdvisorProvider = 'openai' | 'anthropic' | 'gemini' | 'groq';

export const councilAdvisorRoles: Record<CouncilAdvisorProvider, string> = {
  openai: 'Propose an approach',
  anthropic: 'Review risks and assumptions',
  gemini: 'Cross-check evidence and alternatives',
  groq: 'Identify practical verification steps',
};

function usesVendorEndpoint(configured: string | undefined, vendorUrl: string): boolean {
  return !configured || configured.replace(/\/+$/, '') === vendorUrl;
}

const advisors: Record<CouncilAdvisorProvider, { model: string; transport: () => AIProvider; vendorEndpoint?: () => boolean }> = {
  openai: {
    model: 'gpt-4.1-mini', transport: () => new OpenAIProvider({ maxRetries: 0 }),
    vendorEndpoint: () => usesVendorEndpoint(process.env.OPENAI_BASE_URL, 'https://api.openai.com/v1'),
  },
  anthropic: { model: 'claude-sonnet-4-5', transport: () => new AnthropicProvider() },
  gemini: { model: 'gemini-3.1-flash-lite', transport: () => new GeminiProvider() },
  groq: {
    model: 'openai/gpt-oss-20b', transport: () => new GroqProvider({ maxRetries: 0 }),
    vendorEndpoint: () => usesVendorEndpoint(process.env.GROQ_BASE_URL, 'https://api.groq.com'),
  },
};

export function getRequestedCouncilAdvisors(): CouncilAdvisorProvider[] {
  const roster = new Set((process.env.STUDIO_COUNCIL_PROVIDERS ?? 'openai,anthropic,gemini,groq')
    .split(',').map(name => name.trim().toLowerCase()));
  return (Object.keys(advisors) as CouncilAdvisorProvider[])
    .filter(provider => roster.has(provider));
}

export function getCouncilAdvisors(): CouncilAdvisorProvider[] {
  return getRequestedCouncilAdvisors().filter(provider => {
    const advisor = advisors[provider];
    return advisor.vendorEndpoint?.() !== false && advisor.transport().isAvailable();
  });
}

type AdvisorStatus = 'unavailable' | 'approval_required' | 'budget_exceeded' | 'duplicate' | 'cancelled' | 'failed';
export type CouncilAdvice =
  | { status: 'fulfilled'; provider: CouncilAdvisorProvider; model: string; content: string; requestId: string }
  | { status: AdvisorStatus; provider: CouncilAdvisorProvider; requestId?: string };

const operation = 'studio-council-advice';
const scopeKey = 'studio-chat';
// Reserve the interactive Studio allowance for each individual bounded call.
// The database owns approval, spend, concurrency and the final dispatch claim.
const projectedCostMicros = 100_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function requestCouncilAdvice(input: {
  db: SupabaseClient;
  actorId: string;
  jobId: string;
  provider: CouncilAdvisorProvider;
  brief: string;
  signal?: AbortSignal;
}): Promise<CouncilAdvice> {
  const { actorId, jobId, provider, brief, db } = input;
  if (input.signal?.aborted) return { provider, status: 'cancelled' };
  if (!uuid.test(actorId) || !uuid.test(jobId) || !brief.trim() || brief.length > 8_000) {
    return { provider, status: 'failed' };
  }
  if (!getCouncilAdvisors().includes(provider)) return { provider, status: 'unavailable' };

  const advisor = advisors[provider];
  const identity = { actorId, jobId, provider, brief, operation };
  const fingerprint = paidArtifactFingerprint({ ...identity, model: advisor.model });
  const idempotencyKey = operation + ':' + paidArtifactFingerprint(identity);
  const deadline = AbortSignal.timeout(16_000);
  const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
  let receipt: string | undefined;
  let usage: ProviderUsage | null = null;
  let stage: CouncilFailureStage = 'reservation';
  try {
    const result = await executePaidInference({
      db,
      authorize: () => reservePaidInference(db, {
        scopeKey, actorId, runId: jobId, artifactFingerprint: fingerprint,
        idempotencyKey, provider, model: advisor.model, operation, projectedCostMicros,
      }),
      dispatch: async requestId => {
        receipt = requestId;
        stage = 'dispatch';
        let answer: { model: string; content: string };
        try {
          signal.throwIfAborted();
          const response = await advisor.transport().chat({
            model: advisor.model, maxTokens: 768, temperature: 0.2, jsonMode: false, signal,
            messages: [
              { role: 'system', content: councilAdvisorRoles[provider] + '. Advise on the supplied brief only. You have no tools or access to private records. State assumptions and distinguish recommendations from verified facts.' },
              { role: 'user', content: brief },
            ],
          });
          if (!response.content?.trim() || !response.model?.trim()) throw new Error('Empty response');
          if (response.usage) {
            usage = {
              provider, model: response.model,
              inputUnits: response.usage.promptTokens,
              outputUnits: response.usage.completionTokens,
            };
          }
          answer = { model: response.model, content: response.content.trim() };
        } catch (error) {
          // Transport errors can echo prompt text or a credential-bearing URL.
          // Preserve uncertainty for billing reconciliation without persisting raw diagnostics.
          if (signal.aborted || /timeout|timed out|abort|socket hang up|connection reset|ECONNRESET|ETIMEDOUT/i.test(String(error))) {
            throw new Error('Council advisor request aborted or timed out', { cause: error });
          }
          throw new Error('Council advisor request failed', { cause: error });
        }
        // Commit the response before marking the paid request complete. A failed
        // save requires reconciliation and must never purchase the call again.
        stage = 'artifact-save';
        try {
          const { error } = await db.from('paid_inference_artifacts').insert({
            scope_key: scopeKey, artifact_fingerprint: fingerprint, asset_type: operation,
            validation_status: 'valid', source_request_id: requestId,
            storage_location: 'paid_inference_artifacts.metadata',
            metadata: answer,
          });
          if (error) throw error;
        } catch (cause) {
          throw new PaidInferenceReconciliationRequired('Council answer persistence requires reconciliation', { cause });
        }
        stage = 'settlement';
        return answer;
      },
      usageOf: () => usage,
      meterAs: { provider, model: advisor.model },
    });
    if (result.value && result.requestId) {
      return { provider, status: 'fulfilled', requestId: result.requestId, ...result.value };
    }
    let status: AdvisorStatus = 'unavailable';
    if (result.decision === 'approval_required' || result.decision === 'budget_exceeded') status = result.decision;
    if (result.decision === 'duplicate' || result.decision === 'cache_hit') {
      stage = 'receipt-lookup';
      const { data, error } = await db.from('paid_inference_artifacts')
        .select('source_request_id,metadata,paid_inference_requests!inner(id)')
        .eq('scope_key', scopeKey).eq('artifact_fingerprint', fingerprint)
        .eq('asset_type', operation).eq('validation_status', 'valid')
        .eq('paid_inference_requests.actor_id', actorId).eq('paid_inference_requests.run_id', jobId)
        .eq('paid_inference_requests.provider', provider).eq('paid_inference_requests.artifact_fingerprint', fingerprint)
        .eq('paid_inference_requests.idempotency_key', idempotencyKey)
        .in('paid_inference_requests.status', ['completed', 'uncertain', 'reconciling'])
        .eq('paid_inference_requests.scope_key', scopeKey).eq('paid_inference_requests.operation', operation)
        .maybeSingle();
      if (error) throw new Error('Advisor receipt lookup failed', { cause: error });
      const stored = data?.metadata as { model?: unknown; content?: unknown } | null;
      if (data?.source_request_id && (!result.requestId || data.source_request_id === result.requestId)
        && typeof stored?.model === 'string' && stored.model && typeof stored.content === 'string' && stored.content) {
        return { provider, status: 'fulfilled', requestId: data.source_request_id, model: stored.model, content: stored.content };
      }
      status = 'duplicate';
    }
    if (result.decision === 'retry_exhausted') status = 'failed';
    return { provider, status, requestId: result.requestId };
  } catch (error) {
    recordCouncilFailure(stage, jobId, provider, error);
    return { provider, status: signal.aborted ? 'cancelled' : 'failed', requestId: receipt };
  }
}

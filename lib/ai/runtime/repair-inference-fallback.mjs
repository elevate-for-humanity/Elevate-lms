/**
 * Repair-path provider fallback (PARIS queue completion, Item 7,
 * Dec 28, 2026).
 *
 * The audit this closes: the PARIS repair path was owned-model-only at
 * every layer, so an owned model that was NOT READY in the
 * configuration sense — not configured, authentication failed, model
 * unavailable, untrusted/invalid endpoint — failed the repair outright
 * (OWNED_MODEL_NOT_READY -> PARIS_PATCH_FAILED -> blocked), and an
 * inference outage that exhausted the same-provider retry budget ended
 * as a terminal PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE failure. The
 * configured provider chain existed only as documentation
 * (AGENTS.md: AI_PROVIDER_ORDER, default
 * elevate -> cloudflare -> groq -> gemini -> google -> anthropic ->
 * azure -> openai); nothing in the repair path ever engaged it, and the
 * general aiChat surface is pinned by contract test to NEVER fall back
 * (tests/unit/ai-canonical-provider.test.ts: "fails on the configured
 * provider without calling a configured fallback"). This module is
 * therefore scoped to the repair path only: callers opt in explicitly
 * with providerPolicy 'repair-fallback', and every engagement is
 * recorded by the caller (governance event + attempt history) — a
 * silent substitution is exactly what the canonical rule forbids.
 *
 * Classification doctrine, kept from the existing repair code:
 *  - TRANSIENT owned-model verdicts (request_failed / timeout /
 *    gateway-class 408/429/5xx while saturated or cold-starting) do NOT
 *    engage a fallback. "Busy is not dead" (Dec 25, 2026): those defer
 *    through PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE and the same run
 *    retries the owned model.
 *  - NOT-READY verdicts (configuration truth: not_configured,
 *    authentication_failed, model_unavailable, invalid_endpoint,
 *    trusted_endpoint_required, google_endpoint_required) engage the
 *    fallback chain immediately — deferring can never heal them.
 *  - A PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE whose same-provider
 *    retry budget is exhausted (reason 'transient_retries_exhausted')
 *    engages the fallback chain instead of dying as a terminal
 *    failure: the budget was spent, the owned model had its retries.
 */

/** The documented default chain (AGENTS.md). AI_PROVIDER_ORDER, when
 * set, replaces it; 'elevate' is always the primary and is removed
 * from the fallback list. */
export const DEFAULT_REPAIR_PROVIDER_CHAIN = Object.freeze([
  'elevate', 'cloudflare', 'groq', 'gemini', 'google', 'anthropic', 'azure', 'openai',
]);

const KNOWN_PROVIDERS = new Set(DEFAULT_REPAIR_PROVIDER_CHAIN);

/** Probe statuses that are configuration truth, not load. */
export const OWNED_MODEL_NOT_READY_STATUSES = Object.freeze(new Set([
  'not_configured',
  'authentication_failed',
  'model_unavailable',
  'invalid_endpoint',
  'trusted_endpoint_required',
  'google_endpoint_required',
]));

/** Probe statuses that mean "busy / cold / unreachable right now". */
export const OWNED_MODEL_TRANSIENT_STATUSES = Object.freeze(new Set(['request_failed']));

export function repairProviderChain(env = process.env) {
  const ordered = typeof env?.AI_PROVIDER_ORDER === 'string'
    ? env.AI_PROVIDER_ORDER.split(',').map((name) => name.trim().toLowerCase()).filter(Boolean)
    : [];
  const source = ordered.length ? ordered : [...DEFAULT_REPAIR_PROVIDER_CHAIN];
  const chain = source.filter((name, index) => KNOWN_PROVIDERS.has(name) && source.indexOf(name) === index);
  return chain.includes('elevate') ? ['elevate', ...chain.filter((name) => name !== 'elevate')] : ['elevate', ...chain];
}

/** Fallback providers in engagement order (the chain minus the owned primary). */
export function repairFallbackProviders(env = process.env) {
  return repairProviderChain(env).slice(1);
}

/**
 * Classify an owned-model failure for the repair path.
 * Accepts a probe health object ({verified, status, httpStatus}), an
 * Error, or a staging response body ({error, reason}).
 * Returns {engage: boolean, kind: 'not-ready'|'retries-exhausted'|'transient'|'other', reason: string}.
 */
export function classifyOwnedModelFailure(input) {
  if (input && typeof input === 'object' && 'verified' in input) {
    if (input.verified) return { engage: false, kind: 'other', reason: 'verified' };
    const status = typeof input.status === 'string' ? input.status : '';
    if (OWNED_MODEL_NOT_READY_STATUSES.has(status)) return { engage: true, kind: 'not-ready', reason: status };
    if (OWNED_MODEL_TRANSIENT_STATUSES.has(status) || [408, 429, 500, 502, 503, 504].includes(input.httpStatus ?? 0)) {
      return { engage: false, kind: 'transient', reason: status || `http_${input.httpStatus}` };
    }
    return { engage: false, kind: 'other', reason: status || 'unknown' };
  }
  const message = input instanceof Error ? input.message : String(input?.error ?? input?.message ?? input ?? '');
  const reason = typeof input?.reason === 'string' ? input.reason : '';
  if (message.includes('OWNED_MODEL_NOT_READY')) {
    return { engage: true, kind: 'not-ready', reason: message.slice(0, 200) };
  }
  if (message.includes('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE')) {
    if (reason === 'transient_retries_exhausted') {
      return { engage: true, kind: 'retries-exhausted', reason };
    }
    return { engage: false, kind: 'transient', reason: reason || 'temporarily_unavailable' };
  }
  if (/Elevate LLM worker not configured/.test(message)) {
    return { engage: true, kind: 'not-ready', reason: 'not_configured' };
  }
  return { engage: false, kind: 'other', reason: message.slice(0, 200) };
}

/**
 * Run one repair inference with durable fallback engagement.
 *
 * `attempt(provider)` performs the inference call pinned to that
 * provider ('elevate' = the owned primary). `isAvailable(provider)` is
 * the caller's availability check (provider configuration); providers
 * that are not available are skipped, never attempted. `record(entry)`
 * is awaited before the first fallback attempt and once per outcome —
 * the engagement record is written BEFORE the substitute call runs, so
 * a crash mid-fallback still leaves the record. Record failures are
 * reported on the result, never swallowed silently and never allowed
 * to fail the inference itself (evidence is not a repair blocker, per
 * the governance layer's rule).
 *
 * Returns {value, providerUsed, fallbackEngaged, classification,
 * attempts: [{provider, ok, error?}], recordError?}.
 * Throws the primary's error, annotated with `fallbackAttempts`, when
 * no fallback completes.
 */
export async function runRepairInferenceWithFallback({ attempt, isAvailable, record, env = process.env, primaryError } = {}) {
  if (typeof attempt !== 'function') throw Error('REPAIR_FALLBACK_ATTEMPT_REQUIRED');
  const available = typeof isAvailable === 'function' ? isAvailable : () => true;
  const writeRecord = typeof record === 'function' ? record : async () => undefined;
  const attempts = [];
  let recordError;
  const recordOnce = async (entry) => {
    try { await writeRecord(entry); } catch (error) { recordError ??= String(error?.message ?? error).slice(0, 200); }
  };

  let primaryFailure = primaryError;
  if (primaryFailure === undefined) {
    try {
      const value = await attempt('elevate');
      return { value, providerUsed: 'elevate', fallbackEngaged: false, classification: null, attempts: [{ provider: 'elevate', ok: true }] };
    } catch (error) {
      primaryFailure = error;
    }
  }
  attempts.push({ provider: 'elevate', ok: false, error: String(primaryFailure?.message ?? primaryFailure).slice(0, 200) });

  const classification = classifyOwnedModelFailure(primaryFailure);
  if (!classification.engage) {
    throw Object.assign(primaryFailure instanceof Error ? primaryFailure : Error(String(primaryFailure)), { fallbackAttempts: attempts, fallbackClassification: classification });
  }

  for (const provider of repairFallbackProviders(env)) {
    if (!available(provider)) { attempts.push({ provider, ok: false, error: 'not_available' }); continue; }
    await recordOnce({ event: 'inference-fallback', provider, from: 'elevate', kind: classification.kind, reason: classification.reason, phase: 'engaged' });
    try {
      const value = await attempt(provider);
      attempts.push({ provider, ok: true });
      await recordOnce({ event: 'inference-fallback', provider, from: 'elevate', kind: classification.kind, reason: classification.reason, phase: 'completed' });
      return { value, providerUsed: provider, fallbackEngaged: true, classification, attempts, ...(recordError ? { recordError } : {}) };
    } catch (error) {
      attempts.push({ provider, ok: false, error: String(error?.message ?? error).slice(0, 200) });
    }
  }
  await recordOnce({ event: 'inference-fallback', provider: null, from: 'elevate', kind: classification.kind, reason: classification.reason, phase: 'exhausted' });
  throw Object.assign(primaryFailure instanceof Error ? primaryFailure : Error(String(primaryFailure)), { fallbackAttempts: attempts, fallbackClassification: classification });
}

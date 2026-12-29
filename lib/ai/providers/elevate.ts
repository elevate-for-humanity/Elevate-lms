import type { AIProvider, ChatCompletionOptions, ChatCompletionResult } from '../types';
import { normalizeStructuredOutput } from './structured-output';
import { requestsJson } from './structured-output';
import { currentOwnedModelPool, normalizeOwnedModelPool, resolveOwnedModelConnection } from './owned-model-config.mjs';
import { ownedModelHeaders } from './google-runtime-auth.mjs';

// Bound one inference request below the Admin repair phase's 300s deadline.
// Long-running structured repair planning regularly exceeds the old 120s default.
const DEFAULT_TIMEOUT_MS = 210_000;
const DEFAULT_CONTEXT_TOKENS = 8192;
const COMPLETION_SAFETY_TOKENS = 512;

// Exported for PR2 (#2515) tests: the 210s default, 270s clamp and 30s
// floor are the timeout budget the turn estimator plans against.
export function elevateRequestTimeoutMs(): number {
  const configured = Number.parseInt(process.env.ELEVATE_LLM_TIMEOUT_MS ?? '', 10);
  if (!Number.isFinite(configured)) return DEFAULT_TIMEOUT_MS;
  // Cloud Run terminates owned CPU HTTP requests at 300s. Leave a 30s
  // cancellation/cleanup margin rather than waiting for the platform 504.
  return Math.min(270_000, Math.max(30_000, configured));
}

/**
 * The GPU tier's request window (Dec 28, 2026 — the timeout fix).
 * The window above is sized for the CPU worker, whose Cloud Run
 * service terminates requests at 300s. The GPU service
 * (elevate-owned-llm) is a different platform shape: its request
 * timeout is 900s and it scales to zero, so a waited-on GPU call
 * must first pay the wake — instance start plus the 30B model's
 * load — before generation begins. Measured on the live service
 * (ops-owned-model-probe workflow, Dec 29, 2026, service idle
 * beforehand): the first request was still being held by the
 * platform at 301s when the HTTP client's own headers timeout
 * (Node fetch/undici, 300s by default) cut it; the next request
 * answered in 40.6s as the instance finished loading — the full
 * cold path to first inference is ~341s — and warm calls then
 * answered in ~0.1s, four in parallel in ≤0.16s each. A window
 * sized for warm calls (the old shared 210-270s) therefore cut
 * EVERY cold GPU call mid-wake: the caller saw a timeout while
 * the service was still starting, which is the EXECUTION_FAILED /
 * no-usage-row family that refunded Studio jobs on Dec 28, 2026.
 * The GPU default covers the measured cold path plus a split-call
 * generation with margin, and the clamp leaves the same margin
 * discipline under the GPU service's own 900s platform deadline
 * (60s, because a cold request may also queue behind the wake of
 * the instance that will serve it). The client-side 300s headers
 * wall is handled in chat(): a GPU attempt cut there is retried
 * once on the same tier — by then the wake is paid or nearly
 * paid — before the honest CPU fallback engages.
 * ELEVATE_LLM_GPU_TIMEOUT_MS overrides per service, exactly as
 * ELEVATE_LLM_TIMEOUT_MS does for the CPU window. Callers that do
 * not name a tier keep the CPU window — the PARIS turn estimator
 * and the chunked-generation planner budget against it unchanged.
 */
export const ELEVATE_GPU_TIMEOUT_DEFAULT_MS = 480_000;
export const ELEVATE_GPU_TIMEOUT_MAX_MS = 840_000;
export function elevateRequestTimeoutForTierMs(tier: 'gpu' | 'cpu'): number {
  if (tier !== 'gpu') return elevateRequestTimeoutMs();
  const configured = Number.parseInt(process.env.ELEVATE_LLM_GPU_TIMEOUT_MS ?? '', 10);
  if (!Number.isFinite(configured)) return ELEVATE_GPU_TIMEOUT_DEFAULT_MS;
  return Math.min(ELEVATE_GPU_TIMEOUT_MAX_MS, Math.max(30_000, configured));
}
const SERVED_MODEL = 'elevate-admin-runtime';

/** Sleep that ends early (rejecting with the abort reason) when the
 * caller's signal aborts, so a contention wait never outlives its caller. */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function configuredContextTokens(): number {
  const configured = Number.parseInt(process.env.ELEVATE_LLM_CONTEXT_TOKENS ?? '', 10);
  if (!Number.isFinite(configured)) return DEFAULT_CONTEXT_TOKENS;
  return Math.max(2048, configured);
}

/**
 * The context capacity of ONE owned serving tier, read from that tier's
 * own stamp — never a hardcoded raise, and never one tier's number
 * applied to the other (universal chat, Dec 27, 2026):
 * - CPU: ELEVATE_LLM_CONTEXT_TOKENS, the app-side budget the activation
 *   script stamps to match the CPU worker's physical slots
 *   (--ctx-size 16384 --parallel 2 = 8,192 per slot; default 8,192).
 * - GPU: ELEVATE_LLM_GPU_CONTEXT_TOKENS, the stamp the GPU deployment
 *   sets to its vLLM worker's --max-model-len (the worker image's own
 *   default is also 8,192, so an unstamped GPU deployment budgets
 *   8,192 — the stamp and the worker flag are one contract, set
 *   together by the GPU tier's deployment, exactly as the CPU pair).
 * Raising a stamp without raising the worker it names would desync
 * the budget from the physical slots and create silent truncation;
 * elevateCompletionBudget below throws the named too-large error
 * instead of truncating, on either tier.
 */
export function ownedContextTokensForTier(tier: 'gpu' | 'cpu'): number {
  if (tier === 'gpu') {
    const configured = Number.parseInt(process.env.ELEVATE_LLM_GPU_CONTEXT_TOKENS ?? '', 10);
    if (!Number.isFinite(configured)) return DEFAULT_CONTEXT_TOKENS;
    return Math.max(2048, configured);
  }
  return configuredContextTokens();
}

// Owned-CPU time fit. The CPU worker's calibrated planning rates — the same
// constants and env overrides lib/devstudio/repair-inference-time-budget.mjs
// budgets PARIS repair turns against (measured on the owned CPU worker;
// live throughput has run below them, which the reserve below absorbs).
// Profile (production paris_runtime_events, 2026-12-09→23): ai.chat on the
// elevate provider completed 556 calls at avg 54.4s / p50 51.1s and failed
// 20, nine of them at exactly the 270,020ms clamp — generations whose
// prompt + completion could never fit the window, started anyway. At
// ~27.5 prompt tokens/s and ~6.8 completion tokens/s, a generation-class
// completion allowance is a time allowance: budget it against the same
// window the fetch enforces, and refuse fast — before a slot is burned —
// when even the minimum useful completion cannot fit. The worker does
// not cancel a generation when its client disconnects, so a doomed turn
// also orphans its slot until the watchdog kills it.
export const ELEVATE_CPU_PREFILL_TOKENS_PER_SEC = 27.53802784239552;
export const ELEVATE_CPU_DECODE_TOKENS_PER_SEC = 6.809623359731973;
export const ELEVATE_MIN_USEFUL_COMPLETION_TOKENS = 384;
// A request for at least this many completion tokens is a generation
// (whole-artifact) request, the class the production profile shows dying
// at the window: the website generator asks for 10,000.
export const ELEVATE_GENERATION_CLASS_MIN_TOKENS = 4096;
// Mirrors PARIS_TURN_SAFETY_RESERVE_MS in the repair time budget: the
// admitted estimate must leave headroom under the hard deadline, because
// an aborted owned-CPU generation is terminal for the caller.
const TIME_FIT_RESERVE_MS = 45_000;

function cpuRate(envName: string, fallback: number): number {
  const configured = Number.parseFloat(process.env[envName] ?? '');
  return Number.isFinite(configured) && configured > 0 ? configured : fallback;
}

/** Completion tokens whose decode, after this prompt's prefill, fits the
 * owned-CPU request window at the calibrated planning rates. */
export function elevateTimeFitCompletionTokens(input: {
  promptTokens: number;
  timeoutMs: number;
}): number {
  const prefillMs =
    (input.promptTokens / cpuRate('PARIS_CPU_PREFILL_TOKENS_PER_SEC', ELEVATE_CPU_PREFILL_TOKENS_PER_SEC)) * 1000;
  const usableMs = input.timeoutMs - prefillMs - TIME_FIT_RESERVE_MS;
  if (usableMs <= 0) return 0;
  return Math.floor(
    (usableMs / 1000) * cpuRate('PARIS_CPU_DECODE_TOKENS_PER_SEC', ELEVATE_CPU_DECODE_TOKENS_PER_SEC),
  );
}

/**
 * vLLM rejects requests when prompt + requested completion exceeds the served
 * model context window. Estimate conservatively and reserve a safety margin so
 * callers can request rich output without needing to know the active model's
 * context size.
 */
export function elevateCompletionBudget(options: ChatCompletionOptions): number {
  const promptCharacters = options.messages.reduce(
    (total, message) => total + message.content.length,
    0,
  );
  const estimatedPromptTokens =
    Math.ceil(promptCharacters / 3) + options.messages.length * 12;
  // The budget follows the tier that will actually serve the call:
  // resolve the caller's tier preference through the same connection
  // resolver the dispatch uses, then read THAT tier's capacity stamp.
  const servingTier = resolveOwnedModelConnection(process.env, {
    tier: options.inferenceTier,
    pool: requestedPoolFor(options),
  }).tier;
  const contextTokens = ownedContextTokensForTier(servingTier);
  const available = contextTokens - estimatedPromptTokens - COMPLETION_SAFETY_TOKENS;
  if (available < 256) {
    throw new Error(
      `Elevate LLM prompt is too large for the configured ${contextTokens}-token context window`,
    );
  }

  const requested = options.maxTokens ?? 4096;
  return Math.max(1, Math.min(requested, available));
}

/**
 * The budget actually dispatched to the worker. elevateCompletionBudget
 * above is the context-capacity contract other components probe to size
 * their own requests (council synthesis, owned team review) — its
 * semantics do not change. The dispatch budget additionally applies the
 * owned-CPU time fit to generation-class requests (a caller asking for a
 * whole artifact: >= 4096 completion tokens, also the default for an
 * unspecified request): the allowance is clamped to what can decode
 * inside the request window after this prompt's prefill, and when even
 * the minimum useful completion cannot fit, the request is refused here
 * — in ~0ms, before a worker slot is burned — with the named error.
 * Smaller requests keep the context budget: their callers own their time
 * admission (PARIS budgetRepairTurn defers oversized repair turns
 * itself; chat completions stop far short of their allowance). The GPU
 * tier decodes orders of magnitude faster; the fit is CPU-only (the
 * repair time budget likewise skips GPU).
 */
export function elevateDispatchBudget(options: ChatCompletionOptions): number {
  const contextBudget = elevateCompletionBudget(options);
  const requested = options.maxTokens ?? 4096;
  if (requested < ELEVATE_GENERATION_CLASS_MIN_TOKENS) return contextBudget;
  if (resolveOwnedModelConnection(process.env, { tier: options.inferenceTier, pool: requestedPoolFor(options) }).tier !== 'cpu') return contextBudget;
  const promptCharacters = options.messages.reduce(
    (total, message) => total + message.content.length,
    0,
  );
  const estimatedPromptTokens =
    Math.ceil(promptCharacters / 3) + options.messages.length * 12;
  const fit = elevateTimeFitCompletionTokens({
    promptTokens: estimatedPromptTokens,
    timeoutMs: elevateRequestTimeoutMs(),
  });
  if (fit < ELEVATE_MIN_USEFUL_COMPLETION_TOKENS) {
    throw new Error(
      `ELEVATE_TURN_EXCEEDS_TIME_BUDGET: estimated prompt of ${estimatedPromptTokens} tokens leaves room for ${fit} completion tokens inside the ${elevateRequestTimeoutMs()}ms owned-CPU window at calibrated rates (minimum useful ${ELEVATE_MIN_USEFUL_COMPLETION_TOKENS}); split the generation into smaller turns or route it through the worker queue`,
    );
  }
  return Math.max(1, Math.min(contextBudget, fit));
}

type OpenAIChatChoice = {
  message?: { content?: string | null };
  finish_reason?: string | null;
};

type OpenAIChatResponse = {
  model?: string;
  choices?: OpenAIChatChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string };
};

type OwnedConnection = ReturnType<typeof resolveOwnedModelConnection>;

/**
 * Pool-aware resolution (engine separation, Dec 29, 2026): the
 * caller's explicit inferencePool wins, then the ambient pool a
 * family entry point set with runWithOwnedModelPool, then no pool —
 * the legacy resolution, unchanged. Every dispatch-path resolution
 * in this provider goes through here so a call's budget probe, its
 * connection, and its receipt all describe the same serving.
 */
function requestedPoolFor(options: ChatCompletionOptions): 'house' | 'customer' | 'build' | undefined {
  return normalizeOwnedModelPool(options.inferencePool) ?? currentOwnedModelPool() ?? undefined;
}

function resolvePooledConnection(options: ChatCompletionOptions): OwnedConnection {
  return resolveOwnedModelConnection(process.env, {
    tier: options.inferenceTier,
    pool: requestedPoolFor(options),
  });
}

/** The pool fields a result carries when a pool was in play. */
function poolReceipt(connection: OwnedConnection): Partial<ChatCompletionResult> {
  if (!connection.requestedPool) return {};
  return {
    ...(connection.pool ? { inferencePool: connection.pool } : {}),
    requestedPool: connection.requestedPool,
    ...(connection.poolFellBack ? { poolFallback: true } : {}),
  };
}

/**
 * Honest tier degradation (Dec 27, 2026): a waited-on GPU attempt that
 * failed at the transport level — the endpoint unreachable (network
 * TypeError), a gateway 502/503/504, or the provider-side request
 * deadline (TimeoutError) — may retry once on the CPU tier. A caller
 * abort is never eligible: the caller ended the call, and the error's
 * name/signal state proves it. Content failures, model-receipt
 * failures and 4xx responses are never masked by a tier switch.
 */
function isTierFallbackEligible(error: unknown, options: ChatCompletionOptions): boolean {
  if (options.signal?.aborted) return false;
  if (error instanceof Error && error.name === 'AbortError') return false;
  if (error instanceof TypeError) return true;
  if (error instanceof Error && error.name === 'TimeoutError') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /HTTP (502|503|504)\b/.test(message);
}

function cpuFallbackConnection(pool?: 'house' | 'customer' | 'build'): OwnedConnection | null {
  // A GPU->CPU tier fallback resolves its CPU connection inside the
  // caller's own pool: a degraded customer call lands on customer
  // CPU seats, never on the house's.
  const cpu = resolveOwnedModelConnection(process.env, { tier: 'cpu', pool });
  return cpu.configured && cpu.base && cpu.token && cpu.tier === 'cpu' ? cpu : null;
}

/**
 * Elevate self-hosted inference provider.
 *
 * Talks to the platform-owned vLLM worker (services/llm-gpu-worker) through
 * its OpenAI-compatible /v1/chat/completions endpoint. This is the fully
 * self-controlled inference path: no commercial provider is involved.
 *
 * Configuration comes from the canonical secret stores:
 *   ELEVATE_LLM_URL    — legacy endpoint alias; ELEVATE_LLM_CPU_URL is authoritative
 *   ELEVATE_LLM_SECRET — shared bearer token minted at provisioning time
 */
export class ElevateProvider implements AIProvider {
  readonly name = 'elevate' as const;

  isAvailable(): boolean {
    const connection = resolveOwnedModelConnection();
    return Boolean(connection.base && connection.token);
  }

  async *chatStream(options: ChatCompletionOptions): AsyncGenerator<string, ChatCompletionResult | undefined> {
    const connection = resolvePooledConnection(options);
    if (!connection.base || !connection.token) throw new Error('Elevate LLM worker not configured (ELEVATE_LLM_URL / ELEVATE_LLM_SECRET)');
    let yielded = false;
    const primary = this.streamOnConnection(connection, options);
    let primaryExhausted = false;
    try {
      // Manual iteration (not for-await) so the sub-generator's return
      // value — the call's usage receipt — is captured and returned to
      // the streaming service for metering.
      let step = await primary.next();
      while (step.done !== true) {
        yielded = true;
        yield step.value;
        step = await primary.next();
      }
      primaryExhausted = true;
      return step.value;
    } catch (error) {
      // Streaming fallback is only honest before the first token: once
      // content has flowed, a mid-stream failure surfaces as-is rather
      // than splicing a second generation onto the first.
      if (!yielded && connection.tier === 'gpu' && options.inferenceTier === 'gpu' && isTierFallbackEligible(error, options)) {
        // Wake retry first, exactly as in chat(): one same-tier
        // retry for an attempt cut while the GPU service was still
        // waking, then the CPU fallback.
        try {
          return yield* this.streamOnConnection(connection, options);
        } catch (retryError) {
          if (!isTierFallbackEligible(retryError, options)) throw retryError;
          const cpu = cpuFallbackConnection(requestedPoolFor(options));
          if (cpu) {
            const receipt = yield* this.streamOnConnection(cpu, options);
            return receipt
              ? { ...receipt, inferenceTier: 'cpu', requestedTier: 'gpu', tierFallback: true }
              : receipt;
          }
          throw retryError;
        }
      }
      throw error;
    } finally {
      if (!primaryExhausted) {
        await primary.return(undefined as never).catch(() => undefined);
      }
    }
  }

  /**
   * Slot-contention retry (Dec 27, 2026): the owned worker answers
   * HTTP 429 when all its inference slots are busy. A 429 means the
   * request was REJECTED before any generation started — no orphan
   * generation, no double charge — so waiting briefly and retrying is
   * safe, unlike retrying a long attempt (which this provider
   * deliberately never does: the worker does not cancel a generation
   * when its client disconnects). Before this, a 429 failed the call
   * in under a second, and under crew contention the last lane to call
   * (ZORA) starved on slot rejections while its siblings held the
   * slots. Bounded: 5 retries, ~89s of backoff total, always inside
   * the caller's own signal; each attempt re-arms the full provider
   * window because the generation it pays for has not begun.
   * The budget was extended from 3 retries / ~19s on Dec 29, 2026:
   * the measured p95 owned-CPU generation is ~94s (production usage
   * ledger, Dec 23-29), so a 19s wait almost never outlives the
   * generation holding the last slot — the expiry surfaced as
   * PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE and killed 13 repair
   * patch attempts in that window. ~89s still cannot outwait a cold
   * scale-out instance (minutes; that is a capacity question, not a
   * retry question), but it covers the common case — a live slot
   * freeing as one of the running generations completes — and the
   * wait stays abortable, so a caller at its own deadline loses
   * nothing it was not already going to lose to the failure.
   */
  private async fetchChatWithSlotRetry(
    connection: OwnedConnection,
    body: string,
    callerSignal: AbortSignal | undefined,
  ): Promise<Response> {
    const base = connection.base as string;
    const token = connection.token as string;
    const backoffsMs = [2_000, 5_000, 12_000, 25_000, 45_000];
    for (let attempt = 0; ; attempt += 1) {
      // The attempt window follows the tier that will serve the
      // attempt: the GPU window covers a scale-to-zero wake, the
      // CPU window stays bounded by that service's 300s deadline.
      const attemptWindowMs = elevateRequestTimeoutForTierMs(connection.tier);
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, AbortSignal.timeout(attemptWindowMs)])
        : AbortSignal.timeout(attemptWindowMs);
      const response = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        headers: await ownedModelHeaders(base, token, { signal: callerSignal, tier: connection.tier }),
        body,
        signal,
      });
      if (response.status !== 429 || attempt >= backoffsMs.length) return response;
      await response.body?.cancel().catch(() => undefined);
      await abortableSleep(backoffsMs[attempt], callerSignal);
    }
  }

  private async *streamOnConnection(connection: OwnedConnection, options: ChatCompletionOptions): AsyncGenerator<string, ChatCompletionResult> {
    const response = await this.fetchChatWithSlotRetry(
      connection,
      JSON.stringify({
        model: SERVED_MODEL,
        messages: options.messages,
        temperature: options.temperature ?? 0.5,
        max_tokens: elevateDispatchBudget({...options, inferenceTier: connection.tier}),
        stream: true,
        // Ask the worker for a final usage chunk so the streamed call
        // produces the same usage receipt the non-streaming path
        // returns — without it a streamed call could not be metered.
        stream_options: { include_usage: true },
        ...(requestsJson(options) ? { response_format: { type: 'json_object' } } : {}),
      }),
      options.signal,
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Elevate LLM worker streaming request failed: HTTP ${response.status}`);
    }
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body?.cancel();
      throw new Error('Elevate LLM worker did not return an event stream');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;
    let hasContent = false;
    let assembledContent = '';
    let servedModel: string | undefined;
    let streamUsage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
    try {
      while (!completed) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        if (buffer.length > 1_048_576) throw new Error('Elevate LLM stream event exceeds the size limit');
        let boundary: RegExpExecArray | null;
        while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
          const event = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          if (data === '[DONE]') { completed = true; break; }
          const payload = JSON.parse(data) as {
            error?: unknown;
            model?: string;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
            choices?: Array<{ delta?: { content?: string | null } }>;
          };
          if (payload.error) throw new Error('Elevate LLM worker reported a stream error');
          if (typeof payload.model === 'string' && payload.model) servedModel = payload.model;
          if (payload.usage) streamUsage = payload.usage;
          const content = payload.choices?.[0]?.delta?.content;
          if (typeof content === 'string' && content) { hasContent = true; assembledContent += content; yield content; }
        }
        if (chunk.done && !completed) throw new Error('Elevate LLM stream ended before completion');
      }
      if (!hasContent) throw new Error('Elevate LLM worker returned no text content');
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    // The stream's usage receipt: the same shape chat() returns, so the
    // streaming service meters streamed calls exactly like whole calls.
    // The owned stack's cost is latency-based, so the receipt stays
    // honest even if a worker build omits the usage chunk — usage is
    // then simply absent, never invented.
    const promptTokens = streamUsage?.prompt_tokens ?? 0;
    const completionTokens = streamUsage?.completion_tokens ?? 0;
    return {
      content: normalizeStructuredOutput(assembledContent, options),
      model: servedModel || SERVED_MODEL,
      inferenceTier: connection.tier,
      ...(connection.requestedTier ? { requestedTier: connection.requestedTier } : {}),
      ...(connection.fellBack ? { tierFallback: true } : {}),
      ...poolReceipt(connection),
      ...(streamUsage
        ? {
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: streamUsage.total_tokens ?? promptTokens + completionTokens,
            },
          }
        : {}),
    };
  }

  async chat(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    if(options.strictModelReceipt && options.model!==SERVED_MODEL) throw new Error('Selected Elevate model unavailable');
    const connection = resolvePooledConnection(options);
    if (!connection.base || !connection.token) throw new Error('Elevate LLM worker not configured (ELEVATE_LLM_URL / ELEVATE_LLM_SECRET)');
    try {
      return await this.chatOnConnection(connection, options);
    } catch (error) {
      if (connection.tier === 'gpu' && options.inferenceTier === 'gpu' && isTierFallbackEligible(error, options)) {
        // Wake retry (Dec 28, 2026): a GPU attempt cut at the
        // transport level — most often the HTTP client's own 300s
        // headers timeout while the scale-to-zero service is still
        // waking (measured cold path ~341s, see
        // elevateRequestTimeoutForTierMs) — is retried ONCE on the
        // same tier before any fallback: the first attempt paid
        // most of the wake, so the retry reaches a ready or
        // nearly-ready instance (the probe's follow-up call landed
        // in 40.6s). This is the same safety class as the CPU
        // fallback below — the failed attempt produced no response
        // and no receipt, and only the retry's answer is ever
        // returned or recorded.
        try {
          return await this.chatOnConnection(connection, options);
        } catch (retryError) {
          if (!isTierFallbackEligible(retryError, options)) throw retryError;
          // Honest degradation: a waited-on call whose GPU attempts
          // failed at the transport level retries once on the CPU
          // tier and says so on the result (tierFallback). It never
          // fails toward outage while the CPU tier can serve, and
          // never masks a caller abort, a content failure, or a
          // strict model-receipt failure.
          const cpu = cpuFallbackConnection(requestedPoolFor(options));
          if (cpu) {
            const result = await this.chatOnConnection(cpu, options);
            return { ...result, inferenceTier: 'cpu', requestedTier: 'gpu', tierFallback: true };
          }
          throw retryError;
        }
      }
      throw error;
    }
  }

  private async chatOnConnection(connection: OwnedConnection, options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const response = await this.fetchChatWithSlotRetry(
      connection,
      JSON.stringify({
        model: SERVED_MODEL,
        messages: options.messages,
        temperature: options.temperature ?? 0.5,
        max_tokens: elevateDispatchBudget({...options, inferenceTier: connection.tier}),
        ...(requestsJson(options) ? { response_format: { type: 'json_object' } } : {}),
      }),
      options.signal,
    );

    const payload = (await response.json().catch(() => ({}))) as OpenAIChatResponse;
    if (!response.ok) {
      throw new Error(
        `Elevate LLM worker HTTP ${response.status}: ${payload.error?.message || 'request failed'}`.slice(0, 300),
      );
    }

    if(options.strictModelReceipt && (payload.model!==options.model || !payload.usage)) throw new Error('Exact Elevate model receipt unavailable');
    const content = payload.choices?.[0]?.message?.content ?? '';
    if (!String(content).trim()) throw new Error('Elevate LLM worker returned no text content');

    const promptTokens = payload.usage?.prompt_tokens ?? 0;
    const completionTokens = payload.usage?.completion_tokens ?? 0;

    return {
      content: normalizeStructuredOutput(String(content), options),
      model: payload.model || SERVED_MODEL,
      inferenceTier: connection.tier,
      ...(connection.requestedTier ? { requestedTier: connection.requestedTier } : {}),
      ...(connection.fellBack ? { tierFallback: true } : {}),
      ...poolReceipt(connection),
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: payload.usage?.total_tokens ?? promptTokens + completionTokens,
      },
    };
  }
}

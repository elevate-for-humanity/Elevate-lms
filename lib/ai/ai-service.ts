import { recordParisObservation } from './runtime/supervision';
import { repairFallbackProviders } from './runtime/repair-inference-fallback.mjs';
import { withLaminarSpan, withLaminarStream } from '@/lib/observability/laminar';
import { logger } from '@/lib/logger';
import { ensurePaidInferenceContext, hasPaidInferenceContext, requirePaidInferenceContext } from './paid-inference-context';
import { withResilience, breakers, CircuitBreaker, CircuitOpenError } from '@/lib/resilience';
import type {
  AIProvider,
  AIImageProvider,
  AIProviderName,
  AIImageProviderName,
  ChatCompletionOptions,
  ChatCompletionResult,
  ChatStreamReceiptHolder,
  ImageGenerationOptions,
  GeneratedImage,
  QuizGenerationOptions,
  QuizQuestion,
  GradingOptions,
  GradingResult,
} from './types';
import {
  ElevateProvider,
  OpenAIProvider,
  AnthropicProvider,
  GeminiProvider,
  GoogleProvider,
  CloudflareProvider,
  AzureProvider,
  StabilityProvider,
  GroqProvider,
  XAIProvider,
} from './providers';

const chatProviders: Record<string, () => AIProvider> = {
  elevate: () => new ElevateProvider(),
  gemini: () => new GeminiProvider(),
  google: () => new GoogleProvider(),
  groq: () => new GroqProvider(),
  xai: () => new XAIProvider(),
  cloudflare: () => new CloudflareProvider(),
  openai: () => new OpenAIProvider(),
  anthropic: () => new AnthropicProvider(),
  azure: () => new AzureProvider(),
};

const imageProviders: Record<string, () => AIImageProvider> = {
  dalle: () => new OpenAIProvider(),
  azure: () => new AzureProvider(),
  stability: () => new StabilityProvider(),
};

// One configured provider is authoritative. AI_PROVIDER is preferred; the
// first AI_PROVIDER_ORDER entry remains a migration-compatible way to select
// that same single authority. Course generation must repair a failed provider,
// never produce divergent artifacts through a silent provider substitution.
// An unset provider must not discover a billable external API by accident.
// Self-hosted inference is the platform default; operators may explicitly
// select another provider for a separately authorized workload.
const PROVIDER_DISCOVERY_ORDER = ['elevate'];
let discoveredProviderName: string | null = null;

function configuredProviderName(): string {
  const explicit = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (explicit) return explicit;
  if (discoveredProviderName) return discoveredProviderName;
  const ordered =
    process.env.AI_PROVIDER_ORDER?.split(',')
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name && name !== 'none') ?? [];
  const candidates = [...ordered, ...PROVIDER_DISCOVERY_ORDER].filter(
    (name, index, names) => names.indexOf(name) === index,
  );
  const discovered = candidates.find((name) => {
    const createProvider = chatProviders[name];
    return Boolean(createProvider && createProvider().isAvailable());
  });
  if (!discovered) return ordered[0] ?? PROVIDER_DISCOVERY_ORDER[0]!;
  discoveredProviderName = discovered;
  logger.warn(
    `[aiChat] AI_PROVIDER is not explicitly set; locking this process to discovered provider "${discovered}"`,
  );
  return discovered;
}
const CIRCUIT_RECOVERY_WAIT_MS = 31_000;
const disabledChatProviders = new Set<string>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTerminalProviderError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    message.includes('401') ||
    message.includes('invalid_api_key') ||
    message.includes('invalid api key') ||
    message.includes('no credits remaining') ||
    message.includes('insufficient_quota') ||
    message.includes('billing hard limit')
  );
}

const PROVIDER_CREDENTIAL_KEYS: Readonly<Record<string, readonly string[]>> = {
  elevate: ['ELEVATE_LLM_SECRET', 'ELEVATE_LLM_CPU_SECRET', 'ELEVATE_LLM_GPU_SECRET'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  google: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'],
  gemini: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'],
  xai: ['XAI_API_KEY'],
  groq: ['GROQ_API_KEY'],
};

/**
 * Credential self-heal (owner's Dec 24 regime: detect → self-grant → act →
 * verify → retry fresh, no human tap). A terminal credential failure may
 * mean the canonical store rotated the credential after this process
 * hydrated its env. Force one re-read of the canonical store; when any of
 * the provider's credential values actually changed, the caller retries
 * with the fresh value instead of quarantining the provider for the
 * process lifetime. Bounded: at most one heal attempt per aiChat call,
 * and only on credential-class failures.
 */
async function attemptCredentialSelfHeal(providerName: string): Promise<boolean> {
  const keys = PROVIDER_CREDENTIAL_KEYS[providerName];
  if (!keys?.length) return false;
  const before = keys.map((key) => process.env[key]);
  const { refreshSecrets } = await import('@/lib/secrets');
  await refreshSecrets();
  return keys.some((key, index) => process.env[key] !== before[index]);
}

function disableProviderForProcess(providerName: string, error: unknown): void {
  disabledChatProviders.add(providerName);
  logger.warn(
    `[aiChat] provider "${providerName}" quarantined for this process after terminal credential/billing failure`,
    {
      error: error instanceof Error ? error.message : String(error),
    },
  );
}

function configuredDefaultProvider(): string {
  return configuredProviderName();
}

function resolveChatProvider(): AIProvider {
  const preferred = configuredDefaultProvider() as AIProviderName;

  if (preferred !== 'none' && chatProviders[preferred] && !disabledChatProviders.has(preferred)) {
    const createProvider = chatProviders[preferred];
    if (!createProvider) throw new Error(`Unknown AI chat provider: ${preferred}`);
    const provider = createProvider();
    if (provider.isAvailable()) return provider;
    throw new Error(
      `Configured AI provider "${preferred}" is unavailable; repair its canonical configuration`,
    );
  }

  throw new Error(
    `Configured AI provider "${preferred}" is unknown or disabled; repair AI_PROVIDER configuration`,
  );
}

function resolveConfiguredChatProvider(options: ChatCompletionOptions): AIProvider {
  if (options.providerPolicy === 'repair-fallback') {
    // PARIS repair-path fallback (Item 7, Dec 28, 2026): the repair
    // machinery explicitly opted into the configured fallback chain
    // after the owned model was classified not-ready (see
    // lib/ai/runtime/repair-inference-fallback.mjs). The caller names
    // the exact fallback provider and records the engagement; this
    // resolver only honors that explicit, recorded pin. Every other
    // policy keeps the single-authority rule below untouched.
    const requested = options.provider?.trim().toLowerCase();
    if (requested === 'elevate' || !requested) {
      const provider = new ElevateProvider();
      if (provider.isAvailable()) return provider;
      throw new Error('Elevate-owned AI is unavailable; repair ELEVATE_LLM_URL / ELEVATE_LLM_SECRET before retrying');
    }
    const createProvider = chatProviders[requested];
    if (!createProvider) throw new Error(`Unknown AI repair-fallback provider: ${requested}`);
    if (disabledChatProviders.has(requested)) {
      throw new Error(`Repair-fallback provider "${requested}" is quarantined after a terminal failure`);
    }
    const provider = createProvider();
    if (!provider.isAvailable()) throw new Error(`Repair-fallback provider "${requested}" is not configured`);
    return provider;
  }
  if (options.providerPolicy === 'owned-only') {
    const provider = new ElevateProvider();
    if (provider.isAvailable()) return provider;
    throw new Error(
      'Elevate-owned AI is unavailable; repair ELEVATE_LLM_URL / ELEVATE_LLM_SECRET before retrying',
    );
  }
  const requested = options.provider?.trim().toLowerCase();
  if (requested && requested !== 'none' && requested !== 'auto') {
    const configured = configuredDefaultProvider();
    if (requested !== configured) {
      // A caller's provider preference is advisory, never a dead end: the
      // configured canonical provider serves the request and the result
      // receipt names the provider that actually answered. Hard-failing
      // mismatched requests killed every provider-naming caller at 0ms
      // (ledger: ~2,957 'approval'-classified ai.chat deaths from
      // 2026-11-03, the day the override throw landed). Callers that
      // truly require a specific provider use providerPolicy
      // 'owned-only' or the paid-inference gateway, which establishes
      // its authorization context by design.
      logger.warn(
        `[aiChat] provider preference "${requested}" differs from the configured provider "${configured}"; the configured provider serves this request`,
      );
      return resolveChatProvider();
    }
    const createProvider = chatProviders[requested];
    if (!createProvider) throw new Error(`Unknown AI chat provider: ${requested}`);
    if (disabledChatProviders.has(requested)) {
      throw new Error(
        `Selected AI provider "${requested}" is quarantined after a terminal failure`,
      );
    }
    const provider = createProvider();
    if (!provider.isAvailable()) {
      throw new Error(`Selected AI provider "${requested}" is not configured`);
    }
    return provider;
  }
  return resolveChatProvider();
}

function resolveImageProvider(): AIImageProvider {
  const preferred = (process.env.AI_IMAGE_PROVIDER || 'dalle') as AIImageProviderName;
  if (preferred !== 'none' && imageProviders[preferred]) {
    const createProvider = imageProviders[preferred];
    if (!createProvider) throw new Error(`Unknown AI image provider: ${preferred}`);
    const provider = createProvider();
    if (provider.isAvailable()) return provider;
  }

  for (const name of ['dalle', 'stability', 'azure']) {
    if (name === preferred) continue;
    const createProvider = imageProviders[name];
    if (!createProvider) continue;
    const provider = createProvider();
    if (provider.isAvailable()) return provider;
  }

  throw new Error('No AI image provider available. Set OPENAI_API_KEY or STABILITY_API_KEY.');
}

export async function aiChat(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
  return withLaminarSpan('ai.chat', {}, () => aiChatInternal(options));
}

/**
 * Bookkeeping wire (Dec 29, 2026 — LLM inventory): an aiChat call that no
 * paid-inference wrapper meters gets its provider_usage_ledger row here,
 * so every model call the platform pays for leaves a cost record. Calls
 * inside a paid-inference context are metered by their wrapper (gateway
 * finish), and callers that meter themselves pass
 * usageMetering:'caller' — both are skipped so no call is ever counted
 * twice. Best-effort by design: metering never fails, delays, or alters
 * a chat; it runs after the result exists and swallows its own errors.
 * Actor attribution rides the call's options (Dec 29, 2026 — quota
 * blindspot build): a caller that knows the acting person passes
 * actorId and the row lands under that person, so per-person internal
 * quotas can bind it; callers with no person in scope leave it unset
 * and the row lands unattributed under the shared 'ai-chat' scope,
 * exactly as before.
 */
async function recordAiChatUsage(
  result: ChatCompletionResult,
  latencyMs: number,
  correlationId?: string,
  actorId?: string | null,
): Promise<void> {
  try {
    if (!result?.model) return;
    const [{ recordProviderUsage, paidArtifactFingerprint }, { requireAdminClient }] =
      await Promise.all([
        import('./paid-inference-gateway'),
        import('@/lib/supabase/admin'),
      ]);
    const db = await requireAdminClient();
    await recordProviderUsage(db, {
      scopeKey: 'ai-chat',
      actorId: actorId ?? null,
      artifactFingerprint: paidArtifactFingerprint({
        operation: 'ai.chat',
        correlationId: correlationId ?? null,
        provider: result.provider ?? null,
        model: result.model,
        completedAt: new Date().toISOString(),
      }),
      provider: result.provider ?? 'elevate',
      model: result.model,
      operation: 'ai.chat',
      inputUnits: result.usage?.promptTokens ?? 0,
      outputUnits: result.usage?.completionTokens ?? 0,
      latencyMs,
    });
  } catch {
    // Metering is bookkeeping only; a ledger failure is never a chat failure.
  }
}

async function aiChatInternal(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
  const started = Date.now();
  const { correlationId, usageMetering, actorId, ...input } = options;
  let provider: AIProvider | undefined;
  try {
    provider = resolveConfiguredChatProvider(input);
    const result = await executeConfiguredChat(input, provider);
    if (usageMetering !== 'caller' && !hasPaidInferenceContext()) {
      await recordAiChatUsage(result, Date.now() - started, correlationId, actorId);
    }
    // Tier attribution (Dec 27, 2026): the elevate provider reports the
    // tier that actually served on the result (inferenceTier, with
    // tierFallback marking an honest GPU->CPU degradation). A GPU-served
    // call records under 'elevate-owned-gpu' so GPU service is provable
    // from the runtime ledger; before this, every call recorded the
    // flat provider name and the ledger could not show GPU service even
    // where it happened. CPU-served calls keep the exact 'elevate'
    // label the existing series uses.
    await recordParisObservation({kind:'inference', operation:'ai.chat', status:'completed', durationMs:Date.now()-started, provider:result.provider==='elevate'&&result.inferenceTier==='gpu'?'elevate-owned-gpu':result.provider, correlationId});
    return result;
  } catch (error) {
    await recordParisObservation({kind:'inference', operation:'ai.chat', status:'failed', durationMs:Date.now()-started, provider:provider?.name, correlationId, error});
    throw error;
  }
}

async function executeConfiguredChat(options: ChatCompletionOptions, provider: AIProvider): Promise<ChatCompletionResult> {
  // Elevate-owned inference is part of the platform runtime and must not require
  // paid-inference authorization. Metered/external providers retain the paid gate.
  if (provider.name !== 'elevate') requirePaidInferenceContext('ai-chat');
  const allowCircuitRecoveryWait = process.env.AI_CIRCUIT_RECOVERY_WAIT === '1';
  const passes = allowCircuitRecoveryWait ? 2 : 1;
  let credentialHealAttempted = false;

  for (let pass = 0; pass < passes; pass += 1) {
    try {
      const providerOptions = { ...options, provider: provider.name as AIProviderName };
      let attemptStartedAt = 0;
      const result = await withResilience(() => {
        attemptStartedAt = Date.now();
        return withLaminarSpan(
          'ai.provider.chat',
          { provider: provider.name },
          () => provider.chat(providerOptions),
          (response) => ({
            model: /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(response.model) ? response.model : undefined,
            inputTokens: response.usage?.promptTokens,
            outputTokens: response.usage?.completionTokens,
            totalTokens: response.usage?.totalTokens,
          }),
        );
      }, {
        circuitBreaker: CircuitBreaker.for(`ai:${provider.name}`, {
          failureThreshold: 5,
          resetTimeoutMs: 30_000,
        }),
        attempts: 2,
        baseDelayMs: 1000,
        label: `aiChat:${provider.name}`,
        shouldRetry: (err) => {
          // An owned-CPU attempt that ran 30s+ before failing is never
          // retried at this layer: the worker does not cancel a
          // generation when its client disconnects, so the retry would
          // re-pay the full prefill + decode while queueing behind its
          // own orphaned generation on the two-slot worker (orphans are
          // watchdog-killed only after 360s). Production profile
          // (2026-12-09→23): failed elevate calls averaged 178.7s — the
          // doubling class. Fast failures (cold worker, immediate 5xx)
          // still retry; retry decisions for long owned turns belong to
          // the job machinery above (PARIS checkpoints and deferrals,
          // queue drains), which can see the whole job.
          if (
            provider.name === 'elevate' &&
            attemptStartedAt > 0 &&
            Date.now() - attemptStartedAt >= 30_000
          ) {
            return false;
          }
          const msg = err instanceof Error ? err.message : String(err);
          return !/\b(400|401|403|404|408|429|504)\b/.test(msg) &&
            !/aborterror|timeouterror|aborted|timed out|timeout/i.test(msg) &&
            !msg.includes('content_policy') && !msg.includes('insufficient_quota');
        },
      });
      return { ...result, provider: provider.name };
    } catch (error) {
      if (isTerminalProviderError(error) && !credentialHealAttempted) {
        credentialHealAttempted = true;
        const healed = await attemptCredentialSelfHeal(provider.name).catch(() => false);
        if (healed) {
          logger.warn(
            '[aiChat] provider credential rotated in the canonical store; retrying with the fresh value instead of quarantining',
            { provider: provider.name },
          );
          provider = resolveConfiguredChatProvider(options);
          pass -= 1; // the heal retry does not consume a recovery pass
          continue;
        }
      }
      if (isTerminalProviderError(error)) disableProviderForProcess(provider.name, error);
      if (pass === 0 && allowCircuitRecoveryWait && error instanceof CircuitOpenError) {
        logger.warn(
          '[aiChat] configured provider attempts ended with an open circuit; waiting for provider recovery window',
          {
            waitMs: CIRCUIT_RECOVERY_WAIT_MS,
          },
        );
        await sleep(CIRCUIT_RECOVERY_WAIT_MS);
        provider = resolveConfiguredChatProvider(options);
        continue;
      }
      throw new Error(
        `Configured AI provider "${provider.name}" failed; repair that provider before retrying: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  throw new Error(`Configured AI provider "${provider.name}" did not recover`);
}

export async function* aiChatStream(options: ChatCompletionOptions): AsyncIterable<string> {
  const started = Date.now();
  const receiptHolder: ChatStreamReceiptHolder = options.streamReceiptHolder ?? {};
  try {
    yield* withLaminarStream('ai.stream', {}, () =>
      executeConfiguredStream({ ...options, streamReceiptHolder: receiptHolder }),
    );
    // Meter the streamed call from its usage receipt, exactly as
    // aiChat meters a whole call (Dec 29, 2026 — quota blindspot
    // build): streamed calls previously wrote no ledger row at all,
    // which left the largest staff surface (Dev Studio chat) invisible
    // to the per-person quotas. Same double-count guards as the
    // non-stream path: a self-metering caller or a paid-inference
    // context is metered by its wrapper, never twice.
    if (
      options.usageMetering !== 'caller' &&
      !hasPaidInferenceContext() &&
      receiptHolder.result?.model
    ) {
      await recordAiChatUsage(
        receiptHolder.result,
        Date.now() - started,
        options.correlationId,
        options.actorId,
      );
    }
    await recordParisObservation({kind:'inference',operation:'ai.stream',status:'completed',durationMs:Date.now()-started});
  } catch (error) {
    await recordParisObservation({kind:'inference',operation:'ai.stream',status:'failed',durationMs:Date.now()-started,error});
    throw error;
  }
}

async function* executeConfiguredStream(options: ChatCompletionOptions): AsyncIterable<string> {
  const provider = resolveConfiguredChatProvider(options);
  if (provider.name !== 'elevate') requirePaidInferenceContext('ai-chat-stream');
  const holder = options.streamReceiptHolder;
  if (
    'chatStream' in provider &&
    typeof (provider as { chatStream?: unknown }).chatStream === 'function'
  ) {
    const streamProvider = provider as {
      chatStream: (opts: ChatCompletionOptions) => AsyncGenerator<string, ChatCompletionResult | undefined>;
    };
    yield* withLaminarStream('ai.provider.stream', { provider: provider.name }, async function* () {
      // Manual iteration captures the provider generator's return
      // value — the call's usage receipt — which the observability
      // wrapper (and for-await / yield*) would otherwise discard, and
      // lands it in the caller's receipt holder for metering.
      const gen = streamProvider.chatStream(options);
      let exhausted = false;
      try {
        let step = await gen.next();
        while (step.done !== true) {
          yield step.value;
          step = await gen.next();
        }
        exhausted = true;
        if (holder && step.value) holder.result = step.value;
      } finally {
        if (!exhausted) await gen.return(undefined).catch(() => undefined);
      }
    });
  } else {
    yield* withLaminarStream('ai.provider.stream', { provider: provider.name }, async function* () {
      const result = await provider.chat(options);
      if (holder) holder.result = result;
      if (result.content) yield result.content;
    });
  }
}

export async function aiGenerateImage(options: ImageGenerationOptions): Promise<GeneratedImage[]> {
  // The image providers read their keys from process.env, and the
  // canonical store (platform_secrets) reaches process.env only
  // through hydration — which nothing in the image call chain
  // ever triggered. Provider availability therefore depended on
  // whether some unrelated request had hydrated the instance:
  // on a fresh instance every image call threw "No AI image
  // provider available" and the Studio provisioning seam above
  // swallowed it, so picture creation inside jobs failed
  // silently on every turn (proven in production, Dec 30, 2026:
  // proof job f5437b0a — zero images had ever been created
  // through the job seams). Hydrate first, the way the chat
  // path's credential self-heal already re-reads the store, so
  // availability is a fact about the store, not about the
  // instance's history. Hydration is cached and never rejects.
  const { hydrateProcessEnv } = await import('@/lib/secrets');
  await hydrateProcessEnv();
  const provider = resolveImageProvider();
  // The image providers enforce the paid-inference credential gate
  // (OpenAIProvider.getClient). Callers that already run inside a
  // paid dispatch keep their context; platform capabilities that
  // meter themselves elsewhere (Invicta media, Studio jobs, course
  // design helpers) enter with the image service's own context —
  // without this, every such call failed with
  // PAID_INFERENCE_AUTHORIZATION_REQUIRED (proven in production,
  // Dec 28, 2026: zero images had ever been created).
  const started = Date.now();
  const images = await ensurePaidInferenceContext('ai-image-generation', () =>
    withResilience(() => provider.generateImage(options), {
      circuitBreaker: breakers.openai,
      attempts: 2,
      baseDelayMs: 2000,
      label: 'aiGenerateImage',
    }));
  // Owner-side provider-cost row (Dec 29, 2026 — quota blindspot
  // build): customer credit-ledger attribution already exists at the
  // call sites, but no media call wrote a provider_usage_ledger row,
  // so the platform's real image spend was invisible. One wire here
  // covers every aiGenerateImage caller. Best-effort, after the
  // images exist; a provider/model with no published media rate
  // (Stability SDXL) stays unmetered rather than inventing a cost.
  if (images.length) {
    try {
      const [{ recordMediaUsage, paidArtifactFingerprint }, { requireAdminClient }] =
        await Promise.all([
          import('./paid-inference-gateway'),
          import('@/lib/supabase/admin'),
        ]);
      const providerName =
        (provider as { name?: string }).name ?? 'unknown';
      const model =
        providerName === 'openai'
          ? process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1.5'
          : providerName === 'azure'
            ? process.env.AZURE_DALLE_DEPLOYMENT || 'dall-e-3'
            : 'stable-diffusion-xl-1024-v1-0';
      const db = await requireAdminClient();
      await recordMediaUsage(db, {
        scopeKey: 'ai-image',
        artifactFingerprint: paidArtifactFingerprint({
          operation: 'ai.image',
          provider: providerName,
          model,
          completedAt: new Date().toISOString(),
        }),
        provider: providerName,
        model,
        operation: 'ai.image',
        units: images.length,
        variant: options.size ?? '1024x1024',
        latencyMs: Date.now() - started,
      });
    } catch {
      // Metering is bookkeeping only; a ledger failure is never an image failure.
    }
  }
  return images;
}

/** Image edits use the configured image provider and its paid-dispatch gate. */
export async function aiEditImage(input: {bytes: Buffer; mime: string; prompt: string; transparent?: boolean}): Promise<GeneratedImage[]> {
  const selected = process.env.AI_IMAGE_EDIT_PROVIDER || 'openai';
  if (selected !== 'openai') throw new Error('Selected image-edit provider is not supported.');
  return ensurePaidInferenceContext('ai-image-edit', () => new OpenAIProvider().editImage(input));
}

export async function aiDescribeImage(imageDataUrl: string): Promise<string> {
  const selected = process.env.AI_VISION_PROVIDER || 'openai';
  if (selected !== 'openai') throw new Error('Selected vision provider is not supported.');
  // getClient() enforces the same paid-inference authorization as chat/images.
  return ensurePaidInferenceContext('ai-image-describe', () => new OpenAIProvider().describeImage(imageDataUrl));
}

export async function aiGenerateQuiz(options: QuizGenerationOptions): Promise<QuizQuestion[]> {
  const count = options.count || 5;
  const difficulty = options.difficulty || 'medium';
  const prompt = options.content
    ? `Based on the following content, generate ${count} ${difficulty}-difficulty quiz questions.\n\nContent:\n${options.content}`
    : `Generate ${count} ${difficulty}-difficulty quiz questions about: ${options.topic}`;

  const result = await aiChat({
    messages: [
      {
        role: 'system',
        content: `You are a quiz generator for workforce training courses. Generate quiz questions in JSON format.
Each question must have: question, type (multiple_choice|true_false|open_ended), options (array for multiple_choice), correctAnswer, explanation.
Return ONLY a JSON array, no markdown fences.`,
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.5,
    maxTokens: 4096,
  });

  try {
    const cleaned = result.content
      .replace(/```json?\n?/g, '')
      .replace(/```/g, '')
      .trim();
    return JSON.parse(cleaned);
  } catch {
    logger.error('Failed to parse quiz generation response');
    return [];
  }
}

export async function aiGradeAnswer(options: GradingOptions): Promise<GradingResult> {
  const maxScore = options.maxScore || 100;
  const result = await aiChat({
    messages: [
      {
        role: 'system',
        content: `You are a fair, encouraging grading assistant for workforce training courses.
Grade the student's answer and return JSON: { "score": number, "maxScore": ${maxScore}, "feedback": "string", "passed": boolean }
Passing threshold is 80%. Be specific in feedback. Return ONLY JSON.`,
      },
      {
        role: 'user',
        content: `Question: ${options.question}\n\nStudent Answer: ${options.studentAnswer}${
          options.correctAnswer ? `\n\nCorrect Answer: ${options.correctAnswer}` : ''
        }${options.rubric ? `\n\nRubric: ${options.rubric}` : ''}`,
      },
    ],
    temperature: 0.3,
    maxTokens: 1024,
  });

  try {
    const cleaned = result.content
      .replace(/```json?\n?/g, '')
      .replace(/```/g, '')
      .trim();
    return JSON.parse(cleaned);
  } catch {
    return {
      score: 0,
      maxScore,
      feedback: 'Unable to grade automatically. Please contact your instructor.',
      passed: false,
    };
  }
}

/**
 * Repair-path fallback availability (Item 7, Dec 28, 2026): the
 * configured fallback chain (AI_PROVIDER_ORDER minus the owned
 * primary) with each provider's configuration check, so the repair
 * machinery can name the first fallback that can actually serve
 * before engaging it. Read-only; engages nothing by itself.
 */
export function repairFallbackAvailability(): Array<{ provider: string; available: boolean }> {
  return repairFallbackProviders(process.env).map((name) => {
    const createProvider = chatProviders[name];
    let available = false;
    try { available = Boolean(createProvider && !disabledChatProviders.has(name) && createProvider().isAvailable()); } catch { available = false; }
    return { provider: name, available };
  });
}

export function firstAvailableRepairFallbackProvider(): string | null {
  return repairFallbackAvailability().find((entry) => entry.available)?.provider ?? null;
}

export function getActiveProviderName(): string {
  try {
    return resolveChatProvider().name;
  } catch {
    return 'none';
  }
}

export function isAIAvailable(): boolean {
  try {
    resolveChatProvider();
    return true;
  } catch {
    return false;
  }
}

export function resetProviders(): void {
  disabledChatProviders.clear();
}

/**
 * Reasoning uses the same configured provider authority as every other chat
 * request. Callers may request a reasoning-oriented model through options, but
 * they may not open a second provider route or fallback chain.
 */
export async function aiReason(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
  return aiChat(options);
}

export function isReasoningAvailable(): boolean {
  return isAIAvailable();
}

export type ToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ToolStreamEvent =
  | { type: 'delta'; content: string }
  | { type: 'tool_call'; name: string; args: Record<string, unknown>; callId?: string };

export async function* aiChatWithTools(options: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  tools: ToolDefinition[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
}): AsyncIterable<ToolStreamEvent> {
  const provider = resolveChatProvider();
  if (provider.name === 'openai' && provider.isAvailable()) {
    yield* (provider as OpenAIProvider).chatStreamWithTools(options);
    return;
  }
  if (provider.name === 'anthropic' && provider.isAvailable()) {
    yield* (provider as AnthropicProvider).chatWithTools(options);
    return;
  }
  for await (const delta of aiChatStream({
    ...(options.model ? { model: options.model } : {}),
    messages: options.messages,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
  })) {
    yield { type: 'delta', content: delta };
  }
}

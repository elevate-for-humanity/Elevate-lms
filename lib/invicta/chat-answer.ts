import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { aiChat } from '@/lib/ai/ai-service';
import type { ChatCompletionOptions, ChatCompletionResult } from '@/lib/ai/types';
import { GeminiProvider } from '@/lib/ai/providers/gemini';
import { OpenAIProvider } from '@/lib/ai/providers/openai';
import { CloudflareProvider, cloudflareCredentialsConfigured } from '@/lib/ai/providers/cloudflare';
import { ElevateProvider } from '@/lib/ai/providers/elevate';
import { resolveOwnedModelConnection } from '@/lib/ai/providers/owned-model-config.mjs';
import {
  executePaidInference,
  paidArtifactFingerprint,
  reservePaidInference,
  usageFromChatResult,
} from '@/lib/ai/paid-inference-gateway';
import { computeActualCostMicros } from '@/lib/ai/model-rate-card';
import {
  formatWebResults,
  searchWebForParis,
  selectWebSearchProvider,
  shouldWebSearch,
} from '@/lib/ai/paris-web-search';
import { exactInvictaModelRoute, type InvictaModelId } from './model-catalog';
import { getInvictaComputeGate } from './compute-tier';

/**
 * Chat answers for Invicta (owner rulings, Dec 26–27, 2026).
 *
 * Two modes, because Invicta is UNIVERSAL (Dec 27, 06:22 ET): it was
 * built and trained on the Elevate platform, but the standalone app is
 * not tied to Elevate, not subtitled to Elevate, and not fenced to
 * Elevate facts — anybody can use it for anything they want to call on
 * AI for.
 *
 * - GENERAL mode is what a universal user meets in chat: a general
 *   assistant with no Elevate grounding. Elizabeth's logic and
 *   orchestration are the product's brain; models are muscle under it
 *   (Dec 27, 06:24 ET). Frontier-tier models are the default serving
 *   tier for general turns — the platform's existing external catalog
 *   options, dispatched through the paid-inference budget governor
 *   under the customer's own Invicta scope policy — because a chat
 *   turn (~2,000 in / ~500 out) costs ~$0.001–0.002 against a $20
 *   subscription, while JOBS stay on the owned engine, where 40k-token
 *   contexts are what owning the engine protects. The owned engine is
 *   a full fallback: if externals are unconfigured, denied by the
 *   governor, or down, general chat answers on the owned engine and
 *   the turn's record says so. The app works end to end with externals
 *   absent — independence is enhancement, never dependency.
 * - DOMAIN mode is the original grounded assistant: Elevate/Invicta
 *   facts only, owned engine only. It stays the mode of the work
 *   surfaces (studio/jobs), where the platform's own facts and logic
 *   are the job.
 *
 * Honesty rules are identical in both modes: never invent prices,
 * dates, or capabilities; say plainly when something is not known.
 * Universal scope is not a license to fabricate.
 *
 * Every turn returns a serving receipt — mode, provider, model, owned
 * tier, search use, fallback marker — which the route records on the
 * reply (invicta_chat_messages.meta). No silent substitution: the
 * record is the transparency.
 *
 * Plain chat is never charged credits (Dec 26 ruling) — only job
 * directives are metered. External chat turns are metered in dollars
 * by the governor's usage ledger, never in customer credits, and a
 * plain message is never answered with a demand to connect accounts.
 *
 * Gap build-out (Dec 27, 2026): both modes now receive the
 * conversation's memory window (buildChatHistoryMessages — the thread
 * was always stored; now the model actually sees it) and any
 * attachment context the route prepared (an image's governed vision
 * description, a document's extracted text — both moderated at
 * upload). streamInvictaChatMessage serves the identical turns as
 * deltas; see the streaming section for its two transport rules.
 */

export type InvictaChatMode = 'general' | 'domain';

export interface InvictaChatServingReceipt {
  mode: InvictaChatMode;
  provider: string;
  model: string;
  /** Owned tier that served, when the owned engine answered. */
  tier?: 'gpu' | 'cpu';
  /** True when the caller asked for one tier/model and another served. */
  tierFallback?: boolean;
  /** True when the owned engine answered after the frontier tier could not. */
  ownedFallback?: boolean;
  searchUsed: boolean;
  searchProvider?: string;
  /** True when no model answered and the deterministic fallback replied. */
  deterministicFallback?: boolean;
  /** Prior thread messages carried into this turn's context (memory). */
  memoryTurns?: number;
  /** True when the reply was delivered to the customer as a stream. */
  streamed?: boolean;
  /** True when a committed stream ended early; the recorded body is
   * exactly what the customer saw, never spliced with another model. */
  streamInterrupted?: boolean;
}

export interface InvictaChatAnswer {
  body: string;
  receipt: InvictaChatServingReceipt;
}

/** One prior thread message, as the route reads it from storage. */
export interface InvictaChatHistoryEntry {
  role: 'customer' | 'studio';
  body: string;
}

/** One attachment's pre-built context (an image's vision description,
 * or a document's extracted text), prepared by the upload route. */
export interface InvictaChatAttachmentContext {
  kind: 'image' | 'file';
  name: string;
  contextText: string;
}

export interface InvictaChatContext {
  db?: SupabaseClient<any> | null;
  userId?: string | null;
  mode?: InvictaChatMode;
  /** Customer-selected catalog model for this turn, when they picked one. */
  modelId?: InvictaModelId | null;
  /** Prior thread messages (oldest first), for conversation memory. */
  history?: InvictaChatHistoryEntry[];
  /** Attachments the customer sent with this message. */
  attachments?: InvictaChatAttachmentContext[];
}

type ChatTurnMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/**
 * Conversation memory (gap build-out, Dec 27, 2026): the thread has
 * always been stored (lib/invicta/hub.ts); this window is what the
 * model actually receives. Bounded on purpose — the last 12 thread
 * messages, each capped, under a total character budget, oldest
 * dropped first — so memory can never push a turn past the serving
 * tier's context budget or the governor's projection. Pure and
 * exported for tests.
 */
export const CHAT_HISTORY_MAX_TURNS = 12;
export const CHAT_HISTORY_MESSAGE_CHARS = 2000;
export const CHAT_HISTORY_TOTAL_CHARS = 12000;

export function buildChatHistoryMessages(
  history: InvictaChatHistoryEntry[] | undefined,
): ChatTurnMessage[] {
  const entries = (history ?? []).filter(
    (entry) => entry && typeof entry.body === 'string' && entry.body.trim().length > 0,
  );
  const mapped: ChatTurnMessage[] = entries.slice(-CHAT_HISTORY_MAX_TURNS).map((entry) => ({
    role: entry.role === 'customer' ? ('user' as const) : ('assistant' as const),
    content: entry.body.trim().slice(0, CHAT_HISTORY_MESSAGE_CHARS),
  }));
  while (
    mapped.length > 0 &&
    mapped.reduce((total, message) => total + message.content.length, 0) > CHAT_HISTORY_TOTAL_CHARS
  ) {
    mapped.shift();
  }
  return mapped;
}

/** The attachment context appended to the customer's message: an
 * image rides as its vision description (the chat models are served
 * text), a document as its extracted text. The route has already run
 * both through the moderation filter at upload time. */
export function buildAttachmentContextBlock(
  attachments: InvictaChatAttachmentContext[] | undefined,
): string {
  if (!attachments?.length) return '';
  return attachments
    .map((attachment) =>
      attachment.kind === 'image'
        ? `\n\n[Attached image "${attachment.name}" — described by the vision model: ${attachment.contextText}]`
        : `\n\n[Attached file "${attachment.name}" — its contents follow]\n${attachment.contextText}`,
    )
    .join('');
}

const STUDIO_FACTS = [
  'Elevate for Humanity is a workforce training and apprenticeship platform based in Indianapolis, Indiana (elevateforhumanity.org), founded and directed by Elizabeth Greene. It runs registered apprenticeship and career-training programs — including barbering, cosmetology, esthetics, manicuring, HVAC, CDL, CNA, bookkeeping, culinary arts and more — with program holders, host shops, and workforce partners such as WorkOne.',
  'Invicta is Elevate for Humanity\u2019s autonomous coding studio: a crew of AI specialists — PARIS (engineering and repair), ELLIE (curriculum), LIZZY (logistics) and ZORA (compliance) — that takes jobs and works on them with a full step-and-event ledger the customer can inspect.',
  'Inside Invicta, customers chat with the crew, ask questions, browse plug-ins, and direct jobs. Connecting their own GitHub and Supabase accounts is an OPTIONAL plug-in: it provisions a workspace in the customer\u2019s own accounts so code jobs can run against their own repository and project. Nothing about chatting, asking questions, or browsing plug-ins requires a connection.',
  'A job that genuinely needs the workspace asks for the connection at the point of need, waits without charge, and picks up where it left off once the accounts are connected.',
].join('\n');

const DOMAIN_SYSTEM_PROMPT = [
  'You are the Invicta Studio assistant, speaking for the Invicta crew inside the customer\u2019s Studio chat.',
  'Answer the customer\u2019s message directly, helpfully and briefly, in plain language.',
  'Ground every factual claim about Elevate for Humanity or Invicta in these facts:',
  STUDIO_FACTS,
  'Never tell the customer they must connect GitHub or Supabase before you can talk with them or answer questions — connections are optional plug-ins that only unlock jobs running in their own repository and project.',
  'If the customer describes work they want done, explain what the crew could do with it and that they can direct it as a job from this chat; if that job needs their workspace, say it will ask for the connection when it reaches that point and wait free of charge until then.',
  'Do not invent prices, dates, program details or capabilities beyond the facts above. If you do not know something, say so plainly and offer what you can do instead.',
].join('\n\n');

const GENERAL_SYSTEM_PROMPT = [
  'You are the Invicta assistant — a general-purpose AI assistant. Invicta is a universal app: people use it for anything they want to call on AI for, and you answer as a general AI, not as a representative of any one company or program.',
  'Answer the user\u2019s message directly and helpfully, in plain language, on whatever topic they raise — knowledge, writing, planning, math, code, advice, brainstorming, or anything else.',
  'Honesty rules: never invent prices, dates, statistics, quotations, or capabilities. If you do not know something, or it may have changed since your training, say so plainly and offer what you can do instead. Never present a guess as a fact.',
  'If web results are included below the user\u2019s message, use them for current or external facts and cite the sources you actually use inline, with their URLs. Never invent a URL or a citation.',
  'If the user describes work they want done — a website, a course, a document, research — help them shape it here in chat, and let them know they can also direct it as a job from this chat when they want the crew to carry it out. Connecting accounts is an optional plug-in for jobs that run in the user\u2019s own repository or project; it is never required to chat or ask questions.',
].join('\n\n');

function domainFallbackAnswer(message: string): string {
  const text = message.toLowerCase();
  if (/elevate for humanity|elevateforhumanity/.test(text)) {
    return 'Elevate for Humanity is a workforce training and apprenticeship platform based in Indianapolis, Indiana, founded and directed by Elizabeth Greene. It runs registered apprenticeship and career-training programs — barbering, cosmetology, esthetics, manicuring, HVAC, CDL, CNA, bookkeeping, culinary arts and more — with program holders, host shops, and workforce partners such as WorkOne. Invicta, the studio you are chatting in, is Elevate\u2019s own autonomous coding studio.';
  }
  if (/invicta/.test(text)) {
    return 'Invicta is Elevate for Humanity\u2019s autonomous coding studio: a crew of AI specialists — PARIS (engineering and repair), ELLIE (curriculum), LIZZY (logistics) and ZORA (compliance) — that takes jobs and works on them with a full step-and-event ledger you can inspect. You can chat, ask questions and browse plug-ins right away; connecting your own GitHub and Supabase accounts is an optional plug-in that unlocks jobs running in your own repository and project.';
  }
  if (/connect|github|supabase|repository|repo\b/.test(text)) {
    return 'Connecting your GitHub and Supabase accounts is an optional plug-in — it is never required to chat, ask questions, or browse plug-ins. It unlocks jobs that run inside your own repository and project: when a job reaches the point where it needs your workspace, it will ask for the connection right here, wait without charging you, and pick up where it left off once you connect.';
  }
  if (/price|pricing|cost|plan|credit/.test(text)) {
    return 'Invicta runs on plans and credits: chatting and asking questions are free, and only job directives are metered in credits. You can see the current plans and credit packs on the Invicta plan page in the store — and a job that is waiting for a workspace connection is never charged while it waits.';
  }
  if (/^(hi|hello|hey)\b/.test(text)) {
    return 'Hello — you are talking with the Invicta studio crew. Ask me anything about Elevate for Humanity or Invicta, browse the plug-ins, or describe a job and tick \u201cDirect a job from this message\u201d and the crew will take it from there.';
  }
  return 'I can answer questions about Elevate for Humanity and Invicta, explain the plug-ins and connectors, and help you shape a job for the crew. Ask me anything — no account connection is needed to talk here. If you describe the work you want done, I will tell you exactly what the crew can do with it and what it would need from you, and only at the point a job truly needs your own repository or project will it ask you to connect them.';
}

function generalFallbackAnswer(): string {
  return 'I couldn\u2019t reach a model just now, so I can\u2019t give you a real answer to that yet — please send it again in a moment. Chatting here is free, and no account connection is ever required to talk.';
}

const CHAT_MAX_TOKENS = 700;
const CHAT_TIMEOUT_MS = 45000;

/** Frontier default order for general turns, from the existing catalog. */
const GENERAL_FRONTIER_ORDER: InvictaModelId[] = [
  'gemini-flash',
  'openai-gpt-4-1-mini',
  'cloudflare-llama-3-3-70b',
];

function estimatePromptTokens(messages: Array<{ content: string }>): number {
  const chars = messages.reduce((total, message) => total + message.content.length, 0);
  return Math.ceil(chars / 3) + messages.length * 12;
}

function externalClient(provider: string) {
  if (provider === 'gemini') return new GeminiProvider();
  if (provider === 'openai') return new OpenAIProvider({ maxRetries: 0 });
  if (provider === 'cloudflare') return new CloudflareProvider();
  return null;
}

function externalAvailable(provider: string, client: { isAvailable(): boolean }): boolean {
  // Cloudflare's own isAvailable also requires the platform's configured
  // default model; a customer-catalog model is available on the
  // credential pair alone (the customer-model-adapter precedent).
  if (provider === 'cloudflare') return cloudflareCredentialsConfigured();
  return client.isAvailable();
}

/**
 * Seed the customer's own Invicta governor policy if none exists —
 * the exact bounded limits the general-job admission RPC seeds
 * (daily $2 / monthly $20 / per-request $0.25, approval threshold at
 * the per-request cap, so an in-budget turn is approved without a
 * human in the loop and anything larger is refused by the governor,
 * never silently run). An existing policy is never overwritten.
 */
export async function ensureChatGovernorPolicy(db: SupabaseClient<any>, userId: string): Promise<void> {
  await db
    .from('paid_inference_policies')
    .upsert(
      {
        tenant_id: null,
        enabled: true,
        paused: false,
        daily_limit_micros: 2_000_000,
        monthly_limit_micros: 20_000_000,
        per_request_limit_micros: 250_000,
        max_active_requests: 3,
        approval_threshold_micros: 250_000,
        currency: 'USD',
        scope_key: `invicta:${userId}`,
      },
      { onConflict: 'scope_key', ignoreDuplicates: true },
    );
}

/**
 * One frontier-tier chat dispatch under the budget governor. Returns
 * null on ANY failure — unconfigured provider, no rate on the card,
 * governor denial, provider error, missing usage receipt — so the
 * caller falls back to the owned engine and the record says so.
 */
async function tryFrontierChat(
  db: SupabaseClient<any>,
  userId: string,
  modelId: InvictaModelId,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
): Promise<ChatCompletionResult | null> {
  const route = exactInvictaModelRoute(modelId);
  if (!route || route.provider === 'elevate') return null;
  const client = externalClient(route.provider);
  if (!client || !externalAvailable(route.provider, client)) return null;

  const projected = computeActualCostMicros({
    provider: route.provider,
    model: route.model,
    inputTokens: estimatePromptTokens(messages),
    outputTokens: CHAT_MAX_TOKENS,
    latencyMs: 0,
  });
  if (projected === null || projected <= 0) return null;

  const turnId = randomUUID();
  try {
    await ensureChatGovernorPolicy(db, userId).catch(() => undefined);
    const execution = await executePaidInference<ChatCompletionResult>({
      db,
      authorize: () =>
        reservePaidInference(db, {
          scopeKey: `invicta:${userId}`,
          actorId: userId,
          artifactFingerprint: paidArtifactFingerprint({
            turnId,
            provider: route.provider,
            model: route.model,
            operation: 'invicta-general-chat',
          }),
          idempotencyKey: `invicta-general-chat:${turnId}`,
          provider: route.provider,
          model: route.model,
          operation: 'invicta-general-chat',
          projectedCostMicros: projected,
        }),
      dispatch: async () => {
        const served = await client.chat({
          model: route.model,
          strictModelReceipt: true,
          jsonMode: false,
          messages,
          temperature: 0.4,
          maxTokens: CHAT_MAX_TOKENS,
          signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
          inferencePool: 'customer',
        });
        if (!served.content?.trim() || !served.usage) {
          throw new Error('INVICTA_CHAT_RECEIPT_UNVERIFIED');
        }
        return served;
      },
      usageOf: usageFromChatResult,
      meterAs: { provider: route.provider, model: route.model },
    });
    if (execution.decision !== 'approved' || !execution.value) return null;
    return execution.value;
  } catch {
    return null;
  }
}

/**
 * The tier a customer's chat may request from the owned engine
 * (owner rule, Dec 28, 2026 — lib/invicta/compute-tier.ts): an
 * active paid plan routes to the GPU tier; trial, standard, and
 * unidentified standing route to the CPU tier only, and the GPU
 * never starts for them. Resolution failure resolves to the CPU
 * tier — the gate fails closed, never open.
 */
async function ownedChatTier(context: InvictaChatContext): Promise<'gpu' | 'cpu'> {
  const { db, userId } = context;
  if (!db || !userId) return 'cpu';
  try {
    return (await getInvictaComputeGate(db, userId)).tier;
  } catch {
    return 'cpu';
  }
}

/** The owned engine's answer, with its honest tier receipt. */
async function tryOwnedChat(
  messages: ChatTurnMessage[],
  tier: 'gpu' | 'cpu',
): Promise<{ result: ChatCompletionResult } | null> {
  try {
    const result = await aiChat({
      providerPolicy: 'owned-only',
      // The subscription gate (ownedChatTier) chose this tier: paid
      // standing waits on the GPU tier; every other standing is
      // served by the CPU tier. The owned provider falls back to
      // CPU (and marks the result) when the GPU endpoint is
      // unavailable, so this can only get faster, never fail toward
      // outage. The provider budgets the prompt against the serving
      // tier's own context capacity stamp.
      inferenceTier: tier,
      inferencePool: 'customer',
      messages,
      temperature: 0.4,
      maxTokens: CHAT_MAX_TOKENS,
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });
    if (!result.content?.trim()) return null;
    return { result };
  } catch {
    return null;
  }
}

async function answerDomain(
  message: string,
  context: InvictaChatContext,
): Promise<InvictaChatAnswer> {
  const historyTurns = buildChatHistoryMessages(context.history);
  const messages: ChatTurnMessage[] = [
    { role: 'system', content: DOMAIN_SYSTEM_PROMPT },
    ...historyTurns,
    { role: 'user', content: message + buildAttachmentContextBlock(context.attachments) },
  ];
  const owned = await tryOwnedChat(messages, await ownedChatTier(context));
  if (owned) {
    return {
      body: owned.result.content.trim(),
      receipt: {
        mode: 'domain',
        provider: 'elevate',
        model: owned.result.model,
        tier: owned.result.inferenceTier,
        tierFallback: owned.result.tierFallback,
        searchUsed: false,
        memoryTurns: historyTurns.length,
      },
    };
  }
  return {
    body: domainFallbackAnswer(message),
    receipt: {
      mode: 'domain',
      provider: 'elevate',
      model: 'deterministic-fallback',
      searchUsed: false,
      deterministicFallback: true,
      memoryTurns: historyTurns.length,
    },
  };
}

interface GeneralTurn {
  messages: ChatTurnMessage[];
  searchUsed: boolean;
  searchProvider?: string;
  memoryTurns: number;
}

/**
 * The general turn's message list, shared by the whole-reply path and
 * the streaming path so both serve the identical turn: system prompt,
 * the conversation-memory window, then the customer's message with
 * its web-search block and attachment context appended.
 */
async function buildGeneralTurn(
  message: string,
  context: InvictaChatContext,
): Promise<GeneralTurn> {
  // Web search, wired into the general path through the existing
  // PARIS web-search module. Its trigger was written for the
  // site-facts flow ("search when the catalog cannot answer"); a
  // general chat has no catalog match by definition, so the trigger
  // is evaluated with matchedProgramCount 0. The module fails open
  // (keyless DuckDuckGo/Wikipedia fallback when no paid key is held)
  // and its results carry source URLs for citation.
  let searchBlock = '';
  let searchUsed = false;
  let searchProvider: string | undefined;
  if (shouldWebSearch(message, 0)) {
    const results = await searchWebForParis(message).catch(() => []);
    if (results.length) {
      searchUsed = true;
      searchProvider = selectWebSearchProvider();
      searchBlock =
        '\n\nWeb results retrieved just now — use them for current or external facts and cite the sources you use inline, with their URLs:\n' +
        formatWebResults(results);
    }
  }
  const historyTurns = buildChatHistoryMessages(context.history);
  const userContent = message + searchBlock + buildAttachmentContextBlock(context.attachments);
  return {
    messages: [
      { role: 'system', content: GENERAL_SYSTEM_PROMPT },
      ...historyTurns,
      { role: 'user', content: userContent },
    ],
    searchUsed,
    searchProvider,
    memoryTurns: historyTurns.length,
  };
}

async function answerGeneral(
  message: string,
  context: InvictaChatContext,
): Promise<InvictaChatAnswer> {
  const turn = await buildGeneralTurn(message, context);
  const { messages, searchUsed, searchProvider, memoryTurns } = turn;

  const { db, userId } = context;
  if (db && userId) {
    const selected = context.modelId && context.modelId !== 'elevate' ? context.modelId : null;
    const candidates = selected ? [selected] : GENERAL_FRONTIER_ORDER;
    for (const candidate of candidates) {
      const served = await tryFrontierChat(db, userId, candidate, messages);
      if (served) {
        return {
          body: served.content.trim(),
          receipt: {
            mode: 'general',
            provider: routeProviderOf(candidate),
            model: served.model,
            searchUsed,
            searchProvider,
            memoryTurns,
          },
        };
      }
    }
  }

  // Owned-engine fallback: externals unconfigured, governor-denied, or
  // down. The receipt names it — the app works with externals absent.
  const owned = await tryOwnedChat(messages, await ownedChatTier(context));
  if (owned) {
    return {
      body: owned.result.content.trim(),
      receipt: {
        mode: 'general',
        provider: 'elevate',
        model: owned.result.model,
        tier: owned.result.inferenceTier,
        tierFallback: owned.result.tierFallback,
        ownedFallback: true,
        searchUsed,
        searchProvider,
        memoryTurns,
      },
    };
  }
  return {
    body: generalFallbackAnswer(),
    receipt: {
      mode: 'general',
      provider: 'elevate',
      model: 'deterministic-fallback',
      ownedFallback: true,
      searchUsed,
      searchProvider,
      deterministicFallback: true,
      memoryTurns,
    },
  };
}

function routeProviderOf(modelId: InvictaModelId): string {
  return exactInvictaModelRoute(modelId)?.provider ?? 'external';
}

export async function answerInvictaChatMessage(
  message: string,
  context: InvictaChatContext = {},
): Promise<InvictaChatAnswer> {
  if (context.mode === 'domain') return answerDomain(message, context);
  return answerGeneral(message, context);
}

// ─── Streaming (gap build-out, Dec 27, 2026) ─────────────────────────
//
// The same turns, delivered as deltas. Serving order, governor
// metering, receipts and fallback honesty are identical to the
// whole-reply path above; the differences are transport only, plus
// two rules the stream forces:
//   - Fallback is honest only before the first delta (the owned
//     provider's own streaming rule, elevate.ts): once content has
//     flowed to the customer, a failure ends the turn with exactly
//     what was shown — streamInterrupted on the receipt — and never
//     splices a second model's text onto the first.
//   - Cloudflare's stream carries no usage, and its strict receipt
//     forbids guessing one, so a Cloudflare turn is served by the
//     whole-reply path and emitted as a single delta with
//     streamed: false on the receipt. It is never dressed up as a
//     streamed turn.
// Gemini and OpenAI streams return their accumulated completion
// (provider layer), so a streamed frontier turn settles the governor
// from the provider's own usage receipt, exactly like a whole reply.

export interface InvictaChatStreamDelta {
  type: 'delta';
  text: string;
}

type StreamableClient = {
  chatStream?: (
    options: ChatCompletionOptions,
  ) => AsyncGenerator<string, ChatCompletionResult | undefined>;
};

/**
 * One frontier candidate, streamed under the governor. Deltas are
 * yielded live as the provider produces them; the generator returns
 * the settled result, or null when the candidate could not serve —
 * with `emitted` counting the deltas already shown, which is what
 * decides whether the caller may fall through to the next candidate.
 */
async function* streamFrontierAttempt(
  db: SupabaseClient<any>,
  userId: string,
  modelId: InvictaModelId,
  messages: ChatTurnMessage[],
): AsyncGenerator<string, { served: ChatCompletionResult | null; emitted: number }> {
  const route = exactInvictaModelRoute(modelId);
  if (!route || route.provider === 'elevate') return { served: null, emitted: 0 };
  const client = externalClient(route.provider) as StreamableClient | null;
  if (!client || typeof client.chatStream !== 'function') return { served: null, emitted: 0 };
  if (!externalAvailable(route.provider, client as { isAvailable(): boolean })) {
    return { served: null, emitted: 0 };
  }

  const projected = computeActualCostMicros({
    provider: route.provider,
    model: route.model,
    inputTokens: estimatePromptTokens(messages),
    outputTokens: CHAT_MAX_TOKENS,
    latencyMs: 0,
  });
  if (projected === null || projected <= 0) return { served: null, emitted: 0 };

  const queue: string[] = [];
  let emitted = 0;
  let wake: (() => void) | null = null;
  const push = (delta: string) => {
    queue.push(delta);
    emitted += 1;
    wake?.();
  };
  let settled = false;
  let served: ChatCompletionResult | null = null;
  const turnId = randomUUID();
  const dispatch = (async () => {
    try {
      await ensureChatGovernorPolicy(db, userId).catch(() => undefined);
      const execution = await executePaidInference<ChatCompletionResult>({
        db,
        authorize: () =>
          reservePaidInference(db, {
            scopeKey: `invicta:${userId}`,
            actorId: userId,
            artifactFingerprint: paidArtifactFingerprint({
              turnId,
              provider: route.provider,
              model: route.model,
              operation: 'invicta-general-chat',
            }),
            idempotencyKey: `invicta-general-chat:${turnId}`,
            provider: route.provider,
            model: route.model,
            operation: 'invicta-general-chat',
            projectedCostMicros: projected,
          }),
        dispatch: async () => {
          const gen = client.chatStream!({
            model: route.model,
            strictModelReceipt: true,
            jsonMode: false,
            messages,
            temperature: 0.4,
            maxTokens: CHAT_MAX_TOKENS,
            signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
          });
          let step = await gen.next();
          while (step.done === false) {
            if (step.value) push(step.value);
            step = await gen.next();
          }
          const result = step.value;
          if (!result?.content?.trim() || !result.usage) {
            throw new Error('INVICTA_CHAT_RECEIPT_UNVERIFIED');
          }
          return result;
        },
        usageOf: usageFromChatResult,
        meterAs: { provider: route.provider, model: route.model },
      });
      if (execution.decision === 'approved' && execution.value) served = execution.value;
    } catch {
      served = null;
    } finally {
      settled = true;
      wake?.();
    }
  })();

  for (;;) {
    while (queue.length > 0) {
      yield queue.shift() as string;
    }
    if (settled) break;
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
    wake = null;
  }
  await dispatch;
  return { served, emitted };
}

/**
 * The owned engine, streamed. ElevateProvider.chatStream already
 * enforces the fallback-before-first-token rule between its own
 * tiers; the receipt names the tier the connection resolved to at
 * dispatch (the same resolution the non-stream path budgets from)
 * and the served model name the worker reports for itself
 * (SERVED_MODEL in elevate.ts).
 */
async function* streamOwnedAttempt(
  messages: ChatTurnMessage[],
  tier: 'gpu' | 'cpu',
): AsyncGenerator<
  string,
  { served: { model: string; tier: 'gpu' | 'cpu'; tierFallback?: boolean } | null; emitted: number }
> {
  const provider = new ElevateProvider();
  if (!provider.isAvailable()) return { served: null, emitted: 0 };
  const connection = resolveOwnedModelConnection(process.env, { tier }) as {
    tier: 'gpu' | 'cpu';
    fellBack?: boolean;
  };
  let emitted = 0;
  try {
    const gen = provider.chatStream({
      inferenceTier: tier,
      inferencePool: 'customer',
      messages,
      temperature: 0.4,
      maxTokens: CHAT_MAX_TOKENS,
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });
    for await (const delta of gen) {
      if (delta) {
        emitted += 1;
        yield delta;
      }
    }
  } catch {
    return { served: null, emitted };
  }
  if (emitted === 0) return { served: null, emitted };
  return {
    served: {
      model: 'elevate-admin-runtime',
      tier: connection.tier,
      tierFallback: connection.fellBack === true,
    },
    emitted,
  };
}

/**
 * Stream a chat turn: yields {type:'delta'} events and RETURNS the
 * final InvictaChatAnswer (body + receipt), which the route records
 * and hands to the client as the closing event. Never throws — every
 * failure path ends in an answer, exactly like the whole-reply path.
 */
export async function* streamInvictaChatMessage(
  message: string,
  context: InvictaChatContext = {},
): AsyncGenerator<InvictaChatStreamDelta, InvictaChatAnswer> {
  if (context.mode === 'domain') return yield* streamDomainTurn(message, context);
  return yield* streamGeneralTurn(message, context);
}

async function* streamDomainTurn(
  message: string,
  context: InvictaChatContext,
): AsyncGenerator<InvictaChatStreamDelta, InvictaChatAnswer> {
  const historyTurns = buildChatHistoryMessages(context.history);
  const messages: ChatTurnMessage[] = [
    { role: 'system', content: DOMAIN_SYSTEM_PROMPT },
    ...historyTurns,
    { role: 'user', content: message + buildAttachmentContextBlock(context.attachments) },
  ];
  let body = '';
  const attempt = streamOwnedAttempt(messages, await ownedChatTier(context));
  let step = await attempt.next();
  while (step.done === false) {
    body += step.value;
    yield { type: 'delta', text: step.value };
    step = await attempt.next();
  }
  const outcome = step.value;
  if (outcome.served) {
    return {
      body: body.trim(),
      receipt: {
        mode: 'domain',
        provider: 'elevate',
        model: outcome.served.model,
        tier: outcome.served.tier,
        tierFallback: outcome.served.tierFallback,
        searchUsed: false,
        memoryTurns: historyTurns.length,
        streamed: true,
      },
    };
  }
  if (outcome.emitted > 0 && body.trim()) {
    return {
      body: body.trim(),
      receipt: {
        mode: 'domain',
        provider: 'elevate',
        model: 'elevate-admin-runtime',
        searchUsed: false,
        memoryTurns: historyTurns.length,
        streamed: true,
        streamInterrupted: true,
      },
    };
  }
  const fallback = domainFallbackAnswer(message);
  yield { type: 'delta', text: fallback };
  return {
    body: fallback,
    receipt: {
      mode: 'domain',
      provider: 'elevate',
      model: 'deterministic-fallback',
      searchUsed: false,
      deterministicFallback: true,
      memoryTurns: historyTurns.length,
    },
  };
}

async function* streamGeneralTurn(
  message: string,
  context: InvictaChatContext,
): AsyncGenerator<InvictaChatStreamDelta, InvictaChatAnswer> {
  const turn = await buildGeneralTurn(message, context);
  const { messages, searchUsed, searchProvider, memoryTurns } = turn;
  const { db, userId } = context;

  if (db && userId) {
    const selected = context.modelId && context.modelId !== 'elevate' ? context.modelId : null;
    const candidates = selected ? [selected] : GENERAL_FRONTIER_ORDER;
    for (const candidate of candidates) {
      const route = exactInvictaModelRoute(candidate);
      // Cloudflare cannot stream an honest usage receipt (see the
      // section header): serve it whole and emit it as one delta.
      if (route?.provider === 'cloudflare') {
        const served = await tryFrontierChat(db, userId, candidate, messages);
        if (served) {
          yield { type: 'delta', text: served.content.trim() };
          return {
            body: served.content.trim(),
            receipt: {
              mode: 'general',
              provider: routeProviderOf(candidate),
              model: served.model,
              searchUsed,
              searchProvider,
              memoryTurns,
              streamed: false,
            },
          };
        }
        continue;
      }
      let body = '';
      const attempt = streamFrontierAttempt(db, userId, candidate, messages);
      let step = await attempt.next();
      while (step.done === false) {
        body += step.value;
        yield { type: 'delta', text: step.value };
        step = await attempt.next();
      }
      const outcome = step.value;
      if (outcome.served) {
        return {
          body: outcome.served.content.trim(),
          receipt: {
            mode: 'general',
            provider: routeProviderOf(candidate),
            model: outcome.served.model,
            searchUsed,
            searchProvider,
            memoryTurns,
            streamed: true,
          },
        };
      }
      if (outcome.emitted > 0 && body.trim()) {
        // Committed, then cut off: what the customer saw is the
        // answer. No second model is spliced onto it.
        return {
          body: body.trim(),
          receipt: {
            mode: 'general',
            provider: routeProviderOf(candidate),
            model: route?.model ?? candidate,
            searchUsed,
            searchProvider,
            memoryTurns,
            streamed: true,
            streamInterrupted: true,
          },
        };
      }
      // Nothing was shown for this candidate — fall through.
    }
  }

  // Owned-engine fallback, streamed.
  let body = '';
  const attempt = streamOwnedAttempt(messages, await ownedChatTier(context));
  let step = await attempt.next();
  while (step.done === false) {
    body += step.value;
    yield { type: 'delta', text: step.value };
    step = await attempt.next();
  }
  const outcome = step.value;
  if (outcome.served) {
    return {
      body: body.trim(),
      receipt: {
        mode: 'general',
        provider: 'elevate',
        model: outcome.served.model,
        tier: outcome.served.tier,
        tierFallback: outcome.served.tierFallback,
        ownedFallback: true,
        searchUsed,
        searchProvider,
        memoryTurns,
        streamed: true,
      },
    };
  }
  if (outcome.emitted > 0 && body.trim()) {
    return {
      body: body.trim(),
      receipt: {
        mode: 'general',
        provider: 'elevate',
        model: 'elevate-admin-runtime',
        ownedFallback: true,
        searchUsed,
        searchProvider,
        memoryTurns,
        streamed: true,
        streamInterrupted: true,
      },
    };
  }
  const fallback = generalFallbackAnswer();
  yield { type: 'delta', text: fallback };
  return {
    body: fallback,
    receipt: {
      mode: 'general',
      provider: 'elevate',
      model: 'deterministic-fallback',
      ownedFallback: true,
      searchUsed,
      searchProvider,
      deterministicFallback: true,
      memoryTurns,
    },
  };
}

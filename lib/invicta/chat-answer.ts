import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { aiChat } from '@/lib/ai/ai-service';
import type { ChatCompletionResult } from '@/lib/ai/types';
import { GeminiProvider } from '@/lib/ai/providers/gemini';
import { OpenAIProvider } from '@/lib/ai/providers/openai';
import { CloudflareProvider, cloudflareCredentialsConfigured } from '@/lib/ai/providers/cloudflare';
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
}

export interface InvictaChatAnswer {
  body: string;
  receipt: InvictaChatServingReceipt;
}

export interface InvictaChatContext {
  db?: SupabaseClient<any> | null;
  userId?: string | null;
  mode?: InvictaChatMode;
  /** Customer-selected catalog model for this turn, when they picked one. */
  modelId?: InvictaModelId | null;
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
async function ensureChatGovernorPolicy(db: SupabaseClient<any>, userId: string): Promise<void> {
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
    const execution = await executePaidInference({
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

/** The owned engine's answer, with its honest tier receipt. */
async function tryOwnedChat(
  systemPrompt: string,
  userContent: string,
): Promise<{ result: ChatCompletionResult } | null> {
  try {
    const result = await aiChat({
      providerPolicy: 'owned-only',
      // A customer is waiting on this answer: route it to the GPU tier.
      // The owned provider falls back to CPU (and marks the result) when
      // the GPU endpoint is unavailable, so this can only get faster,
      // never fail toward outage. The provider budgets the prompt
      // against the serving tier's own context capacity stamp.
      inferenceTier: 'gpu',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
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

async function answerDomain(message: string): Promise<InvictaChatAnswer> {
  const owned = await tryOwnedChat(DOMAIN_SYSTEM_PROMPT, message);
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
    },
  };
}

async function answerGeneral(
  message: string,
  context: InvictaChatContext,
): Promise<InvictaChatAnswer> {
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
  const userContent = message + searchBlock;
  const messages = [
    { role: 'system' as const, content: GENERAL_SYSTEM_PROMPT },
    { role: 'user' as const, content: userContent },
  ];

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
          },
        };
      }
    }
  }

  // Owned-engine fallback: externals unconfigured, governor-denied, or
  // down. The receipt names it — the app works with externals absent.
  const owned = await tryOwnedChat(GENERAL_SYSTEM_PROMPT, userContent);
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
  if (context.mode === 'domain') return answerDomain(message);
  return answerGeneral(message, context);
}

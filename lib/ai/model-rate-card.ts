import 'server-only';

/**
 * Actual-cost rate card for provider metering (Dec 27, 2026 — money-truth
 * build). Before this module, provider_usage_ledger.actual_cost_micros was
 * NULL on every row and estimates were a flat $0.10/op placeholder, so the
 * platform could not say what any job actually cost.
 *
 * Rates are the providers' own published per-token prices, in USD micros
 * per 1,000,000 tokens (so $0.293/M input = 293_000). Sources:
 *  - Cloudflare Workers AI published pricing (developers.cloudflare.com/
 *    workers-ai/platform/pricing), verified Dec 27, 2026 — the same prices
 *    quoted in lib/invicta/model-catalog.ts pricingNotes.
 *  - OpenAI published pricing for the GPT-4.1 / GPT-4o families.
 *  - Google Gemini Flash published pricing class ($0.30/M in, $2.50/M out),
 *    as recorded in lib/invicta/model-catalog.ts.
 *
 * The owned 'elevate' stack has no per-token price: it is the platform's
 * own Cloud Run service (elevate-owned-cpu-llm, us-east1), whose real cost
 * is instance time. The live service shape — 8 vCPU / 16 GiB, verified
 * against the running service Dec 27, 2026 — at published Cloud Run rates
 * ($0.000024 per vCPU-second + $0.0000025 per GiB-second, CPU allocated)
 * is $0.000232 per second = 232 micros/second of call latency. Owned-model
 * cost is therefore metered as allocated instance cost during the call.
 *
 * A model with no card entry returns null: the operation stays honestly
 * unmetered (actual_cost_micros NULL) rather than carrying an invented
 * number. Adding a model means adding its published rate here.
 */
export interface ModelRate {
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
}

const TOKEN_RATES: Record<string, ModelRate> = {
  'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast': {
    inputMicrosPerMillionTokens: 293_000,
    outputMicrosPerMillionTokens: 2_253_000,
  },
  'cloudflare:@cf/meta/llama-3.1-8b-instruct-fp8-fast': {
    inputMicrosPerMillionTokens: 45_000,
    outputMicrosPerMillionTokens: 384_000,
  },
  'cloudflare:@cf/meta/llama-4-scout-17b-16e-instruct': {
    inputMicrosPerMillionTokens: 270_000,
    outputMicrosPerMillionTokens: 850_000,
  },
  'openai:gpt-4.1-mini': {
    inputMicrosPerMillionTokens: 400_000,
    outputMicrosPerMillionTokens: 1_600_000,
  },
  'openai:gpt-4.1': {
    inputMicrosPerMillionTokens: 2_000_000,
    outputMicrosPerMillionTokens: 8_000_000,
  },
  'openai:gpt-4o-mini': {
    inputMicrosPerMillionTokens: 150_000,
    outputMicrosPerMillionTokens: 600_000,
  },
  'openai:gpt-4o': {
    inputMicrosPerMillionTokens: 2_500_000,
    outputMicrosPerMillionTokens: 10_000_000,
  },
  'gemini:gemini-3.8-flash': {
    inputMicrosPerMillionTokens: 300_000,
    outputMicrosPerMillionTokens: 2_500_000,
  },
  'gemini:gemini-2.5-flash': {
    inputMicrosPerMillionTokens: 300_000,
    outputMicrosPerMillionTokens: 2_500_000,
  },
  'google:gemini-3.8-flash': {
    inputMicrosPerMillionTokens: 300_000,
    outputMicrosPerMillionTokens: 2_500_000,
  },
  'google:gemini-2.5-flash': {
    inputMicrosPerMillionTokens: 300_000,
    outputMicrosPerMillionTokens: 2_500_000,
  },
  // Anthropic published pricing for Claude Sonnet 4 / 4.5 ($3 input /
  // $15 output per million tokens). Added Dec 29, 2026 (LLM inventory):
  // council advisors and document intelligence serve these models, and
  // without a card entry their metered rows could never carry a cost.
  'anthropic:claude-sonnet-4-5': {
    inputMicrosPerMillionTokens: 3_000_000,
    outputMicrosPerMillionTokens: 15_000_000,
  },
  'anthropic:claude-sonnet-4-20250514': {
    inputMicrosPerMillionTokens: 3_000_000,
    outputMicrosPerMillionTokens: 15_000_000,
  },
  'anthropic:claude-sonnet-4-5-20250929': {
    inputMicrosPerMillionTokens: 3_000_000,
    outputMicrosPerMillionTokens: 15_000_000,
  },
  // Groq published pricing for Llama 3.3 70B Versatile ($0.59 input /
  // $0.79 output per million tokens).
  'groq:llama-3.3-70b-versatile': {
    inputMicrosPerMillionTokens: 590_000,
    outputMicrosPerMillionTokens: 790_000,
  },
  // OpenAI published pricing for text-embedding-3-small ($0.02 per
  // million input tokens; embeddings have no output tokens).
  'openai:text-embedding-3-small': {
    inputMicrosPerMillionTokens: 20_000,
    outputMicrosPerMillionTokens: 0,
  },
};

/** Owned Cloud Run CPU instance cost basis: 8 vCPU / 16 GiB at published
 *  Cloud Run per-second rates = 232 USD micros per second of call. */
export const ELEVATE_OWNED_MICROS_PER_SECOND = 232;

export interface UsageForCost {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/**
 * Actual cost in USD micros for one provider operation, or null when the
 * model has no published rate on the card (never a placeholder).
 */
export function computeActualCostMicros(usage: UsageForCost): number | null {
  const inputTokens = Math.max(0, Math.floor(usage.inputTokens || 0));
  const outputTokens = Math.max(0, Math.floor(usage.outputTokens || 0));
  if (usage.provider === 'elevate') {
    const latencyMs = Math.max(0, Math.floor(usage.latencyMs || 0));
    if (latencyMs <= 0) return null;
    return Math.round((latencyMs / 1000) * ELEVATE_OWNED_MICROS_PER_SECOND);
  }
  const rate = TOKEN_RATES[`${usage.provider}:${usage.model}`];
  if (!rate) return null;
  const micros =
    (inputTokens * rate.inputMicrosPerMillionTokens) / 1_000_000 +
    (outputTokens * rate.outputMicrosPerMillionTokens) / 1_000_000;
  return Math.round(micros);
}

/**
 * Media rate card (Dec 29, 2026 — quota-blindspot build). Media calls are
 * not token-shaped: images price per image by size, speech synthesis per
 * character, transcription per audio minute, video per generated second.
 * Rates are the providers' own published prices, in USD micros per unit:
 *  - OpenAI DALL-E 3, standard quality (the only quality the platform's
 *    calls request): $0.040 per 1024x1024 image, $0.080 per 1024x1792 /
 *    1792x1024 image (OpenAI published pricing). Azure OpenAI publishes
 *    the same per-image prices for its DALL-E 3 deployments, so the
 *    azure rows mirror them; an Azure deployment name resolves to the
 *    DALL-E 3 row for its size.
 *  - Google Cloud Text-to-Speech Neural2 voices: $16 per 1,000,000
 *    characters = 16 micros per character (Google published pricing).
 *    Only Neural2-family voices resolve; any other Google voice family
 *    stays unrated until its published rate is added here.
 *  - Cloudflare Workers AI @cf/openai/whisper: $0.0005 per audio minute
 *    (Cloudflare published pricing page, developers.cloudflare.com/
 *    workers-ai/platform/pricing) = 500 micros per minute.
 *  - Runway gen4.5: 12 API credits per generated second at $0.01 per
 *    credit = $0.12 per second (Runway published API pricing,
 *    docs.dev.runwayml.com/guides/pricing).
 *
 * Deliberately NOT rated, so their calls stay honestly unmetered rather
 * than carrying an invented number: Stability SDXL (published price is
 * "from 0.9 credits" and varies with step count — no fixed per-image
 * price for the call shape the platform sends), D-ID (plan/credit
 * pricing, and a talk's duration is not known when the call is made),
 * and Google Speech-to-Text (plan-shaped pricing).
 */
export interface MediaRate {
  unit: 'image' | 'character' | 'audio-minute' | 'video-second';
  microsPerUnit: number;
}

const MEDIA_RATES: Record<string, MediaRate> = {
  'openai:dall-e-3:1024x1024': { unit: 'image', microsPerUnit: 40_000 },
  'openai:dall-e-3:1024x1792': { unit: 'image', microsPerUnit: 80_000 },
  'openai:dall-e-3:1792x1024': { unit: 'image', microsPerUnit: 80_000 },
  'azure:dall-e-3:1024x1024': { unit: 'image', microsPerUnit: 40_000 },
  'azure:dall-e-3:1024x1792': { unit: 'image', microsPerUnit: 80_000 },
  'azure:dall-e-3:1792x1024': { unit: 'image', microsPerUnit: 80_000 },
  'google:neural2': { unit: 'character', microsPerUnit: 16 },
  'cloudflare:@cf/openai/whisper': { unit: 'audio-minute', microsPerUnit: 500 },
  'runway:gen4.5': { unit: 'video-second', microsPerUnit: 120_000 },
};

export interface MediaUsageForCost {
  provider: string;
  model: string;
  /** Media units consumed (images, characters, audio minutes, seconds). */
  units: number;
  /** Size variant for per-image pricing, e.g. '1024x1024'. */
  variant?: string;
}

/**
 * Actual cost in USD micros for one media operation, or null when the
 * provider/model has no published rate on the media card.
 */
export function computeMediaCostMicros(usage: MediaUsageForCost): number | null {
  const units = Math.max(0, usage.units || 0);
  if (units <= 0) return null;
  let rate = usage.variant
    ? MEDIA_RATES[`${usage.provider}:${usage.model}:${usage.variant}`]
    : undefined;
  if (!rate) {
    rate = MEDIA_RATES[`${usage.provider}:${usage.model}`];
  }
  if (!rate && usage.provider === 'azure' && usage.variant) {
    // Azure serves DALL-E 3 under deployment names; the published price
    // is the DALL-E 3 per-image price for the size.
    rate = MEDIA_RATES[`azure:dall-e-3:${usage.variant}`];
  }
  if (!rate && usage.provider === 'google' && usage.model.includes('Neural2')) {
    rate = MEDIA_RATES['google:neural2'];
  }
  if (!rate) return null;
  return Math.round(units * rate.microsPerUnit);
}

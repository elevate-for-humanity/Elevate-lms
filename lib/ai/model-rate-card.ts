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

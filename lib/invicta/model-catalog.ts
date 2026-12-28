/**
 * Invicta model catalog — the models a customer can pick for a job, the
 * intensity levels a job can run at, and the PROPOSED credit rate for
 * every (model, intensity, job kind) combination.
 *
 * Grounding — only serving profiles the platform can genuinely route to
 * are listed (Elizabeth Greene, Dec 24, 2026: customers choose between
 * models and choose the intensity; different models/intensities eat
 * credits at different rates):
 *
 *  - 'elevate' is the platform's own engine — first in the canonical
 *    provider order (AI_PROVIDER_ORDER default: elevate → cloudflare →
 *    groq → gemini → google → anthropic → azure → openai) and the
 *    engine PARIS studio runs execute on today.
 *  - The two Cloudflare entries are Workers AI models of exactly the
 *    class CLOUDFLARE_AI_MODEL configures (@cf/…), with the published
 *    per-token prices the Dec 24 unit-economics analysis already used.
 *  - 'gemini-flash' is the Gemini Flash tier the platform configures
 *    through AI_MODEL_TEACHING_AUTHORING (default 'gemini-3.8-flash').
 *  - 'openai-gpt-4-1-mini' is AI_MODEL_OPENAI_CHAT (default
 *    'gpt-4.1-mini') from lib/ai/model-defaults.ts.
 *
 * Nothing here invents a model the platform cannot serve, and no DB
 * catalog price changes: credit RATES are proposals in code, exactly
 * where lib/invicta/credit-policy.ts already holds the flat rates
 * (studio_job 2, browser_job 5 — the default combination below
 * reproduces both, so a customer who never touches the picker pays
 * exactly what they pay today).
 *
 * INTENSITY — what it honestly maps to. Intensity is the job's
 * execution-effort level:
 *  - light: a lighter pass — smaller working context, fewer plan steps
 *    (≈ 0.5× the standard token consumption in the cost model);
 *  - standard: today's job (≈ 1×);
 *  - deep: extended reasoning and more steps (≈ 3×), and on the
 *    Elevate Engine it requests the GPU inference tier — the
 *    platform's real PARIS_INFERENCE_TIER / PARIS_GPU_ENABLED serving
 *    tier. The selection is recorded on the run (params + ledger
 *    event) as the run's routing directive; the deployment-level
 *    provider chain remains the platform's own configuration.
 *
 * RATE DERIVATION (proposal, Elizabeth sets final prices): a credit
 * has a $1 face value (lib/invicta/credit-policy.ts). Modeled serve
 * cost of one standard studio job (40k input + 10k output tokens —
 * the Dec 24 unit-economics assumptions) at published per-token
 * prices, per model, is in `modeledServeCostUsd` below. Studio rate at
 * standard intensity = max(1, ceil(cost / $0.025)) — $0.025 is the
 * per-credit serving-cost anchor the economics used ($0.05/job
 * midpoint ÷ 2 credits). Light = max(1, ceil(base × 0.5)); deep =
 * base × 3. Browser rate = the studio session ratio the existing
 * proposal already established (browser standard on the default
 * profile = 5 credits = 2.5× studio): browser standard =
 * max(2, round(studio × 2.5)), light = max(2, round(browser × 0.5)),
 * deep = browser × 3. The resulting table is written out literally
 * in INVICTA_MODEL_RATES so it can be audited at a glance; the tests
 * pin the anchors and the derivation invariants.
 */

export type InvictaModelId =
  | 'elevate'
  | 'cloudflare-llama-3-3-70b'
  | 'cloudflare-llama-3-1-8b'
  | 'gemini-flash'
  | 'openai-gpt-4-1-mini';

export type InvictaModelProvider = 'elevate' | 'cloudflare' | 'gemini' | 'openai';
export const INVICTA_MODEL_PROVIDERS: Record<InvictaModelId, InvictaModelProvider> = {
  elevate: 'elevate',
  'cloudflare-llama-3-3-70b': 'cloudflare',
  'cloudflare-llama-3-1-8b': 'cloudflare',
  'gemini-flash': 'gemini',
  'openai-gpt-4-1-mini': 'openai',
};
export type InvictaIntensity = 'light' | 'standard' | 'deep';

export interface InvictaModel {
  id: InvictaModelId;
  /** Customer-facing name. */
  name: string;
  /** The provider / serving path, in the platform's own terms. */
  providerLabel: string;
  /** The concrete model the profile routes to (platform configuration). */
  modelName: string;
  blurb: string;
  /**
   * Modeled serve cost (USD) of one standard studio job on this
   * profile, from published per-token prices and the unit-economics
   * token assumptions (40k in / 10k out). For 'elevate' this is the
   * economics band midpoint ($0.05) — the owned engine's serving cost
   * is platform infrastructure, modeled, not metered per token.
   */
  modeledServeCostUsd: number;
  /** Published per-token prices behind the modeled cost, for audit. */
  pricingNote: string;
}

export const INVICTA_MODELS: InvictaModel[] = [
  {
    id: 'elevate',
    name: 'Elevate Engine',
    providerLabel: 'Elevate (owned engine)',
    modelName: 'elevate-admin-runtime',
    blurb:
      'The platform\u2019s own engine — the one Invicta runs on by default. Balanced reasoning and code work, first in the platform\u2019s provider order.',
    modeledServeCostUsd: 0.05,
    pricingNote:
      'Owned infrastructure; modeled at the Dec 24 unit-economics band midpoint ($0.01\u2013$0.17 per job). Deep intensity requests the GPU inference tier (PARIS_INFERENCE_TIER).',
  },
  {
    id: 'cloudflare-llama-3-3-70b',
    name: 'Llama 3.3 70B',
    providerLabel: 'Cloudflare Workers AI',
    modelName: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    blurb:
      'A large open model served on Cloudflare Workers AI — strong general reasoning and code at a published per-token price.',
    modeledServeCostUsd: 0.034,
    pricingNote: 'Published Workers AI pricing: $0.293/M input, $2.253/M output tokens.',
  },
  {
    id: 'cloudflare-llama-3-1-8b',
    name: 'Llama 3.1 8B Fast',
    providerLabel: 'Cloudflare Workers AI',
    modelName: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    blurb:
      'The fast, light profile — quick jobs and simple changes at the lowest serving cost, so it eats credits slowest.',
    modeledServeCostUsd: 0.006,
    pricingNote: 'Published Workers AI pricing: $0.045/M input, $0.384/M output tokens.',
  },
  {
    id: 'gemini-flash',
    name: 'Gemini Flash',
    providerLabel: 'Google Gemini',
    modelName: 'gemini-3.8-flash',
    blurb:
      'Google\u2019s Flash tier — the model class the platform configures for authoring work (AI_MODEL_TEACHING_AUTHORING). Fast with a very large context.',
    modeledServeCostUsd: 0.037,
    pricingNote: 'Gemini Flash published pricing class: $0.30/M input, $2.50/M output tokens.',
  },
  {
    id: 'openai-gpt-4-1-mini',
    name: 'GPT-4.1 mini',
    providerLabel: 'OpenAI',
    modelName: 'gpt-4.1-mini',
    blurb:
      'OpenAI\u2019s mini tier — the model the platform configures for chat work (AI_MODEL_OPENAI_CHAT). Steady, general-purpose reasoning.',
    modeledServeCostUsd: 0.032,
    pricingNote: 'Published OpenAI pricing: $0.40/M input, $1.60/M output tokens.',
  },
];

export const DEFAULT_INVICTA_MODEL_ID: InvictaModelId = 'elevate';

export interface InvictaIntensityLevel {
  id: InvictaIntensity;
  name: string;
  blurb: string;
  /** Token-consumption multiplier vs standard, in the cost model. */
  consumptionMultiplier: number;
  /** What the level maps to in the platform, stated honestly. */
  mapsTo: string;
}

export const INVICTA_INTENSITIES: InvictaIntensityLevel[] = [
  {
    id: 'light',
    name: 'Light',
    blurb: 'A quicker, lighter pass — fewer steps, smaller context. Eats credits slowest.',
    consumptionMultiplier: 0.5,
    mapsTo: 'Reduced plan depth and working context for the run.',
  },
  {
    id: 'standard',
    name: 'Standard',
    blurb: 'The regular job — the depth Invicta runs today.',
    consumptionMultiplier: 1,
    mapsTo: 'The platform\u2019s standard execution profile.',
  },
  {
    id: 'deep',
    name: 'Deep',
    blurb: 'Extended reasoning and more steps for hard problems. Eats credits fastest.',
    consumptionMultiplier: 3,
    mapsTo:
      'Extended reasoning budget and plan depth; on the Elevate Engine it requests the GPU inference tier (PARIS_INFERENCE_TIER).',
  },
];

export const DEFAULT_INVICTA_INTENSITY: InvictaIntensity = 'standard';

export type InvictaJobKindForRate = 'studio' | 'browser';

/**
 * PROPOSED credit rates — every (model, intensity) combination, for
 * studio jobs and browser jobs. Derived from the modeled serve costs
 * by the rule in the file header; the default combination
 * (elevate / standard) reproduces today's flat rates exactly
 * (studio 2, browser 5) — those two anchor rates are Elizabeth's
 * confirmed prices (browser rate confirmed Dec 26, 2026; see
 * lib/invicta/credit-policy.ts). The remaining model/intensity
 * combinations are proposals in code pending her ruling. No DB
 * catalog price is touched by this module.
 */
export const INVICTA_MODEL_RATES: Record<
  InvictaModelId,
  Record<InvictaIntensity, Record<InvictaJobKindForRate, number>>
> = {
  elevate: {
    light: { studio: 1, browser: 3 },
    standard: { studio: 2, browser: 5 },
    deep: { studio: 6, browser: 15 },
  },
  'cloudflare-llama-3-3-70b': {
    light: { studio: 1, browser: 3 },
    standard: { studio: 2, browser: 5 },
    deep: { studio: 6, browser: 15 },
  },
  'cloudflare-llama-3-1-8b': {
    light: { studio: 1, browser: 2 },
    standard: { studio: 1, browser: 3 },
    deep: { studio: 3, browser: 9 },
  },
  'gemini-flash': {
    light: { studio: 1, browser: 3 },
    standard: { studio: 2, browser: 5 },
    deep: { studio: 6, browser: 15 },
  },
  'openai-gpt-4-1-mini': {
    light: { studio: 1, browser: 3 },
    standard: { studio: 2, browser: 5 },
    deep: { studio: 6, browser: 15 },
  },
};

const MODEL_IDS = new Set<string>(INVICTA_MODELS.map((model) => model.id));
const INTENSITY_IDS = new Set<string>(INVICTA_INTENSITIES.map((level) => level.id));

export function isInvictaModelId(value: unknown): value is InvictaModelId {
  return typeof value === 'string' && MODEL_IDS.has(value);
}

export function isInvictaIntensity(value: unknown): value is InvictaIntensity {
  return typeof value === 'string' && INTENSITY_IDS.has(value);
}

// No fallback: execution rejects any unknown profile, even if a UI default exists.
export function exactInvictaModelRoute(id: InvictaModelId): {provider: InvictaModelProvider; model: string} | null {
  const model = INVICTA_MODELS.find(entry => entry.id === id);
  return model && Object.hasOwn(INVICTA_MODEL_PROVIDERS,id)
    ? {provider:INVICTA_MODEL_PROVIDERS[id],model:model.modelName} : null;
}

export const INVICTA_CANDIDATE_BUDGETS = Object.freeze({
  light: Object.freeze({promptBytes:8192,completionTokens:512}),
  standard: Object.freeze({promptBytes:24576,completionTokens:1536}),
  deep: Object.freeze({promptBytes:60000,completionTokens:4096}),
});

/**
 * General customer job budgets (Dec 26, 2026): a general studio job
 * writes whole files — often several — so its prompt and completion
 * budgets exceed the single-file candidate budgets. The credit price
 * does not change with intensity (credit-policy: a standard studio
 * job is a flat 2 credits); only the model budget does. The SQL lane
 * (transition_invicta_general_job_v1) enforces the same completion
 * ceilings (2048 / 6144 / 12288) on the recorded inference receipt.
 */
export const INVICTA_GENERAL_BUDGETS = Object.freeze({
  light: Object.freeze({promptBytes:16384,completionTokens:2048}),
  standard: Object.freeze({promptBytes:49152,completionTokens:6144}),
  deep: Object.freeze({promptBytes:120000,completionTokens:12288}),
});
export function getInvictaModel(id: InvictaModelId): InvictaModel {
  return INVICTA_MODELS.find((model) => model.id === id) ?? INVICTA_MODELS[0];
}

export function getInvictaIntensity(id: InvictaIntensity): InvictaIntensityLevel {
  return INVICTA_INTENSITIES.find((level) => level.id === id) ?? INVICTA_INTENSITIES[1];
}

/**
 * The credit rate for one job of the given kind on the chosen model
 * at the chosen intensity. Invalid selections fall back to the
 * default profile rather than throwing — callers that accept customer
 * input validate first and reject; this fallback only guards
 * internal misuse.
 */
export function invictaCreditRate(
  modelId: InvictaModelId,
  intensity: InvictaIntensity,
  kind: InvictaJobKindForRate,
): number {
  const modelRates = INVICTA_MODEL_RATES[modelId] ?? INVICTA_MODEL_RATES[DEFAULT_INVICTA_MODEL_ID];
  const combo = modelRates[intensity] ?? modelRates[DEFAULT_INVICTA_INTENSITY];
  return combo[kind];
}

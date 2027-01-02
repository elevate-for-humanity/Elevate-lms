/** One endpoint selection contract for Paris chat, engineering, course jobs,
 * diagnostics and deployment readback. Never serialize this result to clients.
 *
 * Tier routing (Dec 27, 2026 — the GPU tier build): the platform runs two
 * owned endpoints side by side — the warm CPU worker (background default)
 * and the scale-to-zero GPU worker (waited-on work). Callers express a
 * per-call preference through `options.tier`:
 * - 'gpu': serve from the GPU endpoint when it is configured AND
 *   PARIS_GPU_ENABLED is 'true'. When it is not, resolve exactly as the
 *   legacy default would and say so (`requestedTier: 'gpu'`,
 *   `fellBack: true` when the serving tier is not GPU) — a GPU preference
 *   must never turn a missing GPU endpoint into a platform-wide
 *   not-configured failure.
 * - 'cpu': serve from the CPU endpoint when configured; otherwise the
 *   legacy default, with the same honest `fellBack` marker.
 * - no preference: the legacy global resolution, unchanged — GPU only
 *   when PARIS_GPU_ENABLED is 'true' AND PARIS_INFERENCE_TIER is 'gpu'.
 * Results requested with a preference also carry `requestedTier` and
 * `fellBack`; unpreference results keep the original shape exactly.
 *
 * LANES (owner correction, Dec 28, 2026, 11:59 PM ET — "PARIS serves
 * the website. The team serves the website."): two named lanes
 * resolve connections through this module, and they are not the
 * same kind of caller.
 * - 'house-operations' — PARIS and the crew. The crew is not an
 *   external user of the platform; it IS the website's engine. Its
 *   seat is a house operating decision, expressed at its own call
 *   sites (the repair planner's GPU preference; the repair tick's
 *   and the own-engine loop's default resolution), and it is NEVER
 *   passed through the customer subscription gate
 *   (lib/invicta/compute-tier.ts): the crew holds no subscription,
 *   is not a customer, and cannot be starved by a customer rule.
 *   Its inference cost is the platform's own operating cost.
 * - 'customer' — Invicta customer load, which resolves the tier it
 *   may request through the subscription gate and requests exactly
 *   that tier (customer-model-adapter.ts, chat-answer.ts).
 * Crew call sites resolve through resolveOwnedModelLaneConnection
 * with the house lane named, so the crew's seat is explicit in the
 * configuration — never an accidental byproduct of a customer path
 * or of the bare default flag.
 *
 * POOLS (engine separation, owner order Dec 29, 2026 — "Separate the
 * engines and reconnect them so they are not struggling"): the CPU
 * tier's capacity is split into dedicated pools behind this same
 * contract, so one engine family's burst cannot take another
 * family's seats. The measured contention (Dec 23–29, 2026): every
 * thinking engine shared the one warm CPU worker's 4 generation
 * slots; studio-chat carried ~98% of call volume with violent
 * bursts (median 18 calls/hour, peak hour 455) and long generations
 * (p95 ~88s), and the house's own repairs starved in the same queue
 * (276 failed 'transient' inference observations and repeated
 * PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE deaths in the window).
 * - 'house' — PARIS repair + the crew lanes + diagnostics. Served by
 *   the original warm CPU worker (elevate-owned-cpu-llm, min 1);
 *   the legacy ELEVATE_LLM_CPU_URL endpoint IS this pool, so the
 *   house seat exists with or without pool configuration and the
 *   house lane is never gated or starved (standing law).
 * - 'customer' — Invicta studio chat + customer jobs. Served by
 *   ELEVATE_LLM_CUSTOMER_CPU_URL when configured (its own Cloud Run
 *   service, elevate-owned-cpu-llm-customer).
 * - 'build' — Course Builder + Dev Studio jobs. Served by
 *   ELEVATE_LLM_BUILD_CPU_URL when configured (elevate-owned-cpu-llm-build,
 *   scale-to-zero: queued batch work tolerates a cold start).
 * The GPU tier stays ONE shared scale-to-zero pool by measurement
 * (5 invokes in 7 days, no contention — do not split what is not
 * struggling); a pool request on a GPU serving resolves to the GPU
 * and says so (pool: 'gpu').
 * A pool request whose pool endpoint is not configured resolves to
 * the legacy shared CPU endpoint with requestedPool named and
 * poolFellBack: true — the same honest-degradation shape tier
 * routing already uses — so routing can land before capacity does
 * and no caller ever fails because a pool is not wired yet. A caller
 * that names no pool gets the legacy result shape exactly.
 * Callers name their pool per call (ChatCompletionOptions
 * .inferencePool) or by wrapping a family entry point in
 * runWithOwnedModelPool; the provider reads explicit first, then
 * the ambient context, then none. */
import { AsyncLocalStorage } from 'node:async_hooks';

export const OWNED_MODEL_LANES = Object.freeze({
  HOUSE_OPERATIONS: 'house-operations',
  CUSTOMER: 'customer',
  BUILD: 'build',
});

export const OWNED_MODEL_POOLS = Object.freeze({
  HOUSE: 'house',
  CUSTOMER: 'customer',
  BUILD: 'build',
});

const LANE_POOLS = Object.freeze({
  'house-operations': OWNED_MODEL_POOLS.HOUSE,
  customer: OWNED_MODEL_POOLS.CUSTOMER,
  build: OWNED_MODEL_POOLS.BUILD,
});

const POOL_URL_KEYS = Object.freeze({
  house: 'ELEVATE_LLM_HOUSE_CPU_URL',
  customer: 'ELEVATE_LLM_CUSTOMER_CPU_URL',
  build: 'ELEVATE_LLM_BUILD_CPU_URL',
});

const POOL_SECRET_KEYS = Object.freeze({
  house: 'ELEVATE_LLM_HOUSE_CPU_SECRET',
  customer: 'ELEVATE_LLM_CUSTOMER_CPU_SECRET',
  build: 'ELEVATE_LLM_BUILD_CPU_SECRET',
});

/** A pool name is one of the three families; anything else is no pool. */
export function normalizeOwnedModelPool(value) {
  return value === OWNED_MODEL_POOLS.HOUSE || value === OWNED_MODEL_POOLS.CUSTOMER || value === OWNED_MODEL_POOLS.BUILD
    ? value
    : null;
}

const ownedModelPoolContext = new AsyncLocalStorage();

/**
 * Run `fn` with an ambient owned-model pool for every owned-model
 * call made beneath it. Family entry points (a repair phase job, a
 * lane drain, a course-build job) wrap once here instead of
 * threading a pool option through every generator beneath them —
 * the same pattern lib/ai/paid-inference-context.ts uses for its
 * request scope. An explicit per-call pool always wins over the
 * ambient one; an unknown pool name runs unwrapped.
 */
export function runWithOwnedModelPool(pool, fn) {
  const normalized = normalizeOwnedModelPool(pool);
  if (!normalized) return fn();
  return ownedModelPoolContext.run(normalized, fn);
}

/** The ambient pool named by the nearest runWithOwnedModelPool, if any. */
export function currentOwnedModelPool() {
  return normalizeOwnedModelPool(ownedModelPoolContext.getStore());
}

/**
 * Resolve a connection for a named lane. Tier expression is the
 * caller's own, exactly as resolveOwnedModelConnection has always
 * honored it — the lane changes nothing about which endpoint
 * serves; it names WHO is asking, so the house lane's seat is a
 * deliberate configuration and the customer lane's gate (applied
 * by the customer callers before they ever reach this module) can
 * never be mistaken for a crew rule.
 */
export function resolveOwnedModelLaneConnection(env = process.env, options = {}) {
  const lane = options?.lane === OWNED_MODEL_LANES.HOUSE_OPERATIONS
    ? OWNED_MODEL_LANES.HOUSE_OPERATIONS
    : options?.lane === OWNED_MODEL_LANES.BUILD
      ? OWNED_MODEL_LANES.BUILD
      : OWNED_MODEL_LANES.CUSTOMER;
  const connection = resolveOwnedModelConnection(env, {
    tier: options?.tier,
    pool: options?.pool ?? LANE_POOLS[lane],
  });
  return { ...connection, lane };
}

export function resolveOwnedModelConnection(env = process.env, options = {}) {
  const requested = options?.tier === 'gpu' || options?.tier === 'cpu' ? options.tier : null;
  const requestedPool = normalizeOwnedModelPool(options?.pool);
  const gpuArmed = env.PARIS_GPU_ENABLED === 'true';
  const defaultTier = gpuArmed && env.PARIS_INFERENCE_TIER === 'gpu' ? 'gpu' : 'cpu';

  function validBase(raw) {
    if (!raw) return null;
    const base = raw.replace(/\/+$/, '');
    try {
      const url = new URL(base);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          /(^|\.)(?:code\.run|northflank\.app|northflank\.com)$/i.test(url.hostname)) return null;
      return base;
    } catch { return null; }
  }

  function connectionFor(tier) {
    const raw = (tier === 'gpu' ? env.ELEVATE_LLM_GPU_URL : env.ELEVATE_LLM_CPU_URL || env.ELEVATE_LLM_URL)?.trim();
    const token = (tier === 'gpu' ? env.ELEVATE_LLM_GPU_SECRET : env.ELEVATE_LLM_CPU_SECRET || env.ELEVATE_LLM_SECRET)?.trim() || null;
    const configured = Boolean(raw && token);
    if (!raw) return { base: null, token, tier, configured };
    const base = validBase(raw);
    return base ? { base, token, tier, configured } : { base: null, token, tier, configured };
  }

  function poolConnectionFor(pool) {
    const raw = env[POOL_URL_KEYS[pool]]?.trim();
    // A pool's own bearer key wins; the shared CPU worker secret is
    // the fallback (stage 1 runs one worker build with one bearer
    // across pools — the split is capacity, not credentials).
    const token = env[POOL_SECRET_KEYS[pool]]?.trim() || env.ELEVATE_LLM_CPU_SECRET?.trim() || env.ELEVATE_LLM_SECRET?.trim() || null;
    if (!raw) return null;
    const base = validBase(raw);
    if (!base || !token) return null;
    return { base, token, tier: 'cpu', configured: true };
  }

  function legacyResolution() {
    if (!requested) return connectionFor(defaultTier);
    if (requested === 'gpu' && gpuArmed) {
      const gpu = connectionFor('gpu');
      if (gpu.configured) return { ...gpu, requestedTier: 'gpu', fellBack: false };
    }
    if (requested === 'cpu') {
      const cpu = connectionFor('cpu');
      if (cpu.configured) return { ...cpu, requestedTier: 'cpu', fellBack: false };
    }
    const fallback = connectionFor(defaultTier);
    return { ...fallback, requestedTier: requested, fellBack: fallback.tier !== requested };
  }

  const legacy = legacyResolution();
  if (!requestedPool) return legacy;
  // The GPU tier is one shared scale-to-zero pool by design; a pool
  // request served by the GPU names that shared pool, no fallback.
  if (legacy.tier === 'gpu') return { ...legacy, pool: 'gpu', requestedPool, poolFellBack: false };
  const pooled = poolConnectionFor(requestedPool);
  if (pooled) return { ...legacy, ...pooled, pool: requestedPool, requestedPool, poolFellBack: false };
  // Unconfigured pool: the legacy CPU endpoint serves. That endpoint
  // IS the house pool, so a house request is home, not fallen back;
  // any other family is sharing the house's seats until its pool is
  // wired, and the result says so.
  return { ...legacy, pool: OWNED_MODEL_POOLS.HOUSE, requestedPool, poolFellBack: requestedPool !== OWNED_MODEL_POOLS.HOUSE };
}

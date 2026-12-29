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
 * or of the bare default flag. */
export const OWNED_MODEL_LANES = Object.freeze({
  HOUSE_OPERATIONS: 'house-operations',
  CUSTOMER: 'customer',
});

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
    : OWNED_MODEL_LANES.CUSTOMER;
  const connection = resolveOwnedModelConnection(env, { tier: options?.tier });
  return { ...connection, lane };
}

export function resolveOwnedModelConnection(env = process.env, options = {}) {
  const requested = options?.tier === 'gpu' || options?.tier === 'cpu' ? options.tier : null;
  const gpuArmed = env.PARIS_GPU_ENABLED === 'true';
  const defaultTier = gpuArmed && env.PARIS_INFERENCE_TIER === 'gpu' ? 'gpu' : 'cpu';

  function connectionFor(tier) {
    const raw = (tier === 'gpu' ? env.ELEVATE_LLM_GPU_URL : env.ELEVATE_LLM_CPU_URL || env.ELEVATE_LLM_URL)?.trim();
    const token = (tier === 'gpu' ? env.ELEVATE_LLM_GPU_SECRET : env.ELEVATE_LLM_CPU_SECRET || env.ELEVATE_LLM_SECRET)?.trim() || null;
    const configured = Boolean(raw && token);
    if (!raw) return { base: null, token, tier, configured };
    const base = raw.replace(/\/+$/, '');
    try {
      const url = new URL(base);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          /(^|\.)(?:code\.run|northflank\.app|northflank\.com)$/i.test(url.hostname)) return { base: null, token, tier, configured };
      return { base, token, tier, configured };
    } catch { return { base: null, token, tier, configured }; }
  }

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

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
 * `fellBack`; unpreference results keep the original shape exactly. */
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

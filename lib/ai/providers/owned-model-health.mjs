import { resolveOwnedModelConnection } from './owned-model-config.mjs';
import { ownedModelHeaders } from './google-runtime-auth.mjs';
import { refreshOwnedModelBearer } from './owned-model-secret-refresh.mjs';

/** Probe the same CPU/GPU selection as inference, without spending inference
 * tokens. Return only diagnostic flags; credentials and endpoints stay server-side.
 * The optional `tier` is the caller's preference, resolved by the same
 * resolver inference uses: a 'gpu' preference probes the GPU tier when it
 * is armed and configured, and honestly falls back to the default tier
 * otherwise — the resolved tier rides back on the result as `tier`, so a
 * readiness verdict names the tier it actually verified (Dec 27, 2026:
 * repair-path probes pass the same GPU preference their inference does;
 * before that, every probe verified the CPU default while the work it
 * gated waited on the GPU tier).
 * @param {{env?: typeof process.env, request?: typeof fetch, headersFor?: typeof ownedModelHeaders, timeoutMs?: number, signal?: AbortSignal, recoverTransient?: boolean, refreshToken?: (env: typeof process.env) => Promise<string | null>, tier?: 'cpu' | 'gpu'}} [options]
 * @returns {Promise<{configured: boolean, verified: boolean, status: string, httpStatus?: number, reason?: string, healedAuth?: boolean, tier?: string}>}
 */
export async function probeOwnedModel({env=process.env, request=fetch, headersFor=ownedModelHeaders, timeoutMs=15000, signal, recoverTransient=false, refreshToken, tier}={}) {
  // Engineering may recover a transient readiness failure within the same
  // total deadline. Both attempts are authenticated GETs to the configured
  // owned model; never replay an inference POST or change provider identity.
  if (recoverTransient) {
    const total = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    const options = {env:{...env}, request, headersFor, signal:total, tier};
    // Do not interrupt a healthy cold start halfway through the deadline.
    // Retry only a completed transient failure while the shared budget remains.
    const first = await probeOwnedModel({...options, timeoutMs});
    if (first.verified || total.aborted) return first;
    const transient = first.status === 'request_failed' || [408,500,502,503,504].includes(first.httpStatus ?? 0);
    if (transient) return probeOwnedModel({...options, timeoutMs});
    // Claim-time self-heal (owner standard, Dec 24): an authentication
    // failure is an event the system heals, not a refusal. The running
    // container read its bearer from process.env once; the bound Secret
    // Manager secret may have rotated since. Re-read its CURRENT version
    // and retry exactly once with the fresh value before the refusal is
    // allowed to stand. Active only on the real Cloud Run runtime
    // (K_SERVICE is set there) or when a caller injects refreshToken;
    // every other environment keeps the single-attempt refusal.
    if (first.status === 'authentication_failed') {
      const refresher = refreshToken ?? (env.K_SERVICE ? refreshOwnedModelBearer : null);
      if (refresher) {
        const fresh = await refresher(env).catch(() => null);
        const current = resolveOwnedModelConnection(env, tier ? {tier} : {}).token;
        if (typeof fresh === 'string' && fresh && fresh !== current && !total.aborted) {
          const healedEnv = {...env, ELEVATE_LLM_SECRET: fresh, ELEVATE_LLM_CPU_SECRET: fresh, ELEVATE_LLM_GPU_SECRET: fresh};
          const retry = await probeOwnedModel({env:healedEnv, request, headersFor, signal:total, timeoutMs, tier});
          // healedAuth marks an actual heal only (review follow-up,
          // Dec 24, 2026): a retry that still fails authentication did
          // not heal anything, whatever a future reader assumes.
          return retry?.status === 'authentication_failed' ? retry : {...retry, healedAuth: true};
        }
      }
    }
    return first;
  }
  const {base, token, configured, tier: servingTier} = resolveOwnedModelConnection(env, tier ? {tier} : {});
  if (!base || !token) return {configured, verified:false, status:configured?'google_endpoint_required':'not_configured', tier:servingTier};
  let url; try { url = new URL(base); } catch { return {configured:true, verified:false, status:'invalid_endpoint', tier:servingTier}; }
  const trustedHost=url.hostname.endsWith('.run.app') || (servingTier==='gpu' && /^[a-z0-9-]+\.proxy\.runpod\.net$/.test(url.hostname));
  if (url.protocol !== 'https:' || !trustedHost || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return {configured:true, verified:false, status:'trusted_endpoint_required', tier:servingTier};
  }
  try {
    const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    deadline.throwIfAborted();
    const headers = await headersFor(base, token, {env, request, signal:deadline});
    deadline.throwIfAborted();
    const response = await request(base + '/v1/models', {
      redirect:'manual', headers, cache:'no-store', signal:deadline,
    });
    const body = await response.json().catch(()=>{deadline.throwIfAborted();return {};});
    deadline.throwIfAborted();
    const verified = response.ok && Array.isArray(body.data) && body.data.some(model=>model?.id==='elevate-admin-runtime');
    return {configured:true, verified, status:verified?'reachable':response.status===401||response.status===403?'authentication_failed':'model_unavailable', httpStatus:response.status, tier:servingTier};
  } catch (error) {
    const reason = error?.name==='TimeoutError' || error?.name==='AbortError' ? 'timeout' : 'network';
    return {configured:true, verified:false, status:'request_failed', reason, tier:servingTier};
  }
}

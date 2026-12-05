import { resolveOwnedModelConnection } from './owned-model-config.mjs';
import { ownedModelHeaders } from './google-runtime-auth.mjs';

/** Probe the same CPU/GPU selection as inference, without spending inference
 * tokens. Return only diagnostic flags; credentials and endpoints stay server-side.
 * @param {{env?: typeof process.env, request?: typeof fetch, headersFor?: typeof ownedModelHeaders, timeoutMs?: number, signal?: AbortSignal, recoverTransient?: boolean}} [options]
 * @returns {Promise<{configured: boolean, verified: boolean, status: string, httpStatus?: number, reason?: string}>}
 */
export async function probeOwnedModel({env=process.env, request=fetch, headersFor=ownedModelHeaders, timeoutMs=15000, signal, recoverTransient=false}={}) {
  // Engineering may recover a transient readiness failure within the same
  // total deadline. Both attempts are authenticated GETs to the configured
  // owned model; never replay an inference POST or change provider identity.
  if (recoverTransient) {
    const total = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    const options = {env:{...env}, request, headersFor, signal:total};
    // Do not interrupt a healthy cold start halfway through the deadline.
    // Retry only a completed transient failure while the shared budget remains.
    const first = await probeOwnedModel({...options, timeoutMs});
    const transient = first.status === 'request_failed' || [408,500,502,503,504].includes(first.httpStatus ?? 0);
    if (first.verified || !transient || total.aborted) return first;
    return probeOwnedModel({...options, timeoutMs});
  }
  const {base, token, configured, tier} = resolveOwnedModelConnection(env);
  if (!base || !token) return {configured, verified:false, status:configured?'google_endpoint_required':'not_configured'};
  let url; try { url = new URL(base); } catch { return {configured:true, verified:false, status:'invalid_endpoint'}; }
  const trustedHost=url.hostname.endsWith('.run.app') || (tier==='gpu' && /^[a-z0-9-]+\.proxy\.runpod\.net$/.test(url.hostname));
  if (url.protocol !== 'https:' || !trustedHost || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return {configured:true, verified:false, status:'trusted_endpoint_required'};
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
    const verified = response.ok && Array.isArray(body.data) && body.data.some(model=>model?.id==='elevate-local');
    return {configured:true, verified, status:verified?'reachable':response.status===401||response.status===403?'authentication_failed':'model_unavailable', httpStatus:response.status};
  } catch (error) {
    const reason = error?.name==='TimeoutError' || error?.name==='AbortError' ? 'timeout' : 'network';
    return {configured:true, verified:false, status:'request_failed', reason};
  }
}

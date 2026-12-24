/** Claim-time self-heal for the owned-model bearer.
 *
 * The admin service binds ELEVATE_LLM_SECRET / ELEVATE_LLM_CPU_SECRET by
 * reference ('latest') to the single Secret Manager secret
 * `elevate-owned-llm-token`, but a running container reads process.env once:
 * a rotation (or a disabled-then-reenabled version) mid-flight would leave
 * live instances holding the stale value and the PARIS claim path would
 * stall at OWNED_MODEL_READINESS_UNVERIFIED instead of healing.
 *
 * This refresher re-reads the bound secret's CURRENT version from Secret
 * Manager using the runtime service account (metadata-server access token),
 * so probeOwnedModel can retry once with the fresh bearer before any claim
 * is refused. The value is returned in memory only — never logged, never
 * persisted, never included in any result object. Every failure returns
 * null, which leaves the caller's original refusal exactly as it was.
 *
 * @param {{env?: typeof process.env, request?: typeof fetch}} [options]
 * @returns {Promise<string | null>}
 */
export async function refreshOwnedModelBearer({ env = process.env, request = fetch } = {}) {
  const project = (env.ELEVATE_LLM_SECRET_PROJECT || env.GOOGLE_CLOUD_PROJECT || 'elegant-racer-299721').trim();
  const secret = (env.ELEVATE_LLM_SECRET_NAME || 'elevate-owned-llm-token').trim();
  if (!project || !secret) return null;
  try {
    const tokenResponse = await request(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(3000), cache: 'no-store' },
    );
    if (!tokenResponse.ok) return null;
    const tokenBody = await tokenResponse.json().catch(() => ({}));
    const accessToken = typeof tokenBody.access_token === 'string' ? tokenBody.access_token : null;
    if (!accessToken) return null;
    const secretResponse = await request(
      `https://secretmanager.googleapis.com/v1/projects/${encodeURIComponent(project)}/secrets/${encodeURIComponent(secret)}/versions/latest:access`,
      { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(5000), cache: 'no-store' },
    );
    if (!secretResponse.ok) return null;
    const secretBody = await secretResponse.json().catch(() => ({}));
    const encoded = secretBody?.payload?.data;
    if (typeof encoded !== 'string' || !encoded) return null;
    const value = Buffer.from(encoded, 'base64').toString('utf8').trim();
    return value || null;
  } catch {
    return null;
  }
}

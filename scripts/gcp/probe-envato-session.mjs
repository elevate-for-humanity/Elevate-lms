import { pathToFileURL } from 'node:url';
import { google, loadGoogleConfig, PROJECT } from './runtime-config.mjs';

// Read-only probe of the held Envato session, run from a credentialed
// environment (GitHub Actions WIF). It answers exactly one question with
// evidence: does the Envato storage state the platform holds still
// authenticate? The shared secret and every cookie stay in-process; the
// only output is the classification verdict, mirroring
// lib/studio/media-acquisition/envato-session-client.ts
// (classifyEnvatoSnapshot / verifyEnvatoHeldSession).

export const MEDIA_OWNER_ID = '964dc85a-bce8-4e67-92eb-198ffafb2384';
const TARGET = 'https://app.envato.com/workspaces';

export function classifyEnvatoSnapshot(snapshot) {
  const controls = snapshot?.controls ?? [];
  const signInCtaPresent = controls.some((control) => {
    const name = (control.name ?? '').trim().toLowerCase();
    return (name === 'sign in' || name === 'log in') && !control.disabled;
  });
  const accountControlPresent = controls.some((control) => {
    const name = (control.name ?? '').trim().toLowerCase();
    const href = (control.href ?? '').toLowerCase();
    if (/create|sign|log/.test(name)) return false;
    return /account|avatar|profile/.test(name) || href.includes('/account');
  });
  const finalUrl = snapshot?.url ?? '';
  let host = '';
  let path = '';
  try {
    const url = new URL(finalUrl);
    host = url.hostname.toLowerCase();
    path = url.pathname.toLowerCase();
  } catch { /* unparseable landing URL is not an authenticated surface */ }
  const onEnvato = host === 'envato.com' || host.endsWith('.envato.com');
  const onSignInPath = /sign[-_ ]?in|log[-_ ]?in|\/auth\//.test(path);
  return {
    authenticated:
      onEnvato && !onSignInPath && !signInCtaPresent &&
      (accountControlPresent || path.startsWith('/workspaces') || path.startsWith('/downloads')),
    signInCtaPresent,
    accountControlPresent,
    finalUrl,
  };
}

export async function probeEnvatoSession({ run = google, request = fetch } = {}) {
  let config = null;
  let configComponent = null;
  for (const component of ['admin', 'studio-browser']) {
    try {
      const candidate = loadGoogleConfig(component, run);
      if (candidate?.runtimeEnvironment?.STUDIO_BROWSER_SECRET) { config = candidate; configComponent = component; break; }
    } catch { /* try the next component config */ }
  }
  if (!config) throw new Error('STUDIO_BROWSER_CONFIG_UNAVAILABLE');
  const env = config.runtimeEnvironment;
  const baseUrl = (env.STUDIO_BROWSER_URL || '').replace(/\/$/, '');
  const secret = env.STUDIO_BROWSER_SECRET || '';
  if (!baseUrl || !secret) throw new Error('STUDIO_BROWSER_BINDING_INCOMPLETE');
  let base = new URL(baseUrl);
  if (base.protocol !== 'https:') throw new Error('STUDIO_BROWSER_URL_UNVERIFIED');

  const out = { readOnly: true, stateChanged: false, observedAt: new Date().toISOString(), project: PROJECT, configComponent };
  out.configUrlHost = base.hostname;
  let healthResponse = await request(new URL('/health', base), { redirect: 'error', signal: AbortSignal.timeout(15000) }).catch(() => null);
  out.healthStatus = healthResponse ? healthResponse.status : null;
  if (!healthResponse || !healthResponse.ok) {
    // Fall back to the canonical Cloud Run service URL: the runtime config
    // may point at a retired endpoint while the service itself is healthy.
    try {
      const resource = JSON.parse(run(['run', 'services', 'describe', 'elevate-studio-browser', '--region=us-central1', '--project=' + PROJECT, '--format=json']));
      const canonical = new URL(resource?.status?.url ?? '');
      if (canonical.protocol === 'https:' && canonical.hostname !== base.hostname) {
        const alt = await request(new URL('/health', canonical), { redirect: 'error', signal: AbortSignal.timeout(15000) }).catch(() => null);
        out.canonicalUrlHost = canonical.hostname;
        out.canonicalHealthStatus = alt ? alt.status : null;
        if (alt && alt.ok) {
          base = canonical;
          healthResponse = alt;
          out.baseUsed = 'canonical_cloud_run';
        }
      }
    } catch { /* canonical fallback unavailable; the config verdict stands */ }
  }
  if (!healthResponse || !healthResponse.ok) {
    console.log(JSON.stringify(out));
    throw new Error('STUDIO_HEALTH_UNVERIFIED');
  }
  out.baseUsed = out.baseUsed || 'runtime_config';
  const health = await healthResponse.json();
  out.providerAuthStorage = {
    ready: health.providerAuthStorage?.ready === true,
    persistent: health.providerAuthStorage?.persistent === true,
    mode: typeof health.providerAuthStorage?.mode === 'string' ? health.providerAuthStorage.mode : null,
  };
  out.serviceCommit = typeof health.commit === 'string' ? health.commit : null;

  const created = await request(new URL('/sessions', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio-browser-secret': secret },
    body: JSON.stringify({ url: TARGET, ownerId: MEDIA_OWNER_ID }),
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  });
  if (!created.ok) throw new Error('STUDIO_SESSION_CREATE_HTTP_' + created.status);
  const session = await created.json();
  try {
    if (session.restored !== true) {
      out.state = 'no_session';
      out.restored = false;
      return out;
    }
    const snapResponse = await request(new URL(`/sessions/${session.id}/snapshot`, base), {
      headers: { Authorization: `Bearer ${session.token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!snapResponse.ok) throw new Error('STUDIO_SNAPSHOT_HTTP_' + snapResponse.status);
    const snapshot = await snapResponse.json();
    const classification = classifyEnvatoSnapshot(snapshot);
    out.state = classification.authenticated ? 'authenticated' : 'not_authenticated';
    out.restored = true;
    out.classification = classification;
    return out;
  } finally {
    await request(new URL(`/sessions/${session.id}`, base), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session.token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    }).catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await probeEnvatoSession()));
  } catch (error) {
    // Only allowlisted, credential-free diagnostics: this probe's own
    // stage codes and the runtime-config helper's failure classification.
    const message = error instanceof Error ? error.message : '';
    const safe = /^[A-Z][A-Z_0-9]{3,80}$/.test(message) ? message : null;
    console.error(JSON.stringify({ error: 'ENVATO_SESSION_PROBE_FAILED', code: error?.code || null, stage: safe, stateChanged: false }));
    process.exitCode = 1;
  }
}

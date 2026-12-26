import { isGitHubRateLimited } from './github-access-status';
import 'server-only';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getDecryptedPlatformSecret, getAdminGitHubAppSecret } from '@/lib/secrets';

const REPOSITORY = 'elevate-for-humanity/Elevate-lms';
const API = 'https://api.github.com';
let cached: { identity: string; token: string; expires: number; workflowWrite: boolean } | undefined;
let pending: { identity: string; promise: Promise<string> } | undefined;

/** A diagnostic waiter may stop without cancelling issuance needed by another
 * runtime consumer. The shared issuance itself remains bounded by two 8s calls. */
function waitForToken(promise: Promise<string>, signal?: AbortSignal): Promise<string> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', aborted);
    const aborted = () => { cleanup(); reject(signal.reason); };
    signal.addEventListener('abort', aborted, { once: true });
    promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}

/** Server-only, opt-in App authentication. Never persist installation tokens. */
export async function getGitHubAppToken(options: { requireWorkflowWrite?: boolean; signal?: AbortSignal } = {}): Promise<string | null> {
  options.signal?.throwIfAborted();
  // Dashboard-managed App credentials are encrypted at rest and resolved by
  // exact key. Never confuse a saved GITHUB_TOKEN/PAT with an RSA App key.
  // A mounted Google secret takes precedence over the Admin dashboard source.
  const dashboardOnly = process.env.PARIS_GITHUB_APP_SOURCE === 'dashboard';
  const path = dashboardOnly ? undefined : process.env.GITHUB_APP_PRIVATE_KEY_FILE?.trim();
  const [idValue, installationValue, pem] = await Promise.all([
    dashboardOnly ? getAdminGitHubAppSecret('GITHUB_APP_ID', options)
      : process.env.GITHUB_APP_ID || getDecryptedPlatformSecret('GITHUB_APP_ID', options),
    dashboardOnly ? getAdminGitHubAppSecret('GITHUB_APP_INSTALLATION_ID', options)
      : process.env.GITHUB_APP_INSTALLATION_ID || getDecryptedPlatformSecret('GITHUB_APP_INSTALLATION_ID', options),
    dashboardOnly ? getAdminGitHubAppSecret('GITHUB_APP_PRIVATE_KEY', options)
      : process.env.GITHUB_APP_PRIVATE_KEY || (path ? undefined : getDecryptedPlatformSecret('GITHUB_APP_PRIVATE_KEY', options)),
  ]);
  options.signal?.throwIfAborted();
  const appId = idValue?.trim();
  const installationId = installationValue?.trim();
  if (!appId && !installationId && !pem && !path) return null;
  if (!appId || !installationId || !/^\d+$/.test(appId) || !/^\d+$/.test(installationId) || Boolean(pem) === Boolean(path)) {
    throw new Error('GITHUB_APP_CONFIGURATION_INVALID');
  }

  let key;
  let identity: string;
  try {
    key = createPrivateKey(pem ? pem.replace(/\\n/g, '\n') : readFileSync(path!));
    if (key.asymmetricKeyType !== 'rsa') throw new Error('RSA required');
    identity = createHash('sha256').update(appId).update(':').update(installationId)
      .update(key.export({ type: 'pkcs8', format: 'der' })).digest('hex');
  } catch {
    throw new Error('GITHUB_APP_PRIVATE_KEY_INVALID');
  }
  if (cached?.identity === identity && cached.expires > Date.now() + 60_000) {
    if (options.requireWorkflowWrite && !cached.workflowWrite) throw new Error('GITHUB_APP_WORKFLOWS_PERMISSION_REQUIRED');
    return cached.token;
  }
  if (pending?.identity === identity) {
    const token = await waitForToken(pending.promise, options.signal);
    if (options.requireWorkflowWrite && !cached?.workflowWrite) throw new Error('GITHUB_APP_WORKFLOWS_PERMISSION_REQUIRED');
    return token;
  }

  const promise = (async () => {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const payload = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: appId })}`;
    const jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), key).toString('base64url')}`;
    const headers = {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    };
    async function request(route: string, body?: object) {
      let response;
      try {
        response = await fetch(`${API}${route}`, {
          headers, method: body ? 'POST' : 'GET',
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
        });
      } catch {
        throw new Error('GITHUB_APP_REQUEST_UNAVAILABLE');
      }
      if (isGitHubRateLimited(response)) throw new Error('GITHUB_APP_REQUEST_RATE_LIMITED');
      if (!response.ok) throw new Error(`GITHUB_APP_REQUEST_HTTP_${response.status}`);
      try {
        const result = await response.json();
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid shape');
        return result;
      } catch { throw new Error('GITHUB_APP_RESPONSE_INVALID'); }
    }
    // Confirm this installation belongs to this App and the intended repository.
    const installation = await request(`/repos/${REPOSITORY}/installation`);
    if (String(installation.id) !== installationId || String(installation.app_id) !== appId || installation.suspended_at) {
      throw new Error('GITHUB_APP_INSTALLATION_MISMATCH');
    }
    const result = await request(`/app/installations/${installationId}/access_tokens`, { repositories: ['Elevate-lms'] });
    const expires = Date.parse(result.expires_at);
    if (typeof result.token !== 'string' || result.token.length < 20 || /\s/.test(result.token)
      || !Number.isFinite(expires) || expires <= Date.now() + 60_000 || expires > Date.now() + 3_660_000) {
      throw new Error('GITHUB_APP_TOKEN_RESPONSE_INVALID');
    }
    // A readable repository token is not necessarily capable of repairing it.
    // Reject read-only App installations at issuance instead of failing later
    // with confusing 403s during patch creation or workflow dispatch.
    if (result.permissions?.contents !== 'write' ||
        result.permissions?.actions !== 'write' ||
        result.permissions?.pull_requests !== 'write') {
      throw new Error('GITHUB_APP_WRITE_PERMISSIONS_REQUIRED');
    }
    cached = { identity, token: result.token, expires, workflowWrite: result.permissions?.workflows === 'write' };
    return result.token as string;
  })();
  pending = { identity, promise };
  const clearPending = () => { if (pending?.promise === promise) pending = undefined; };
  void promise.then(clearPending, clearPending);
  const token = await waitForToken(promise, options.signal);
  if (options.requireWorkflowWrite && !cached?.workflowWrite) throw new Error('GITHUB_APP_WORKFLOWS_PERMISSION_REQUIRED');
  return token;
}

/** Per-lane GitHub App signing (owner order, Dec 26, 2026 — every lane
 * signs its own work with its own key). Each crew lane holds its own
 * GitHub App, installed on Elevate-lms only, with its credential in
 * platform_secrets under {LANE}_GITHUB_APP_ID /
 * {LANE}_GITHUB_APP_INSTALLATION_ID / {LANE}_GITHUB_APP_PRIVATE_KEY:
 * ELLIE app 6403757 / installation 197688329, LIZZY app 6403758 /
 * installation 197688416, ZORA app 6403759 / installation 197688493
 * (created and mint-proven Dec 26, 2026). This minter mirrors PARIS's
 * self-minting pattern above — RS256 app JWT, installation confirmed
 * against this repository, short-lived installation token, nothing
 * persisted — parameterized by lane. Lane installations hold
 * contents: write + metadata: read by design, so unlike PARIS's
 * minter this one does not demand Actions/pull-request write scopes;
 * it demands a valid token from the lane's own confirmed
 * installation, and returns the identity alongside the token so call
 * sites record exactly whose key acted. */
export type ParisCrewLane = 'ELLIE' | 'LIZZY' | 'ZORA';
const laneTokenCache = new Map<string, { token: string; expires: number }>();
export async function getLaneGitHubAppToken(
  lane: ParisCrewLane,
  options: { signal?: AbortSignal } = {},
): Promise<{ token: string; appId: string; installationId: string } | null> {
  options.signal?.throwIfAborted();
  const prefix = `${lane}_GITHUB_APP`;
  const [idValue, installationValue, pem] = await Promise.all([
    getDecryptedPlatformSecret(`${prefix}_ID`, options),
    getDecryptedPlatformSecret(`${prefix}_INSTALLATION_ID`, options),
    getDecryptedPlatformSecret(`${prefix}_PRIVATE_KEY`, options),
  ]);
  const appId = idValue?.trim();
  const installationId = installationValue?.trim();
  if (!appId && !installationId && !pem) return null;
  if (!appId || !installationId || !pem || !/^\d+$/.test(appId) || !/^\d+$/.test(installationId)) {
    throw new Error(`${lane}_GITHUB_APP_CONFIGURATION_INVALID`);
  }
  const cacheKey = `${appId}:${installationId}`;
  const hit = laneTokenCache.get(cacheKey);
  if (hit && hit.expires > Date.now() + 60_000) return { token: hit.token, appId, installationId };
  let key;
  try {
    key = createPrivateKey(pem.replace(/\\n/g, '\n'));
    if (key.asymmetricKeyType !== 'rsa') throw new Error('RSA required');
  } catch {
    throw new Error(`${lane}_GITHUB_APP_PRIVATE_KEY_INVALID`);
  }
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), key).toString('base64url')}`;
  const headers = {
    Authorization: 'Bearer ' + jwt,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  async function request(route: string, body?: object) {
    let response;
    try {
      response = await fetch(`${API}${route}`, {
        headers, method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(`${lane}_GITHUB_APP_REQUEST_UNAVAILABLE`);
    }
    if (isGitHubRateLimited(response)) throw new Error(`${lane}_GITHUB_APP_REQUEST_RATE_LIMITED`);
    if (!response.ok) throw new Error(`${lane}_GITHUB_APP_REQUEST_HTTP_${response.status}`);
    const result = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(`${lane}_GITHUB_APP_RESPONSE_INVALID`);
    return result;
  }
  const installation = await request(`/repos/${REPOSITORY}/installation`);
  if (String(installation.id) !== installationId || String(installation.app_id) !== appId || installation.suspended_at) {
    throw new Error(`${lane}_GITHUB_APP_INSTALLATION_MISMATCH`);
  }
  const result = await request(`/app/installations/${installationId}/access_tokens`, { repositories: ['Elevate-lms'] });
  const expires = Date.parse(result.expires_at);
  if (typeof result.token !== 'string' || result.token.length < 20 || /\s/.test(result.token)
    || !Number.isFinite(expires) || expires <= Date.now() + 60_000 || expires > Date.now() + 3_660_000) {
    throw new Error(`${lane}_GITHUB_APP_TOKEN_RESPONSE_INVALID`);
  }
  laneTokenCache.set(cacheKey, { token: result.token, expires });
  return { token: result.token, appId, installationId };
}

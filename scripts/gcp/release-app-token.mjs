import { createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { google, PROJECT } from './runtime-config.mjs';

const APP_ID = '5477907';
const REPO = 'elevate-for-humanity/Elevate-lms';

/** Mint a short-lived PARIS GitHub App installation token for the release
 * machinery (the Auto Release Director and any release step that dispatches
 * workflows). The credential source is the App private key already held in
 * Google Secret Manager — the same key and flow paris-github-app-binding.mjs
 * verifies for Admin deploys — never a stored PAT and never the Actions
 * automatic token, whose dispatch calls GitHub refuses with 403.
 *
 * The token is downscoped to exactly what the release train needs on this
 * one repository: read refs/runs, write workflow dispatches, and write
 * the release train's own records (the quarantine register the director
 * files red items into, scripts/gcp/release-quarantine.json — per-surface
 * admission, owner ruling, Dec 30, 2026). It is printed
 * to stdout ONLY so the calling workflow step can mask it and place it in
 * the job environment; nothing else is emitted on any path.
 */
export async function mintReleaseAppToken({ run = google, request = fetch,
  secret = process.env.PARIS_GITHUB_APP_SECRET || 'paris-engineer-github-private-key' } = {}) {
  if (!/^[a-zA-Z0-9_-]{1,255}$/.test(secret)) throw Error('RELEASE_APP_SECRET_NAME_INVALID');
  let raw;
  try {
    raw = run(['secrets', 'versions', 'access', 'latest', '--secret', secret,
      '--project', PROJECT, '--format=json(name,payload.data)']);
  } catch (error) {
    const codes = {
      permission_denied: 'RELEASE_APP_SECRET_ACCESS_DENIED',
      billing_disabled: 'RELEASE_APP_GOOGLE_BILLING_DISABLED',
      not_found: 'RELEASE_APP_SECRET_NOT_FOUND',
      authentication_failed: 'RELEASE_APP_GOOGLE_AUTHENTICATION_FAILED',
      api_disabled: 'RELEASE_APP_SECRET_API_DISABLED',
      quota_exceeded: 'RELEASE_APP_SECRET_QUOTA_EXCEEDED',
    };
    throw Error(codes[error?.code] || 'RELEASE_APP_GOOGLE_SECRET_UNAVAILABLE');
  }
  let accessed;
  try { accessed = JSON.parse(raw); }
  catch { throw Error('RELEASE_APP_SECRET_RESPONSE_INVALID'); }
  const match = typeof accessed?.name === 'string'
    ? accessed.name.match(/^projects\/[^/]+\/secrets\/([^/]+)\/versions\/([1-9]\d*)$/)
    : null;
  if (!match || match[1] !== secret) throw Error('RELEASE_APP_SECRET_VERSION_INVALID');
  const encoded = accessed?.payload?.data;
  if (typeof encoded !== 'string' || !encoded ||
    !/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded) || encoded.length > 90_000) {
    throw Error('RELEASE_APP_SECRET_RESPONSE_INVALID');
  }
  const pem = Buffer.from(encoded, 'base64').toString('utf8');
  let jwt;
  try {
    const key = createPrivateKey(pem.replace(/\\n/g, '\n'));
    if (key.asymmetricKeyType !== 'rsa') throw Error('RSA required');
    const now = Math.floor(Date.now() / 1000);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const payload = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: APP_ID })}`;
    jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), key).toString('base64url')}`;
  } catch { throw Error('RELEASE_APP_PRIVATE_KEY_INVALID'); }
  async function api(path, bearer, body) {
    let response;
    try {
      response = await request('https://api.github.com' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      });
    } catch { throw Error('RELEASE_APP_GITHUB_UNAVAILABLE'); }
    if (!response.ok) throw Error(`RELEASE_APP_GITHUB_HTTP_${response.status}`);
    if (response.status === 204) return {};
    try {
      const result = await response.json();
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('Invalid shape');
      return result;
    } catch { throw Error('RELEASE_APP_GITHUB_RESPONSE_INVALID'); }
  }
  const installation = await api(`/repos/${REPO}/installation`, jwt);
  if (String(installation.app_id) !== APP_ID || !Number.isSafeInteger(installation.id)
    || installation.id < 1 || installation.suspended_at) throw Error('RELEASE_APP_INSTALLATION_INVALID');
  const issued = await api(`/app/installations/${installation.id}/access_tokens`, jwt, {
    repositories: ['Elevate-lms'],
    permissions: { contents: 'write', actions: 'write' },
  });
  if (typeof issued.token !== 'string' || issued.token.length < 20 || /\s/.test(issued.token)
    || !Number.isFinite(Date.parse(issued.expires_at)) || Date.parse(issued.expires_at) <= Date.now() + 60_000) {
    throw Error('RELEASE_APP_TOKEN_INVALID');
  }
  if (issued.permissions?.actions !== 'write'
    || !['read', 'write'].includes(issued.permissions?.contents)) {
    throw Error('RELEASE_APP_PERMISSIONS_REQUIRED');
  }
  const ref = await api(`/repos/${REPO}/git/ref/heads/main`, issued.token);
  if (!/^[a-f0-9]{40}$/.test(ref.object?.sha || '')) throw Error('RELEASE_APP_MAIN_REF_INVALID');
  return issued.token;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mintReleaseAppToken().then(token => {
    process.stdout.write(token + '\n');
  }).catch(error => {
    // Neither Google CLI errors nor upstream bodies/credentials are emitted.
    const message = /^RELEASE_APP_[A-Z0-9_]+$/.test(error.message) ? error.message : 'RELEASE_APP_GOOGLE_SECRET_UNAVAILABLE';
    console.error(message);
    process.exitCode = 1;
  });
}

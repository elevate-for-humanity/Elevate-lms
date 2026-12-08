import type { BrowserContext, Cookie } from '@playwright/test';

/**
 * Session-cookie surgery for the session-refresh acceptance spec.
 *
 * Supabase's SSR/browser storage keeps the session as
 * `base64-<base64url(JSON)>` in cookies named `sb-<ref>-auth-token`,
 * chunked at 3180 characters across `<name>`, `<name>.0`, `<name>.1`, …
 * (see @supabase/ssr's createChunks). These helpers rewrite the stored
 * session in place so a test can present the server with an expired
 * access token (or a dead refresh token) while the browser context —
 * and therefore every `page.request` call — keeps using the same
 * cookies, with no page JavaScript given a chance to refresh first.
 */

const MAX_CHUNK_SIZE = 3180;
const AUTH_COOKIE_PATTERN = /^sb-[a-z0-9-]+-auth-token$/;

interface StoredSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  [key: string]: unknown;
}

function decodeSessionValue(value: string): StoredSession {
  const raw = value.startsWith('base64-') ? value.slice('base64-'.length) : value;
  const base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
  const json = Buffer.from(base64, 'base64').toString('utf8');
  return JSON.parse(json) as StoredSession;
}

function encodeSessionValue(session: StoredSession): string {
  const base64 = Buffer.from(JSON.stringify(session), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `base64-${base64}`;
}

function chunkValue(name: string, value: string): Array<{ name: string; value: string }> {
  if (value.length <= MAX_CHUNK_SIZE) return [{ name, value }];
  const chunks: Array<{ name: string; value: string }> = [];
  for (let offset = 0, index = 0; offset < value.length; offset += MAX_CHUNK_SIZE, index += 1) {
    chunks.push({ name: `${name}.${index}`, value: value.slice(offset, offset + MAX_CHUNK_SIZE) });
  }
  return chunks;
}

async function readStoredSession(
  context: BrowserContext,
  origin: string,
): Promise<{ base: Cookie; baseName: string; session: StoredSession; chunkNames: string[] }> {
  const cookies = await context.cookies(origin);
  const groups = new Map<string, Cookie[]>();
  for (const cookie of cookies) {
    const baseName = cookie.name.replace(/\.\d+$/, '');
    if (!AUTH_COOKIE_PATTERN.test(baseName)) continue;
    const group = groups.get(baseName) ?? [];
    group.push(cookie);
    groups.set(baseName, group);
  }
  if (groups.size !== 1) {
    throw new Error(`Expected exactly one Supabase auth cookie group at ${origin}, found ${groups.size}`);
  }
  const [baseName, group] = [...groups.entries()][0];
  const ordered = group.sort((a, b) => {
    const indexOf = (name: string) => (name === baseName ? -1 : Number(name.slice(baseName.length + 1)));
    return indexOf(a.name) - indexOf(b.name);
  });
  const joined = ordered.map((cookie) => cookie.value).join('');
  return {
    base: ordered[0],
    baseName,
    session: decodeSessionValue(joined),
    chunkNames: ordered.map((cookie) => cookie.name),
  };
}

async function writeStoredSession(
  context: BrowserContext,
  stored: { base: Cookie; baseName: string; chunkNames: string[] },
  session: StoredSession,
): Promise<void> {
  const chunks = chunkValue(stored.baseName, encodeSessionValue(session));
  const { domain, path, httpOnly, secure, sameSite } = stored.base;
  await context.addCookies(
    chunks.map((chunk) => ({
      name: chunk.name,
      value: chunk.value,
      domain,
      path,
      httpOnly,
      secure,
      sameSite,
    })),
  );
  // Retire chunk cookies the rewritten value no longer needs.
  const liveNames = new Set(chunks.map((chunk) => chunk.name));
  const stale = stored.chunkNames.filter((name) => !liveNames.has(name));
  if (stale.length > 0) {
    await context.addCookies(
      stale.map((name) => ({ name, value: '', domain, path, expires: 1 })),
    );
  }
}

function expireAccessToken(session: StoredSession): void {
  const parts = session.access_token.split('.');
  if (parts.length !== 3) throw new Error('Stored access token is not a JWT');
  const payload = JSON.parse(
    Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
  ) as Record<string, unknown>;
  const now = Math.floor(Date.now() / 1000);
  payload.exp = now - 3600;
  payload.iat = now - 7200;
  parts[1] = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  // Header and signature are kept: the server rejects the token for its
  // expired `exp` (and the signature no longer matches), which is the
  // same 401 an honestly lapsed token produces.
  session.access_token = parts.join('.');
  session.expires_at = now - 3600;
  session.expires_in = -3600;
}

/**
 * Rewrite the stored session so its access token is expired while the
 * refresh token stays genuine — the state a learner's browser is in
 * after the tab sat open past the token lifetime.
 */
export async function expireStoredAccessToken(
  context: BrowserContext,
  origin: string,
): Promise<{ previousAccessToken: string }> {
  const stored = await readStoredSession(context, origin);
  const previousAccessToken = stored.session.access_token;
  expireAccessToken(stored.session);
  await writeStoredSession(context, stored, stored.session);
  return { previousAccessToken };
}

/**
 * Expire the access token AND replace the refresh token with a bogus
 * one — a session that cannot be recovered and must end in a sign-in
 * demand (401 SESSION_EXPIRED), not a silent retry loop.
 */
export async function expireStoredSessionFully(
  context: BrowserContext,
  origin: string,
): Promise<void> {
  const stored = await readStoredSession(context, origin);
  expireAccessToken(stored.session);
  stored.session.refresh_token = 'qa-bogus-refresh-token';
  await writeStoredSession(context, stored, stored.session);
}

/** The access token the context currently presents for the origin. */
export async function currentAccessToken(
  context: BrowserContext,
  origin: string,
): Promise<string> {
  const stored = await readStoredSession(context, origin);
  return stored.session.access_token;
}

/**
 * Install a session obtained out of band (e.g. a password grant against
 * the Auth REST API for an in-spec provisioned user) as the context's
 * Supabase cookies, in the same storage format the browser client
 * writes. Lets acceptance tests exercise the server session layer for
 * users that were never signed in through the login form.
 */
export async function installSessionCookies(
  context: BrowserContext,
  origin: string,
  supabaseUrl: string,
  session: StoredSession,
): Promise<void> {
  const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
  const baseName = `sb-${projectRef}-auth-token`;
  const chunks = chunkValue(baseName, encodeSessionValue(session));
  const domain = new URL(origin).hostname;
  await context.addCookies(
    chunks.map((chunk) => ({
      name: chunk.name,
      value: chunk.value,
      domain,
      path: '/',
      httpOnly: false,
      secure: true,
      sameSite: 'Lax' as const,
    })),
  );
}

/**
 * Provider OAuth flows for connected accounts.
 *
 * Real endpoints, real request shapes — the only seam is the injected
 * fetch, which exists so unit tests can pin the wire format without a
 * network. Nothing here fabricates a token or an identity: every value
 * comes from the provider's own response, and every non-success
 * response fails closed with a ConnectionError.
 *
 * Flow shapes (provider documentation):
 *  - GitHub (OAuth App or GitHub App OAuth client): authorize at
 *    github.com/login/oauth/authorize; code exchange POSTs form fields
 *    (client_id, client_secret, code, redirect_uri) to
 *    github.com/login/oauth/access_token with Accept: application/json;
 *    identity is GET api.github.com/user. Refresh tokens appear only
 *    when the app enabled expiring user tokens. Grant revocation is
 *    DELETE api.github.com/applications/{client_id}/grant.
 *  - Supabase (OAuth app on api.supabase.com): authorize at
 *    api.supabase.com/v1/oauth/authorize (permissions live in the app
 *    registration, no scope parameter); code exchange POSTs to
 *    api.supabase.com/v1/oauth/token with HTTP Basic client auth and
 *    grant_type=authorization_code; identity is the first organization
 *    from GET api.supabase.com/v1/organizations, which the issued
 *    token can always read. Supabase publishes no grant-revocation
 *    endpoint — disconnect is local (vault entries destroyed).
 */

import { providerDefinition, type ProviderDefinition } from './providers';
import { ConnectionError, type ConnectionProvider, type ExternalIdentity, type ProviderTokens } from './types';

export type ConnectionFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ProviderClientConfig {
  clientId: string;
  clientSecret: string;
}

export type SecretGetter = (key: string) => Promise<string | undefined>;

export async function getProviderClientConfig(
  provider: ConnectionProvider,
  getSecretValue: SecretGetter,
): Promise<ProviderClientConfig> {
  const def = providerDefinition(provider);
  const [clientId, clientSecret] = await Promise.all([
    getSecretValue(def.clientIdKey),
    getSecretValue(def.clientSecretKey),
  ]);
  if (!clientId?.trim() || !clientSecret?.trim()) {
    throw new ConnectionError('CONNECTION_PROVIDER_NOT_CONFIGURED');
  }
  return { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
}

export function buildAuthorizeUrl(
  def: ProviderDefinition,
  input: { clientId: string; redirectUri: string; state: string },
): string {
  const url = new URL(def.authorizeUrl);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  if (def.id === 'github') {
    url.searchParams.set('response_type', 'code');
    if (def.defaultScopes.length) url.searchParams.set('scope', def.defaultScopes.join(' '));
    url.searchParams.set('allow_signup', 'false');
  }
  if (def.id === 'supabase') {
    url.searchParams.set('response_type', 'code');
  }
  return url.toString();
}

function basicAuth(config: ProviderClientConfig): string {
  return `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`, 'utf8').toString('base64')}`;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value = await response.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return value as Record<string, unknown>;
  } catch {
    return {};
  }
}

function tokensFromResponse(
  def: ProviderDefinition,
  body: Record<string, unknown>,
  responseOk: boolean,
): ProviderTokens {
  const providerError = typeof body.error === 'string' ? body.error : null;
  if (!responseOk || providerError || typeof body.access_token !== 'string' || !body.access_token) {
    throw new ConnectionError('CONNECTION_TOKEN_EXCHANGE_FAILED');
  }
  const scopeText = typeof body.scope === 'string' ? body.scope : '';
  const scopes = scopeText
    ? scopeText.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)
    : [...def.defaultScopes];
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null,
    expiresIn: typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null,
    scopes,
    tokenType: typeof body.token_type === 'string' ? body.token_type : null,
  };
}

export async function exchangeCode(
  def: ProviderDefinition,
  config: ProviderClientConfig,
  input: { code: string; redirectUri: string },
  fetchFn: ConnectionFetch = fetch,
): Promise<ProviderTokens> {
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', input.code);
  form.set('redirect_uri', input.redirectUri);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (def.id === 'github') {
    form.set('client_id', config.clientId);
    form.set('client_secret', config.clientSecret);
  } else {
    headers.Authorization = basicAuth(config);
  }
  let response: Response;
  try {
    response = await fetchFn(def.tokenUrl, { method: 'POST', headers, body: form.toString() });
  } catch {
    throw new ConnectionError('CONNECTION_TOKEN_EXCHANGE_FAILED');
  }
  return tokensFromResponse(def, await readJson(response), response.ok);
}

export async function refreshTokens(
  def: ProviderDefinition,
  config: ProviderClientConfig,
  refreshToken: string,
  fetchFn: ConnectionFetch = fetch,
): Promise<ProviderTokens> {
  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', refreshToken);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (def.id === 'github') {
    form.set('client_id', config.clientId);
    form.set('client_secret', config.clientSecret);
  } else {
    headers.Authorization = basicAuth(config);
  }
  let response: Response;
  try {
    response = await fetchFn(def.tokenUrl, { method: 'POST', headers, body: form.toString() });
  } catch {
    throw new ConnectionError('CONNECTION_TOKEN_REFRESH_FAILED');
  }
  try {
    return tokensFromResponse(def, await readJson(response), response.ok);
  } catch {
    throw new ConnectionError('CONNECTION_TOKEN_REFRESH_FAILED');
  }
}

export async function resolveIdentity(
  provider: ConnectionProvider,
  accessToken: string,
  fetchFn: ConnectionFetch = fetch,
): Promise<ExternalIdentity> {
  if (provider === 'github') {
    let response: Response;
    try {
      response = await fetchFn('https://api.github.com/user', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    } catch {
      throw new ConnectionError('CONNECTION_IDENTITY_UNRESOLVED');
    }
    const body = await readJson(response);
    if (!response.ok || (typeof body.id !== 'number' && typeof body.id !== 'string')) {
      throw new ConnectionError('CONNECTION_IDENTITY_UNRESOLVED');
    }
    return {
      accountId: String(body.id),
      login: typeof body.login === 'string' ? body.login : null,
      name: typeof body.name === 'string' ? body.name : null,
    };
  }

  let response: Response;
  try {
    response = await fetchFn('https://api.supabase.com/v1/organizations', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
  } catch {
    throw new ConnectionError('CONNECTION_IDENTITY_UNRESOLVED');
  }
  let orgs: unknown;
  try {
    orgs = await response.json();
  } catch {
    orgs = null;
  }
  if (!response.ok || !Array.isArray(orgs) || orgs.length === 0) {
    throw new ConnectionError('CONNECTION_IDENTITY_UNRESOLVED');
  }
  const org = orgs[0] as Record<string, unknown>;
  if (typeof org.id !== 'string' || !org.id) {
    throw new ConnectionError('CONNECTION_IDENTITY_UNRESOLVED');
  }
  return {
    accountId: org.id,
    login: typeof org.slug === 'string' ? org.slug : null,
    name: typeof org.name === 'string' ? org.name : null,
  };
}

/**
 * Best-effort provider-side grant revocation. Returns true when the
 * provider acknowledged a revocation call. GitHub supports it;
 * Supabase publishes no equivalent endpoint, so disconnect there is
 * local-only (the vault entries are still destroyed by the registry).
 */
export async function revokeProviderGrant(
  def: ProviderDefinition,
  config: ProviderClientConfig,
  accessToken: string,
  fetchFn: ConnectionFetch = fetch,
): Promise<boolean> {
  if (def.id !== 'github') return false;
  try {
    const response = await fetchFn(
      `https://api.github.com/applications/${encodeURIComponent(config.clientId)}/grant`,
      {
        method: 'DELETE',
        headers: {
          Authorization: basicAuth(config),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ access_token: accessToken }),
      },
    );
    return response.status === 204 || response.ok;
  } catch {
    return false;
  }
}

/**
 * Connected-account OAuth wire shapes: the authorize URLs, the token
 * exchanges and the identity reads are pinned against the providers'
 * documented endpoints so the live flow cannot silently drift.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildAuthorizeUrl,
  exchangeCode,
  getProviderClientConfig,
  refreshTokens,
  resolveIdentity,
  revokeProviderGrant,
} from '@/lib/connections/oauth';
import { providerDefinition } from '@/lib/connections/providers';

const config = { clientId: 'client-id-1', clientSecret: 'client-secret-1' };
const REDIRECT = 'https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/github/callback';

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as Response;
}

describe('buildAuthorizeUrl', () => {
  it('builds the GitHub authorize URL with scopes and signed state', () => {
    const url = new URL(
      buildAuthorizeUrl(providerDefinition('github'), {
        clientId: 'client-id-1',
        redirectUri: REDIRECT,
        state: 'state-abc',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-id-1');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('state')).toBe('state-abc');
    expect(url.searchParams.get('scope')).toBe('repo read:user');
  });

  it('builds the Supabase authorize URL with no scope parameter (permissions live in the app registration)', () => {
    const url = new URL(
      buildAuthorizeUrl(providerDefinition('supabase'), {
        clientId: 'client-id-1',
        redirectUri: 'https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/supabase/callback',
        state: 'state-xyz',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://api.supabase.com/v1/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.has('scope')).toBe(false);
  });
});

describe('exchangeCode', () => {
  it('exchanges a GitHub code with form credentials and splits the granted scopes', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ access_token: 'gho_1', token_type: 'bearer', scope: 'repo,read:user' }),
    );
    const tokens = await exchangeCode(providerDefinition('github'), config, { code: 'code-1', redirectUri: REDIRECT }, fetchFn as never);
    expect(tokens.accessToken).toBe('gho_1');
    expect(tokens.scopes).toEqual(['repo', 'read:user']);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://github.com/login/oauth/access_token');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('code')).toBe('code-1');
    expect(body.get('client_id')).toBe('client-id-1');
    expect(body.get('client_secret')).toBe('client-secret-1');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
  });

  it('exchanges a Supabase code with Basic client auth and keeps the refresh token', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ access_token: 'sbp_1', refresh_token: 'sbr_1', expires_in: 3600, token_type: 'bearer' }),
    );
    const tokens = await exchangeCode(
      providerDefinition('supabase'),
      config,
      { code: 'code-2', redirectUri: 'https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/supabase/callback' },
      fetchFn as never,
    );
    expect(tokens.accessToken).toBe('sbp_1');
    expect(tokens.refreshToken).toBe('sbr_1');
    expect(tokens.expiresIn).toBe(3600);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.supabase.com/v1/oauth/token');
    const auth = (init.headers as Record<string, string>).Authorization;
    expect(auth).toBe(`Basic ${Buffer.from('client-id-1:client-secret-1').toString('base64')}`);
    expect(new URLSearchParams(String(init.body)).get('grant_type')).toBe('authorization_code');
  });

  it('fails closed on a provider error body', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ error: 'bad_verification_code' }, { ok: false, status: 401 }),
    );
    await expect(
      exchangeCode(providerDefinition('github'), config, { code: 'bad', redirectUri: REDIRECT }, fetchFn as never),
    ).rejects.toMatchObject({ code: 'CONNECTION_TOKEN_EXCHANGE_FAILED' });
  });
});

describe('refreshTokens', () => {
  it('refreshes a Supabase token with the refresh grant', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ access_token: 'sbp_2', refresh_token: 'sbr_2', expires_in: 3600 }),
    );
    const tokens = await refreshTokens(providerDefinition('supabase'), config, 'sbr_1', fetchFn as never);
    expect(tokens.accessToken).toBe('sbp_2');
    const body = new URLSearchParams(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('sbr_1');
  });
});

describe('resolveIdentity', () => {
  it('reads the GitHub user identity', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ id: 424242, login: 'octocat', name: 'The Octocat' }));
    const identity = await resolveIdentity('github', 'gho_1', fetchFn as never);
    expect(identity).toEqual({ accountId: '424242', login: 'octocat', name: 'The Octocat' });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/user');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gho_1');
  });

  it('reads the first Supabase organization as the account identity', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse([{ id: 'org-uuid-1', name: 'Acme Inc', slug: 'acme-inc' }]),
    );
    const identity = await resolveIdentity('supabase', 'sbp_1', fetchFn as never);
    expect(identity).toEqual({ accountId: 'org-uuid-1', login: 'acme-inc', name: 'Acme Inc' });
  });

  it('fails closed when Supabase reports no organizations', async () => {
    const fetchFn = vi.fn(async () => jsonResponse([]));
    await expect(resolveIdentity('supabase', 'sbp_1', fetchFn as never)).rejects.toMatchObject({
      code: 'CONNECTION_IDENTITY_UNRESOLVED',
    });
  });
});

describe('revokeProviderGrant', () => {
  it('calls the GitHub grant deletion endpoint; Supabase has none and stays local', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}, { status: 204 }));
    await expect(revokeProviderGrant(providerDefinition('github'), config, 'gho_1', fetchFn as never)).resolves.toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/applications/client-id-1/grant');
    expect(init.method).toBe('DELETE');
    await expect(revokeProviderGrant(providerDefinition('supabase'), config, 'sbp_1', fetchFn as never)).resolves.toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('getProviderClientConfig', () => {
  it('fails closed when the platform OAuth app is not configured', async () => {
    await expect(
      getProviderClientConfig('github', async () => undefined),
    ).rejects.toMatchObject({ code: 'CONNECTION_PROVIDER_NOT_CONFIGURED' });
    await expect(
      getProviderClientConfig('github', async (key) => (key.endsWith('CLIENT_ID') ? 'id' : 'secret')),
    ).resolves.toEqual({ clientId: 'id', clientSecret: 'secret' });
  });
});

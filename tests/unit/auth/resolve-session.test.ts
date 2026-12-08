// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const USER = { id: 'learner-1', email: 'learner@example.invalid' } as never;

function expiredTokenError() {
  return new AuthApiError(
    'invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired',
    401,
    'bad_jwt',
  );
}

type AuthResult = { data: { user: unknown; session?: unknown }; error: unknown };

function fakeClient(script: {
  getUser: AuthResult[];
  getSession?: AuthResult;
  refresh?: AuthResult;
}) {
  const calls = { getUser: 0, getSession: 0, refreshSession: 0 };
  const client = {
    auth: {
      getUser: vi.fn(async () => {
        calls.getUser += 1;
        return script.getUser[Math.min(calls.getUser - 1, script.getUser.length - 1)];
      }),
      getSession: vi.fn(async () => {
        calls.getSession += 1;
        return script.getSession ?? { data: { session: null }, error: null };
      }),
      refreshSession: vi.fn(async () => {
        calls.refreshSession += 1;
        return script.refresh ?? { data: { user: null, session: null }, error: null };
      }),
    },
  };
  return { client: client as never, calls };
}

const storedRefreshableSession = {
  data: { session: { access_token: 'expired-token', refresh_token: 'live-refresh-token' } },
  error: null,
};

describe('getVerifiedUser classification', () => {
  it('authenticates a valid session without touching refresh', async () => {
    const { client, calls } = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('authenticated');
    expect(result.user).toBe(USER);
    expect(result.refreshed).toBe(false);
    expect(calls.refreshSession).toBe(0);
    expect(calls.getSession).toBe(0);
  });

  it('recovers an expired access token with one refresh and one retry', async () => {
    const { client, calls } = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: USER }, error: null },
      ],
      getSession: storedRefreshableSession,
      refresh: {
        data: { user: USER, session: { access_token: 'fresh-token', refresh_token: 'rotated' } },
        error: null,
      },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('authenticated');
    expect(result.user).toBe(USER);
    expect(result.refreshed).toBe(true);
    expect(calls.refreshSession).toBe(1);
    expect(calls.getUser).toBe(2);
  });

  it('classifies an expired token with a dead refresh token as session_expired', async () => {
    const { client, calls } = fakeClient({
      getUser: [{ data: { user: null }, error: expiredTokenError() }],
      getSession: storedRefreshableSession,
      refresh: {
        data: { user: null, session: null },
        error: new AuthApiError('Invalid Refresh Token: Refresh Token Not Found', 400, 'refresh_token_not_found'),
      },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('session_expired');
    expect(result.user).toBeNull();
    expect(calls.refreshSession).toBe(1);
    // No getUser retry after a failed refresh.
    expect(calls.getUser).toBe(1);
  });

  it('classifies a still-rejected retry after a successful refresh as session_expired', async () => {
    const { client, calls } = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: null }, error: expiredTokenError() },
      ],
      getSession: storedRefreshableSession,
      refresh: {
        data: { user: USER, session: { access_token: 'fresh-token', refresh_token: 'rotated' } },
        error: null,
      },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('session_expired');
    expect(calls.refreshSession).toBe(1);
    expect(calls.getUser).toBe(2);
  });

  it('classifies no stored session as anonymous and never refreshes', async () => {
    const { client, calls } = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthSessionMissingError() }],
      getSession: { data: { session: null }, error: null },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('anonymous');
    expect(result.user).toBeNull();
    expect(calls.refreshSession).toBe(0);
  });

  it('classifies a stored session without a refresh token as session_expired', async () => {
    const { client, calls } = fakeClient({
      getUser: [{ data: { user: null }, error: expiredTokenError() }],
      getSession: { data: { session: { access_token: 'expired-token' } }, error: null },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('session_expired');
    expect(calls.refreshSession).toBe(0);
  });

  it.each([
    ['provider 503', new AuthApiError('Service unavailable', 503)],
    ['provider 429', new AuthApiError('Too many requests', 429)],
    ['retryable fetch failure', new AuthRetryableFetchError('fetch failed', 0)],
  ])('classifies %s during verification as verification_unavailable', async (_label, error) => {
    const { client, calls } = fakeClient({
      getUser: [{ data: { user: null }, error }],
      getSession: storedRefreshableSession,
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('verification_unavailable');
    expect(result.user).toBeNull();
    expect(calls.refreshSession).toBe(0);
  });

  it('classifies a throttled refresh as verification_unavailable, not expired', async () => {
    const { client } = fakeClient({
      getUser: [{ data: { user: null }, error: expiredTokenError() }],
      getSession: storedRefreshableSession,
      refresh: {
        data: { user: null, session: null },
        error: new AuthRetryableFetchError('refresh throttled', 429),
      },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('verification_unavailable');
  });

  it('classifies a provider failure on the post-refresh retry as verification_unavailable', async () => {
    const { client } = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: null }, error: new AuthApiError('Bad gateway', 502) },
      ],
      getSession: storedRefreshableSession,
      refresh: {
        data: { user: USER, session: { access_token: 'fresh-token', refresh_token: 'rotated' } },
        error: null,
      },
    });
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('verification_unavailable');
  });
});

describe('getVerifiedUser with an unreadable stored cookie', () => {
  // auth-js THROWS (instead of returning an error) when the stored
  // sb-*-auth-token cookie cannot be decoded — e.g. a corrupt base64
  // payload left by an older build. The resolver must classify that
  // instead of throwing back into middleware, where it used to 500
  // every request carrying the cookie, including POST /api/auth/signin.
  function throwingClient(thrown: unknown) {
    return {
      auth: {
        getUser: vi.fn(async () => {
          throw thrown;
        }),
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
        refreshSession: vi.fn(async () => ({ data: { user: null, session: null }, error: null })),
      },
    } as never;
  }

  it('classifies a cookie the storage decoder cannot read as session_expired, without throwing', async () => {
    const client = throwingClient(new Error('Invalid Base64-URL character "@" at position 0'));
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('session_expired');
    expect(result.user).toBeNull();
    expect(result.error).toBeNull();
  });

  it('keeps a thrown retryable AuthError classified as verification_unavailable', async () => {
    const client = throwingClient(new AuthRetryableFetchError('fetch failed', 0));
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('verification_unavailable');
    expect(result.user).toBeNull();
  });

  it('keeps a thrown temporary API error classified as verification_unavailable', async () => {
    const client = throwingClient(new AuthApiError('Service unavailable', 503));
    const result = await getVerifiedUser(client);
    expect(result.status).toBe('verification_unavailable');
  });
});

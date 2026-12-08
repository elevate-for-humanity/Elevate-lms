// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthApiError,
  AuthSessionMissingError,
} from '@supabase/supabase-js';

const state = vi.hoisted(() => ({
  client: null as unknown,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => state.client,
}));

import { requireAuth } from '@/lib/auth/requireAuth';

const USER = { id: 'learner-1', email: 'learner@example.invalid' };

function expiredTokenError() {
  return new AuthApiError('invalid JWT: token is expired', 401, 'bad_jwt');
}

function fakeClient(script: {
  getUser: Array<{ data: { user: unknown }; error: unknown }>;
  getSession?: { data: { session: unknown }; error: unknown };
  refresh?: { data: { user: unknown; session: unknown }; error: unknown };
  profile?: { data: unknown; error: unknown };
}) {
  let getUserCalls = 0;
  return {
    auth: {
      getUser: vi.fn(async () => {
        getUserCalls += 1;
        return script.getUser[Math.min(getUserCalls - 1, script.getUser.length - 1)];
      }),
      getSession: vi.fn(async () => script.getSession ?? { data: { session: null }, error: null }),
      refreshSession: vi.fn(async () => script.refresh ?? { data: { user: null, session: null }, error: null }),
    },
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            script.profile ?? { data: { is_active: true, suspended: false }, error: null },
        }),
      }),
    })),
  };
}

const refreshable = {
  data: { session: { access_token: 'expired-token', refresh_token: 'live-refresh-token' } },
  error: null,
};

beforeEach(() => {
  state.client = null;
});

describe('requireAuth classification passthrough', () => {
  it('authenticates an active profile', async () => {
    state.client = fakeClient({ getUser: [{ data: { user: USER }, error: null }] });
    const result = await requireAuth();
    expect(result.status).toBe('authenticated');
    expect(result.user?.id).toBe('learner-1');
    expect(result.error).toBeNull();
  });

  it('recovers an expired token through the shared resolver', async () => {
    state.client = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: USER }, error: null },
      ],
      getSession: refreshable,
      refresh: { data: { user: USER, session: { access_token: 'fresh' } }, error: null },
    });
    const result = await requireAuth();
    expect(result.status).toBe('authenticated');
    expect(result.user?.id).toBe('learner-1');
  });

  it('maps a disabled account to account_disabled instead of a bare null user', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { is_active: false, suspended: false }, error: null },
    });
    const result = await requireAuth();
    expect(result.status).toBe('account_disabled');
    expect(result.user).toBeNull();
    expect(result.error?.message).toBe('ACCOUNT_DISABLED');
  });

  it('maps a suspended account to account_disabled', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { is_active: true, suspended: true }, error: null },
    });
    const result = await requireAuth();
    expect(result.status).toBe('account_disabled');
  });

  it('maps a profile lookup error to profile_unavailable', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: null, error: { message: 'database unavailable' } },
    });
    const result = await requireAuth();
    expect(result.status).toBe('profile_unavailable');
    expect(result.user).toBeNull();
  });

  it('maps a provider outage to verification_unavailable', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthApiError('Service unavailable', 503) }],
    });
    const result = await requireAuth();
    expect(result.status).toBe('verification_unavailable');
    expect(result.user).toBeNull();
    expect(result.error?.message).toBe('AUTH_VERIFICATION_UNAVAILABLE');
  });

  it('maps a dead refresh token to session_expired', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: expiredTokenError() }],
      getSession: refreshable,
      refresh: {
        data: { user: null, session: null },
        error: new AuthApiError('Invalid Refresh Token: Refresh Token Not Found', 400),
      },
    });
    const result = await requireAuth();
    expect(result.status).toBe('session_expired');
    expect(result.user).toBeNull();
  });

  it('maps a missing session to anonymous', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthSessionMissingError() }],
      getSession: { data: { session: null }, error: null },
    });
    const result = await requireAuth();
    expect(result.status).toBe('anonymous');
    expect(result.user).toBeNull();
  });
});

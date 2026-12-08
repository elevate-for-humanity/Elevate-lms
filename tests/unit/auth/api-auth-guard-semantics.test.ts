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

import { apiAuthGuard, apiRequireAdmin } from '@/lib/admin/guards';

const USER = { id: 'admin-1', email: 'admin@example.invalid' };

function expiredTokenError() {
  return new AuthApiError('invalid JWT: token is expired', 401, 'bad_jwt');
}

function queryResult(result: { data: unknown; error: unknown }) {
  return {
    maybeSingle: async () => result,
    then: (resolve: (value: unknown) => void, reject: (reason?: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  };
}

function fakeClient(script: {
  getUser: Array<{ data: { user: unknown }; error: unknown }>;
  getSession?: { data: { session: unknown }; error: unknown };
  refresh?: { data: { user: unknown; session: unknown }; error: unknown };
  profile?: { data: unknown; error: unknown };
  roles?: { data: unknown; error: unknown };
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
    from: vi.fn((table: string) => ({
      select: () => ({
        eq: () =>
          queryResult(
            table === 'profiles'
              ? script.profile ?? {
                  data: { role: 'admin', is_active: true, suspended: false },
                  error: null,
                }
              : script.roles ?? { data: [{ roles: { name: 'staff' } }], error: null },
          ),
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

describe('apiAuthGuard session classification', () => {
  it('authenticates a valid session and resolves profile + secondary roles', async () => {
    state.client = fakeClient({ getUser: [{ data: { user: USER }, error: null }] });
    const result = await apiAuthGuard();
    expect(result.error).toBeUndefined();
    expect(result.id).toBe('admin-1');
    expect(result.userId).toBe('admin-1');
    expect(result.user).toEqual({ id: 'admin-1', email: 'admin@example.invalid' });
    expect(result.role).toBe('admin');
    expect(result.effectiveRoles).toEqual(expect.arrayContaining(['admin', 'staff']));
  });

  it('recovers an expired access token through the shared resolver refresh', async () => {
    state.client = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: USER }, error: null },
      ],
      getSession: refreshable,
      refresh: { data: { user: USER, session: { access_token: 'fresh' } }, error: null },
    });
    const result = await apiAuthGuard();
    expect(result.error).toBeUndefined();
    expect(result.id).toBe('admin-1');
    expect(result.role).toBe('admin');
  });

  it('answers a provider outage with the retryable 503 instead of a 401', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthApiError('Service unavailable', 503) }],
    });
    const result = await apiAuthGuard();
    expect(result.error?.status).toBe(503);
    expect(result.id).toBe('');
  });

  it('answers a missing session with 401', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthSessionMissingError() }],
      getSession: { data: { session: null }, error: null },
    });
    const result = await apiAuthGuard();
    expect(result.error?.status).toBe(401);
    expect(result.id).toBe('');
  });

  it('answers a dead refresh token with 401', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: expiredTokenError() }],
      getSession: refreshable,
      refresh: {
        data: { user: null, session: null },
        error: new AuthApiError('Invalid Refresh Token: Refresh Token Not Found', 400),
      },
    });
    const result = await apiAuthGuard();
    expect(result.error?.status).toBe(401);
    expect(result.id).toBe('');
  });

  it('keeps the profile contract: inactive profile is a 401 with an empty identity', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { role: 'admin', is_active: false, suspended: false }, error: null },
    });
    const result = await apiAuthGuard();
    expect(result.error?.status).toBe(401);
    expect(result.id).toBe('');
  });

  it('keeps the profile contract: a profile lookup error is a 500 carrying the user id', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: null, error: { message: 'database unavailable' } },
    });
    const result = await apiAuthGuard();
    expect(result.error?.status).toBe(500);
    expect(result.id).toBe('admin-1');
  });

  it('flows through apiRequireAdmin: refreshed admin passes, learner role is forbidden', async () => {
    state.client = fakeClient({
      getUser: [
        { data: { user: null }, error: expiredTokenError() },
        { data: { user: USER }, error: null },
      ],
      getSession: refreshable,
      refresh: { data: { user: USER, session: { access_token: 'fresh' } }, error: null },
    });
    const allowed = await apiRequireAdmin();
    expect(allowed.error).toBeUndefined();
    expect(allowed.id).toBe('admin-1');

    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { role: 'student', is_active: true, suspended: false }, error: null },
      roles: { data: [], error: null },
    });
    const denied = await apiRequireAdmin();
    expect(denied.error?.status).toBe(403);
  });
});

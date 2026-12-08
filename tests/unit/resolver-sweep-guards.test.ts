// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError, AuthSessionMissingError } from '@supabase/supabase-js';

// Regression coverage for the resolver sweep's three most-called
// shared helpers: lib/auth-guard's requireAuthAPI, lib/authGuards'
// authGuard family (via loadEffectiveAuth), and lib/api's
// requireAdminRole. Each used to resolve its session with a bare
// supabase.auth.getUser(); these tests pin the converted contract —
// refresh recovery, a distinct outage outcome, and the historical
// denial for a genuinely signed-out caller.

const USER = {
  id: 'user-1',
  email: 'admin@example.com',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
  app_metadata: {},
  user_metadata: {},
};

const state = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  from: vi.fn(),
}));

function profileChain() {
  return {
    select: () => ({
      eq: () => {
        const chain: any = {
          maybeSingle: async () => ({
            data: { id: USER.id, role: 'admin', is_active: true, suspended: false },
            error: null,
          }),
        };
        chain.then = (resolve: any) => resolve({ data: [], error: null });
        return chain;
      },
    }),
  };
}

function fakeClient() {
  return {
    auth: {
      getUser: state.getUser,
      getSession: state.getSession,
      refreshSession: state.refreshSession,
    },
    from: state.from,
  };
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient() }));
vi.mock('@/lib/auth', () => ({ createServerSupabaseClient: async () => fakeClient() }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({ from: state.from }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));

import { requireAuthAPI } from '@/lib/auth-guard';
import { authGuard } from '@/lib/authGuards';
import { requireAdminRole } from '@/lib/api/requireAdminRole';

function expiredButRecoverable() {
  state.getUser
    .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError('JWT expired', 401) })
    .mockResolvedValue({ data: { user: USER }, error: null });
  state.getSession.mockResolvedValue({
    data: { session: { refresh_token: 'rt-1', user: USER, access_token: 'fresh' } },
    error: null,
  });
  state.refreshSession.mockResolvedValue({ data: { session: { access_token: 'fresh' } }, error: null });
}

function outage() {
  state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError('upstream down', 503) });
  state.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

function anonymous() {
  state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
  state.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

beforeEach(() => {
  state.getUser.mockReset();
  state.getSession.mockReset();
  state.refreshSession.mockReset();
  state.from.mockReset();
  state.from.mockImplementation(() => profileChain());
});

describe('requireAuthAPI (lib/auth-guard)', () => {
  it('authenticates an expired-but-refreshable session instead of answering 401', async () => {
    expiredButRecoverable();
    const result: any = await requireAuthAPI();
    expect(result).not.toBeInstanceOf(Response);
    expect(result.user.id).toBe(USER.id);
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('answers 503 AUTH_PROVIDER_UNAVAILABLE during a verification outage', async () => {
    outage();
    const result: any = await requireAuthAPI();
    expect(result).toBeInstanceOf(Response);
    expect(result.status).toBe(503);
    expect(result.headers.get('Retry-After')).toBe('30');
    expect((await result.clone().json()).error).toBe('AUTH_PROVIDER_UNAVAILABLE');
  });

  it('keeps the historical 401 for a genuinely signed-out caller', async () => {
    anonymous();
    const result: any = await requireAuthAPI();
    expect(result).toBeInstanceOf(Response);
    expect(result.status).toBe(401);
  });
});

describe('authGuard (lib/authGuards via loadEffectiveAuth)', () => {
  it('authenticates an expired-but-refreshable session instead of redirecting to /login', async () => {
    expiredButRecoverable();
    const result = await authGuard();
    expect(result.isAuthenticated).toBe(true);
    expect(result.user?.id).toBe(USER.id);
    expect(result.role).toBe('admin');
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('throws AUTH_VERIFICATION_UNAVAILABLE during an outage instead of masquerading as signed out', async () => {
    outage();
    await expect(authGuard()).rejects.toThrow('AUTH_VERIFICATION_UNAVAILABLE');
  });

  it('keeps the historical /login redirect for a genuinely signed-out caller', async () => {
    anonymous();
    await expect(authGuard()).rejects.toThrow('REDIRECT:/login');
  });
});

describe('requireAdminRole (lib/api)', () => {
  it('authorizes an expired-but-refreshable admin session (returns null)', async () => {
    expiredButRecoverable();
    const result = await requireAdminRole();
    expect(result).toBeNull();
    expect(state.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('answers 503 AUTH_PROVIDER_UNAVAILABLE during a verification outage', async () => {
    outage();
    const result: any = await requireAdminRole();
    expect(result).toBeInstanceOf(Response);
    expect(result.status).toBe(503);
    expect((await result.clone().json()).error).toBe('AUTH_PROVIDER_UNAVAILABLE');
  });

  it('keeps the historical 401 for a genuinely signed-out caller', async () => {
    anonymous();
    const result: any = await requireAdminRole();
    expect(result).toBeInstanceOf(Response);
    expect(result.status).toBe(401);
  });
});

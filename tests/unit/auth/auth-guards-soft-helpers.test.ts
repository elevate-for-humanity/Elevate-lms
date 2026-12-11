// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError, AuthSessionMissingError } from '@supabase/supabase-js';

// Fix-2 regression coverage: lib/authGuards' soft helpers
// (optionalAuth / getUserRole / hasPermission) must degrade to their
// historical defaults during a session-verification outage instead of
// throwing AUTH_VERIFICATION_UNAVAILABLE. Before the resolver sweep,
// loadEffectiveAuth resolved a failed getUser() to the anonymous shape,
// so these helpers answered null / null / false; the sweep's conversion
// made the shared loader throw, and the soft helpers inherited the
// throw. The strict guards in the same file (authGuard family) keep
// throwing so their callers still surface the outage.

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
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));

import { authGuard, getUserRole, hasPermission, optionalAuth } from '@/lib/authGuards';

function outage() {
  state.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthApiError('upstream down', 503),
  });
  state.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

function anonymous() {
  state.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthSessionMissingError(),
  });
  state.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

function signedIn() {
  state.getUser.mockResolvedValue({ data: { user: USER }, error: null });
  state.getSession.mockResolvedValue({
    data: { session: { refresh_token: 'rt-1', user: USER, access_token: 'fresh' } },
    error: null,
  });
}

beforeEach(() => {
  state.getUser.mockReset();
  state.getSession.mockReset();
  state.refreshSession.mockReset();
  state.from.mockReset();
  state.from.mockImplementation(() => profileChain());
});

describe('soft helpers during a verification outage', () => {
  it('optionalAuth returns null instead of throwing', async () => {
    outage();
    await expect(optionalAuth()).resolves.toBeNull();
  });

  it('getUserRole returns null instead of throwing', async () => {
    outage();
    await expect(getUserRole()).resolves.toBeNull();
  });

  it('hasPermission returns false instead of throwing', async () => {
    outage();
    await expect(hasPermission('manage_programs')).resolves.toBe(false);
  });

  it('the strict authGuard still throws AUTH_VERIFICATION_UNAVAILABLE', async () => {
    outage();
    await expect(authGuard()).rejects.toThrow('AUTH_VERIFICATION_UNAVAILABLE');
  });
});

describe('soft helpers keep their normal behavior', () => {
  it('signed-out caller gets the same defaults (no throw)', async () => {
    anonymous();
    await expect(optionalAuth()).resolves.toBeNull();
    await expect(getUserRole()).resolves.toBeNull();
    await expect(hasPermission('manage_programs')).resolves.toBe(false);
  });

  it('signed-in admin resolves user, role, and permission', async () => {
    signedIn();
    await expect(optionalAuth()).resolves.toMatchObject({ id: USER.id });
    await expect(getUserRole()).resolves.toBe('admin');
    await expect(hasPermission('manage_programs')).resolves.toBe(true);
    await expect(hasPermission('not_a_permission')).resolves.toBe(false);
  });
});

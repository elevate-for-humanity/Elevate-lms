// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthApiError,
  AuthSessionMissingError,
} from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  client: null as unknown,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => state.client,
}));

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/withAuth';

const USER = { id: 'learner-1', email: 'learner@example.invalid' };

function fakeClient(script: {
  getUser: Array<{ data: { user: unknown }; error: unknown }>;
  getSession?: { data: { session: unknown }; error: unknown };
  profile?: { data: unknown; error: unknown };
}) {
  return {
    auth: {
      getUser: vi.fn(async () => script.getUser[0]),
      getSession: vi.fn(async () => script.getSession ?? { data: { session: null }, error: null }),
      refreshSession: vi.fn(async () => ({ data: { user: null, session: null }, error: null })),
    },
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => script.profile ?? { data: { role: 'admin' }, error: null },
        }),
      }),
    })),
  };
}

const handler = withAuth(async () => NextResponse.json({ ok: true }));
const request = {} as NextRequest;

beforeEach(() => {
  state.client = null;
});

describe('withAuth error semantics', () => {
  it('answers 401 for an anonymous request', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthSessionMissingError() }],
    });
    const response = await handler(request);
    expect(response.status).toBe(401);
  });

  it('answers 503 when verification is temporarily unavailable', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: null }, error: new AuthApiError('Service unavailable', 503) }],
    });
    const response = await handler(request);
    expect(response.status).toBe(503);
  });

  it('answers 403 (not 401) when a verified user has no profile row', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: null, error: null },
    });
    const response = await handler(request);
    expect(response.status).toBe(403);
  });

  it('answers 503 (not 401) when the profile lookup itself fails', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: null, error: { message: 'database unavailable' } },
    });
    const response = await handler(request);
    expect(response.status).toBe(503);
  });

  it('still answers 403 when a verified user lacks the required role', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { role: 'student' }, error: null },
    });
    const response = await handler(request);
    expect(response.status).toBe(403);
  });

  it('runs the handler for a verified user with an allowed role', async () => {
    state.client = fakeClient({
      getUser: [{ data: { user: USER }, error: null }],
      profile: { data: { role: 'admin' }, error: null },
    });
    const response = await handler(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });
});

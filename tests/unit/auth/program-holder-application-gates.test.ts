// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError, AuthSessionMissingError } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

// Fix-1 regression coverage for the program-holder application
// decision routes.
// - Admin deny decides through its own getVerifiedUser-based actor
//   check: 401 signed out, 403 wrong role, 503 verification outage —
//   and in every rejection the application update is never attempted.
// - Admin approve decides through apiRequireRoles (lib/admin/guards):
//   a guard error is returned untouched and the service-role client is
//   never created, so no mutation can be attempted; an authorized
//   actor proceeds into the route's normal behavior.
// - The public Marketing PATCH on the same table used to apply an
//   arbitrary-body update with no gate at all (RLS on the session
//   client was the only barrier). Like the Marketing approve/deny
//   tombstones beside it, the mutation is now closed (410) and the
//   database is never touched.

const ADMIN_USER = {
  id: 'admin-1',
  email: 'admin@example.com',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
  app_metadata: {},
  user_metadata: {},
};

const authState = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
}));

const dbState = vi.hoisted(() => ({
  profile: null as any,
  application: null as any,
  updates: [] as Array<{ table: string; payload: any }>,
  requireAdminClient: vi.fn(),
  apiRequireRoles: vi.fn(),
  marketingUpdates: [] as Array<any>,
}));

function fakeAuthClient() {
  return {
    auth: {
      getUser: authState.getUser,
      getSession: authState.getSession,
      refreshSession: authState.refreshSession,
    },
  };
}

function fakeAdminDb() {
  return {
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: dbState.profile, error: null }),
            }),
          }),
        };
      }
      if (table === 'program_holder_applications') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: dbState.application, error: null }),
            }),
          }),
          update: (payload: any) => {
            dbState.updates.push({ table, payload });
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      // email_logs / staff_notifications inserts resolve cleanly.
      return {
        insert: (row: any) => {
          dbState.updates.push({ table: `${table}:insert`, payload: row });
          return Promise.resolve({ error: null });
        },
      };
    },
  };
}

function fakeMarketingClient() {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    single: async () => ({ data: { id: 'app-1' }, error: null }),
    maybeSingle: async () => ({ data: { id: 'app-1' }, error: null }),
    update: (payload: any) => {
      dbState.marketingUpdates.push(payload);
      return chain;
    },
  };
  chain.then = (resolve: any) => resolve({ data: { id: 'app-1' }, error: null });
  return { from: () => chain };
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ ...fakeAuthClient(), ...fakeMarketingClient() }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: (...args: any[]) => dbState.requireAdminClient(...args),
}));
vi.mock('@/lib/admin/guards', () => ({
  apiRequireRoles: (...args: any[]) => dbState.apiRequireRoles(...args),
}));
vi.mock('@/lib/email/sendgrid', () => ({
  sendEmail: async () => ({ success: true }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/integrations/quickbooks-program-holder-contractor', () => ({
  ensureProgramHolderQuickBooksContractor: async () => ({ linked: false }),
}));

import { POST as denyPOST } from '@/apps/admin/app/api/program-holder/applications/[id]/deny/route';
import { POST as approvePOST } from '@/apps/admin/app/api/program-holder/applications/[id]/approve/route';
import { PATCH as marketingPATCH } from '@/apps/marketing/app/api/program-holder/applications/[id]/route';

function anonymous() {
  authState.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthSessionMissingError(),
  });
  authState.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

function outage() {
  authState.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthApiError('upstream down', 503),
  });
  authState.getSession.mockResolvedValue({ data: { session: null }, error: null });
}

function signedIn() {
  authState.getUser.mockResolvedValue({ data: { user: ADMIN_USER }, error: null });
  authState.getSession.mockResolvedValue({
    data: { session: { refresh_token: 'rt-1', user: ADMIN_USER, access_token: 'fresh' } },
    error: null,
  });
}

function denyRequest() {
  return new NextRequest('http://localhost/api/program-holder/applications/app-1/deny', {
    method: 'POST',
    body: JSON.stringify({ reason: 'Incomplete documentation' }),
    headers: { 'content-type': 'application/json' },
  });
}

function applicationUpdates() {
  return dbState.updates.filter((u) => u.table === 'program_holder_applications');
}

beforeEach(() => {
  authState.getUser.mockReset();
  authState.getSession.mockReset();
  authState.refreshSession.mockReset();
  dbState.profile = null;
  dbState.application = {
    id: 'app-1',
    organization_name: 'Example Org',
    contact_name: 'Pat Example',
    email: 'pat@example.com',
    status: 'pending',
    data: {},
  };
  dbState.updates = [];
  dbState.marketingUpdates = [];
  dbState.requireAdminClient.mockReset();
  dbState.requireAdminClient.mockImplementation(async () => fakeAdminDb());
  dbState.apiRequireRoles.mockReset();
});

describe('admin deny route gate', () => {
  it('answers 401 for a signed-out caller and never attempts the update', async () => {
    anonymous();
    const res = await denyPOST(denyRequest(), { params: Promise.resolve({ id: 'app-1' }) });
    expect(res.status).toBe(401);
    expect(applicationUpdates()).toHaveLength(0);
  });

  it('answers 503 during a verification outage and never attempts the update', async () => {
    outage();
    const res = await denyPOST(denyRequest(), { params: Promise.resolve({ id: 'app-1' }) });
    expect(res.status).toBe(503);
    expect((await res.clone().json()).error).toBe('AUTH_PROVIDER_UNAVAILABLE');
    expect(res.headers.get('Retry-After')).toBe('30');
    expect(applicationUpdates()).toHaveLength(0);
  });

  it('answers 403 for a signed-in caller without an admin role and never attempts the update', async () => {
    signedIn();
    dbState.profile = { id: ADMIN_USER.id, role: 'student' };
    const res = await denyPOST(denyRequest(), { params: Promise.resolve({ id: 'app-1' }) });
    expect(res.status).toBe(403);
    expect(applicationUpdates()).toHaveLength(0);
  });

  it('lets an authorized admin deny exactly as before', async () => {
    signedIn();
    dbState.profile = { id: ADMIN_USER.id, role: 'admin' };
    const res = await denyPOST(denyRequest(), { params: Promise.resolve({ id: 'app-1' }) });
    expect(res.status).toBe(200);
    const body = await res.clone().json();
    expect(body).toMatchObject({ success: true, applicationId: 'app-1', status: 'rejected' });
    const updates = applicationUpdates();
    expect(updates).toHaveLength(1);
    expect(updates[0].payload.status).toBe('rejected');
    expect(updates[0].payload.data.rejected_by).toBe(ADMIN_USER.id);
  });
});

describe('admin approve route gate', () => {
  it.each([
    ['401', 401],
    ['403', 403],
    ['503', 503],
  ])(
    'returns the guard %s untouched and never creates the service-role client',
    async (_label, status) => {
      dbState.apiRequireRoles.mockResolvedValue({
        error: NextResponse.json({ error: 'denied' }, { status }),
      });
      const res = await approvePOST(
        new NextRequest('http://localhost/api/program-holder/applications/app-1/approve', {
          method: 'POST',
        }),
        { params: Promise.resolve({ id: 'app-1' }) },
      );
      expect(res.status).toBe(status);
      expect(dbState.requireAdminClient).not.toHaveBeenCalled();
    },
  );

  it('proceeds past the gate for an authorized actor (normal 404 for a missing application)', async () => {
    dbState.apiRequireRoles.mockResolvedValue({
      id: ADMIN_USER.id,
      email: ADMIN_USER.email,
      error: undefined,
    });
    dbState.application = null;
    const res = await approvePOST(
      new NextRequest('http://localhost/api/program-holder/applications/missing/approve', {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: 'missing' }) },
    );
    expect(res.status).toBe(404);
    expect((await res.clone().json()).error).toBe('Application not found.');
    expect(dbState.requireAdminClient).toHaveBeenCalled();
  });
});

describe('marketing application PATCH (public mutation surface)', () => {
  it('is closed like the neighboring review tombstones and never touches the database', async () => {
    const res = await marketingPATCH(
      new NextRequest('http://localhost/api/program-holder/applications/app-1', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ id: 'app-1' }) },
    );
    expect(res.status).toBe(410);
    expect((await res.clone().json()).error).toContain('authenticated Admin portal');
    expect(dbState.marketingUpdates).toHaveLength(0);
  });
});

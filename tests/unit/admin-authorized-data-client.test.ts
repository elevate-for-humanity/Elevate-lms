import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResult } from '@/lib/auth/require-role';

const clients = vi.hoisted(() => ({
  admin: { kind: 'service' },
  session: { kind: 'session' },
  requireAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: clients.requireAdminClient }));
vi.mock('@/lib/supabase/server', () => ({ createClient: clients.createClient }));

import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

function auth(roles: AuthResult['effectiveRoles'], profileRole = roles[0]): AuthResult {
  return { user: { id: 'authorized-user' }, profile: { id: 'authorized-user', role: profileRole }, effectiveRoles: roles };
}

beforeEach(() => {
  vi.clearAllMocks();
  clients.requireAdminClient.mockResolvedValue(clients.admin);
  clients.createClient.mockResolvedValue(clients.session);
});

describe('authorized Admin data access', () => {
  it.each(['admin', 'super_admin'] as const)('uses global server access only for validated %s authority', async (role) => {
    expect(await getAuthorizedAdminDataClient(auth([role]))).toBe(clients.admin);
    expect(clients.createClient).not.toHaveBeenCalled();
  });

  it.each(['staff', 'org_admin', 'instructor', 'host_shop', 'student'] as const)('preserves %s session/RLS scope', async (role) => {
    expect(await getAuthorizedAdminDataClient(auth([role]))).toBe(clients.session);
    expect(clients.requireAdminClient).not.toHaveBeenCalled();
  });

  it('does not elevate a stale profile admin label over effective scope', async () => {
    expect(await getAuthorizedAdminDataClient(auth(['host_shop'], 'admin'))).toBe(clients.session);
    expect(clients.requireAdminClient).not.toHaveBeenCalled();
  });

  it('fails closed without an authenticated authorization context', async () => {
    await expect(getAuthorizedAdminDataClient({ ...auth(['admin']), user: { id: '' } })).rejects.toThrow('AUTHORIZED_ADMIN_DATA_CONTEXT_REQUIRED');
    await expect(getAuthorizedAdminDataClient(auth([]))).rejects.toThrow('AUTHORIZED_ADMIN_DATA_CONTEXT_REQUIRED');
    expect(clients.requireAdminClient).not.toHaveBeenCalled();
    expect(clients.createClient).not.toHaveBeenCalled();
  });

  it('does not fall back to a misleading session result when server access fails', async () => {
    clients.requireAdminClient.mockRejectedValueOnce(new Error('server unavailable'));
    await expect(getAuthorizedAdminDataClient(auth(['admin']))).rejects.toThrow('server unavailable');
    expect(clients.createClient).not.toHaveBeenCalled();
  });
});

describe('operational report evidence', () => {
  it('allows a genuinely successful empty result', async () => {
    const { assertAdminDataAvailable } = await import('@/lib/admin/authorized-data-client');
    expect(() => assertAdminDataAvailable([{ data: [], error: null } as { error: unknown }], 'Report')).not.toThrow();
  });
  it('rejects denied/missing query results instead of certifying a zero', async () => {
    const { assertAdminDataAvailable } = await import('@/lib/admin/authorized-data-client');
    expect(() => assertAdminDataAvailable([{ error: { code: '42501' } }], 'Report')).toThrow('Report is unavailable');
    expect(() => assertAdminDataAvailable([undefined], 'Report')).toThrow('Report is unavailable');
  });
});

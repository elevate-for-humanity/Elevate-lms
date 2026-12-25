// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ save: vi.fn(), rpc: vi.fn(), from: vi.fn(), tables: [] as string[] }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireRoles: async () => ({ id: 'owner-admin' }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock('@/lib/secrets', () => ({ refreshSecrets: async () => {} }));
vi.mock('@/lib/google/runtime-configuration', () => ({
  saveGoogleRuntimeConfiguration: mocks.save,
  validateRuntimeEntries: vi.fn(),
  GoogleConfigurationError: class extends Error {},
}));

import { POST } from '@/apps/admin/app/api/admin/env-vars/route';

const pair = [
  { key: 'SUPABASE_OAUTH_CLIENT_ID', value: 'fixture-supabase-client-id' },
  { key: 'SUPABASE_OAUTH_CLIENT_SECRET', value: 'fixture-supabase-client-secret' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tables = [];
  mocks.save.mockImplementation(async (component: string) => ({ component, revision: 'verified' }));
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.from.mockImplementation((table: string) => {
    mocks.tables.push(table);
    return { upsert: async () => ({ error: null }), insert: async () => ({ error: null }) };
  });
});

it('stores BOTH halves of the Supabase OAuth pair in the encrypted platform_secrets vault', async () => {
  const response = await POST(new NextRequest('https://admin.elevateforhumanity.org/api/admin/env-vars', {
    method: 'POST',
    body: JSON.stringify({ entries: pair }),
  }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.saved).toBe(2);
  expect(body.encrypted).toBe(2);
  // The connection flow reads the pair through lib/secrets from
  // platform_secrets (scope 'runtime'); the client ID must not fall into
  // plaintext platform_settings just because it matches no secret pattern.
  expect(mocks.rpc).toHaveBeenCalledWith('set_platform_secret', expect.objectContaining({ p_key: 'SUPABASE_OAUTH_CLIENT_ID' }));
  expect(mocks.rpc).toHaveBeenCalledWith('set_platform_secret', expect.objectContaining({ p_key: 'SUPABASE_OAUTH_CLIENT_SECRET' }));
  expect(mocks.tables).not.toContain('platform_settings');
  expect(JSON.stringify(body)).not.toContain('fixture-supabase-client-secret');
});

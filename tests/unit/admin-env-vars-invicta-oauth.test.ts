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

const keys = [
  { key: 'INVICTA_GITHUB_OAUTH_CLIENT_ID', value: 'fixture-invicta-github-client-id' },
  { key: 'INVICTA_GITHUB_OAUTH_CLIENT_SECRET', value: 'fixture-invicta-github-client-secret' },
  { key: 'INVICTA_SUPABASE_OAUTH_CLIENT_ID', value: 'fixture-invicta-supabase-client-id' },
  { key: 'INVICTA_SUPABASE_OAUTH_CLIENT_SECRET', value: 'fixture-invicta-supabase-client-secret' },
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

it('stores ALL FOUR customer-surface OAuth keys in the encrypted platform_secrets vault', async () => {
  const response = await POST(new NextRequest('https://admin.elevateforhumanity.org/api/admin/env-vars', {
    method: 'POST',
    body: JSON.stringify({ entries: keys }),
  }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.saved).toBe(4);
  expect(body.encrypted).toBe(4);
  // The customer connect flows read these pairs through lib/secrets from
  // platform_secrets (scope 'runtime'); neither half of either pair may
  // fall into plaintext platform_settings — the *_CLIENT_ID halves match
  // no generic secret pattern and are covered by the explicit
  // _OAUTH_CLIENT_(ID|SECRET) classification.
  for (const { key } of keys) {
    expect(mocks.rpc).toHaveBeenCalledWith('set_platform_secret', expect.objectContaining({ p_key: key }));
  }
  expect(mocks.tables).not.toContain('platform_settings');
  expect(JSON.stringify(body)).not.toContain('fixture-invicta-github-client-secret');
  expect(JSON.stringify(body)).not.toContain('fixture-invicta-supabase-client-secret');
});

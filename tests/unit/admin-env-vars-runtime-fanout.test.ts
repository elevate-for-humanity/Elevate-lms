// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ save: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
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

const verifier = [{ key: 'QB_WEBHOOK_VERIFIER_TOKEN', value: 'fixture-verifier-token' }];

function request(entries: unknown) {
  return new NextRequest('https://admin.elevateforhumanity.org/api/admin/env-vars', {
    method: 'POST',
    body: JSON.stringify({ entries }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockImplementation(async (component: string) => ({ component, revision: 'verified' }));
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.from.mockReturnValue({
    upsert: async () => ({ error: null }),
    insert: async () => ({ error: null }),
  });
});

it('provisions the QuickBooks webhook verifier on every service whose policy lists it', async () => {
  const response = await POST(request(verifier));
  expect(response.status).toBe(200);
  // The verifier is consumed by the marketing/store health and webhook
  // routes, so Admin-only provisioning (the previous behavior) could never
  // configure it. The policy lists the key for all four components.
  for (const component of ['admin', 'lms', 'marketing', 'store']) {
    expect(mocks.save).toHaveBeenCalledWith(component, verifier);
  }
  expect(mocks.save).toHaveBeenCalledTimes(4);
  const body = await response.json();
  expect(body.configurationVerified).toBe(true);
  expect(JSON.stringify(body)).not.toContain('fixture-verifier-token');
});

it('reports a per-service sync failure instead of claiming verification', async () => {
  mocks.save.mockImplementation(async (component: string) => {
    if (component === 'store') throw new Error('boom');
    return { component, revision: 'verified' };
  });
  const response = await POST(request(verifier));
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.settingsSaved).toBe(true);
  expect(body.configurationVerified).toBe(false);
  expect(body.failedServices).toEqual([{ component: 'store', error: 'Google runtime synchronization failed' }]);
  expect(body.verifiedServices.map((s: { component: string }) => s.component)).toEqual(['admin', 'lms', 'marketing']);
});

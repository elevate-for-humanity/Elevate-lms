import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/health/service-health', () => ({ getRuntimeReadiness: () => ({ commit: 'a'.repeat(40), revision: 'admin-fixture' }) }));
import { probeRetiredProviderReadiness } from '@/lib/devstudio/paris-retired-provider-readiness';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('Retired provider must not be called'); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(['', 'private-fixture-key'])('reports retirement without reading credential %j or making a provider request', async key => {
  vi.stubEnv('OPENHANDS_API_KEY', key);
  const result = await probeRetiredProviderReadiness();
  expect(result).toMatchObject({ diagnosticVersion: 2, provider: 'openhands', status: 'retired',
    retired: true, verified: false, credentialRead: false, providerRequestMade: false,
    readOnly: true, agentStarted: false, writeAuthority: 'not_exercised', engineeringProvider: 'elevate-owned',
    commit: 'a'.repeat(40), revision: 'admin-fixture' });
  expect(fetch).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toContain('private-fixture-key');
  expect(result).not.toHaveProperty('httpStatus');
  expect(result).not.toHaveProperty('apiKeyResolved');
});

it.each(['google-secret-manager', 'legacy'])('retirement cannot be reenabled by %s configuration', async source => {
  vi.stubEnv('ELEVATE_RUNTIME_CONFIG_PROVIDER', source);
  vi.stubEnv('PARIS_REPAIR_ENGINE', 'openhands');
  expect(await probeRetiredProviderReadiness()).toMatchObject({ retired: true, verified: false,
    credentialRead: false, providerRequestMade: false });
  expect(fetch).not.toHaveBeenCalled();
});

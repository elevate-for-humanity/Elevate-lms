import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  owned: true,
  authError: null as Response | null,
  rateError: null as Response | null,
  secrets: vi.fn(),
  db: vi.fn(),
}));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: async () => ({ error: h.authError }) }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireRoles: async () => ({ error: h.authError, id: 'owner' }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => h.rateError }));
vi.mock('@/lib/secrets', () => ({ getDecryptedPlatformSecret: h.secrets, getSecret: h.secrets }));
vi.mock('@/lib/ai/provider-runtime', () => ({
  readAIHealthSecrets: async () => ({}),
  resolveAIRuntimeState: async () => ({ providers: { groq: true }, elevate: h.owned,
    anyConfigured: true, ownedModel: { verified: h.owned, status: h.owned ? 'reachable' : 'model_unavailable' } }),
  probeCloudflareWorkersAI: async () => ({ reachable: true, configured: true, detail: 'fixture' }),
}));
vi.mock('@/lib/devstudio/github-token', () => ({ getGitHubToken: async () => 'fixture-token' }));
vi.mock('@/lib/gcp/dispatch-production-workflow', () => ({ isGoogleDeploymentConfigured: async () => true }));
vi.mock('@/lib/google/runtime', () => ({ getGoogleServices: () => [{ label: 'Admin' }],
  getGoogleService: async () => ({ healthy: true, commit: 'a'.repeat(40) }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: h.db }));
vi.mock('@/lib/health/service-health', () => ({ getRuntimeReadiness: () => ({ commit: 'a'.repeat(40), revision: 'admin-fixture' }) }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_: string, handler: unknown) => handler }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api/safe-error', () => ({ safeError: (error: string, status: number) => Response.json({ error }, { status }),
  safeInternalError: () => Response.json({ error: 'internal' }, { status: 500 }) }));

import { GET as health } from '@/apps/admin/app/api/admin/dev-studio/system-health/route';
import { GET as smoke } from '@/apps/admin/app/api/admin/dev-studio/smoke-test/route';
import { PATCH as testSecret } from '@/apps/admin/app/api/admin/platform-secrets/route';

beforeEach(() => {
  h.owned = true; h.authError = null; h.rateError = null;
  h.secrets.mockReset().mockImplementation(async (key: string) => key === 'OPENHANDS_API_KEY' ? null :
    key === 'STUDIO_BROWSER_URL' ? 'https://studio.fixture' : 'fixture-secret');
  h.db.mockReset().mockResolvedValue({
    from: () => ({ select: async () => ({ count: 3, error: null }) }),
    storage: { listBuckets: async () => ({ data: [], error: null }) },
  });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ object: { sha: 'a'.repeat(40) } })));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const request = () => new Request('https://admin.fixture/api/admin/dev-studio/system-health') as never;

it.each(['', 'obsolete-private-key'])('current health ignores retired credential %j and identifies the owned engine', async key => {
  vi.stubEnv('OPENHANDS_API_KEY', key);
  const body = await (await health(request())).json();
  expect(body.ok).toBe(true);
  expect(body.meta).toMatchObject({ engineeringProvider: 'elevate-owned', retiredProviders: ['openhands'] });
  expect(body.checks.some((check: { name: string }) => /openhands/i.test(check.name))).toBe(false);
  expect(h.secrets).not.toHaveBeenCalledWith('OPENHANDS_API_KEY');
  expect(JSON.stringify(body)).not.toContain('obsolete-private-key');
});

it('retirement does not bypass owned engine health', async () => {
  h.owned = false;
  const body = await (await health(request())).json();
  expect(body.ok).toBe(false);
  expect(body.checks.find((check: { name: string }) => check.name === 'Internal Engineering').status).toBe('fail');
});

it('smoke test checks actual owned discovery and does not require the retired key', async () => {
  const output = await (await smoke(request())).text();
  expect(output).toContain('✓ Elevate-owned engineering');
  expect(output).toContain('OpenHands engineering is retired');
  expect(output).not.toContain('OpenHands authorization missing');
  expect(h.secrets).not.toHaveBeenCalledWith('OPENHANDS_API_KEY');
});

it('an unavailable owned model fails the smoke check even if an obsolete key is present', async () => {
  h.owned = false;
  vi.stubEnv('OPENHANDS_API_KEY', 'obsolete-private-key');
  const output = await (await smoke(request())).text();
  expect(output).toContain('✗ Elevate-owned engineering');
  expect(output).toContain('Selected Elevate-owned model discovery failed');
  expect(output).not.toContain('obsolete-private-key');
});

it('testing a retired credential preserves its saved value and historical test evidence', async () => {
  const response = await testSecret(new Request('https://admin.fixture/api/admin/platform-secrets', {
    method: 'PATCH', body: JSON.stringify({ key: 'OPENHANDS_API_KEY' }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, status: 'retired' });
  expect(h.db).not.toHaveBeenCalled();
  expect(h.secrets).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['authorization', 'rate limit'])('%s still protects health, smoke and retired secret diagnostics', async gate => {
  const denied = new Response(null, { status: gate === 'authorization' ? 403 : 429 });
  if (gate === 'authorization') h.authError = denied; else h.rateError = denied;
  expect(await health(request())).toBe(denied);
  expect(await smoke(request())).toBe(denied);
  expect(await testSecret(new Request('https://admin.fixture/api/admin/platform-secrets', {
    method: 'PATCH', body: JSON.stringify({ key: 'OPENHANDS_API_KEY' }),
  }))).toBe(denied);
  expect(h.db).not.toHaveBeenCalled();
  expect(h.secrets).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

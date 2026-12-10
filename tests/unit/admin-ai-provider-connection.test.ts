import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getXAIAPIKey,
  resolveXAIAPIKey,
  isXAIConfigured,
  XAI_SECRET_KEYS,
} from '@/lib/ai/xai-config';
import { XAIProvider } from '@/lib/ai/providers/xai';
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  ratelimit: vi.fn(),
  read: vi.fn(),
  refresh: vi.fn(),
  reset: vi.fn(),
  save: vi.fn(),
  db: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: mocks.auth, apiRequireRoles: mocks.auth }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: mocks.ratelimit }));
vi.mock('@/lib/secrets', () => ({
  getSelectedRuntimeSecrets: mocks.read,
  refreshSecrets: mocks.refresh,
}));
vi.mock('@/lib/ai/ai-service', () => ({ resetProviders: mocks.reset }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.db }));
vi.mock('@/lib/google/runtime-configuration', () => ({
  saveGoogleRuntimeConfiguration: mocks.save,
}));
import { POST } from '@/apps/admin/app/api/admin/ai-provider-status/test/route';
const credential = 'fixture-provider-key';
function request(body: Record<string, unknown>, path = '/api/admin/ai-provider-status/test') {
  return new NextRequest('http://localhost' + path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
function noMutation() {
  for (const fn of [mocks.save, mocks.db, mocks.rpc, mocks.refresh, mocks.reset])
    expect(fn).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.auth.mockResolvedValue({ user: { id: 'admin' }, effectiveRoles: ['admin'] });
  mocks.read.mockResolvedValue({ XAI_API_KEY: ' ', GROK_API_TOKEN: credential });
  mocks.fetch.mockResolvedValue(Response.json({ data: [{ id: 'fixture-model' }] }));
  mocks.db.mockResolvedValue({ rpc: mocks.rpc });
  mocks.rpc.mockImplementation(async (name, args) => {
    const allowed = ['p_key', 'p_value', 'p_description', 'p_category'];
    if (name !== 'set_platform_secret' || !Object.keys(args).every(key => allowed.includes(key)))
      return { error: { code: 'PGRST202' } };
    return { error: null };
  });
  mocks.save.mockResolvedValue({ revision: 'rev-1' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('scoped xAI configuration and admin connection check', () => {
  it.each([...XAI_SECRET_KEYS])('honors %s at the SDK and diagnostics boundary', (name) => {
    for (const alias of XAI_SECRET_KEYS) vi.stubEnv(alias, '  ');
    vi.stubEnv(name, ` ${credential} `);
    expect(getXAIAPIKey()).toBe(credential);
    expect(new XAIProvider().isAvailable()).toBe(true);
    expect(isXAIConfigured()).toBe(true);
    expect(resolveXAIAPIKey({ [name]: ` ${credential} ` })).toBe(credential);
    expect(resolveXAIAPIKey({})).toBe('');
  });
  it('selects the first nonempty canonical credential and does not bypass a rejected credential', () => {
    expect(resolveXAIAPIKey({ XAI_API_KEY: ' official ', GROK_API_KEY: 'legacy' })).toBe(
      'official',
    );
    expect(resolveXAIAPIKey({ XAI_API_KEY: 'invalid', GROK_API_KEY: credential })).toBe('invalid');
  });
  it.each([{}, { action: 'test' }])(
    'only validates the actual alias on a catalog read, leaving existing routing intact (%o)',
    async (action) => {
      vi.stubEnv('AI_PROVIDER', 'elevate');
      const response = await POST(request({ provider: 'xai', ...action }));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ provider: 'xai', valid: true, action: 'test' });
      expect(mocks.read).toHaveBeenCalledWith([...XAI_SECRET_KEYS], {
        signal: expect.any(AbortSignal), fresh: true, aliasGroups: [XAI_SECRET_KEYS], allowInjected: true,
      });
      expect(mocks.fetch).toHaveBeenCalledWith(
        'https://api.x.ai/v1/models',
        expect.objectContaining({
          headers: { Authorization: `Bearer ${credential}` },
          redirect: 'manual',
        }),
      );
      expect(process.env.AI_PROVIDER).toBe('elevate');
      noMutation();
    },
  );
  it('validates legacy Claude aliases without selecting Anthropic', async () => {
    mocks.read.mockResolvedValue({ ANTHROPIC_API_KEY: ' ', CLAUDE_API_KEY: credential });
    const response = await POST(request({ provider: 'anthropic' }));
    expect(response.status).toBe(200);
    expect(mocks.fetch.mock.calls[0]![1].headers['x-api-key']).toBe(credential);
    noMutation();
  });
  it.each([
    ['xai', 'true'],
    ['constructor', 'test'],
    ['anthropic', 'sync'],
    ['xai', null],
  ])(
    'rejects unsupported provider/action pairs before credential reads',
    async (provider, action) => {
      expect((await POST(request({ provider, action }))).status).toBe(400);
      expect(mocks.read).not.toHaveBeenCalled();
      noMutation();
    },
  );
  it('requires admin authentication before even checking key presence', async () => {
    mocks.auth.mockResolvedValue({
      error: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect((await POST(request({ provider: 'xai' }))).status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
    noMutation();
  });
  it('preserves staff connection tests while limiting provider changes to platform settings managers', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'staff' }, effectiveRoles: ['staff'] });
    expect((await POST(request({ provider: 'xai', action: 'activate' }))).status).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect((await POST(request({ provider: 'xai', action: 'test' }))).status).toBe(200);
    noMutation();
  });
  it('identifies absent credentials without making service requests', async () => {
    mocks.read.mockResolvedValue({});
    const response = await POST(request({ provider: 'xai', action: 'activate' }));
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('credential_missing');
    expect(mocks.fetch).not.toHaveBeenCalled();
    noMutation();
  });
  it.each([
    [401, 422, 'credential_rejected'],
    [403, 422, 'access_denied'],
    [429, 502, 'provider_unavailable'],
    [503, 502, 'provider_unavailable'],
  ])(
    'distinguishes vendor HTTP %i without echoing vendor diagnostic text',
    async (upstream, status, code) => {
      mocks.fetch.mockResolvedValue(
        Response.json(
          { error: { message: `unsafe echo ${credential}` } },
          { status: Number(upstream) },
        ),
      );
      const response = await POST(request({ provider: 'xai', action: 'activate' }));
      expect(response.status).toBe(status);
      const payload = await response.json();
      expect(payload).toMatchObject({ code, upstreamStatus: upstream });
      expect(JSON.stringify(payload)).not.toContain(credential);
      noMutation();
    },
  );
  it('reports upstream timeout separately from invalid credentials', async () => {
    const ctrl = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(ctrl.signal);
    mocks.fetch.mockImplementation(async () => {
      ctrl.abort(new DOMException('timed out', 'TimeoutError'));
      throw ctrl.signal.reason;
    });
    const result = await POST(request({ provider: 'xai' }));
    expect(result.status).toBe(504);
    expect(await result.json()).toMatchObject({ code: 'provider_timeout', valid: null });
    noMutation();
  });
  it('refuses an unexpected HTTP 200 and does not activate', async () => {
    mocks.fetch.mockResolvedValue(Response.json({ success: true }));
    const r = await POST(request({ provider: 'xai', action: 'activate' }));
    expect(r.status).toBe(502);
    expect((await r.json()).code).toBe('invalid_provider_response');
    noMutation();
  });
  it.each(['admin', 'super_admin'])('allows %s to activate only after successful catalog verification', async (role) => {
    mocks.auth.mockResolvedValue({ user: { id: 'manager' }, effectiveRoles: [role] });
    const response = await POST(request({ provider: 'xai', action: 'activate' }));
    expect(await response.json()).toMatchObject({
      action: 'activate',
      active: true,
      google: { synchronized: true, revision: 'rev-1' },
    });
    expect(mocks.save).toHaveBeenCalledWith('admin', [
      { key: 'XAI_API_KEY', value: credential },
      { key: 'AI_PROVIDER', value: 'xai' },
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith('set_platform_secret', {
      p_key: 'AI_PROVIDER',
      p_value: 'xai',
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.reset).toHaveBeenCalledOnce();
  });
  it('lets an admin test, save a replacement, retest and activate with independent bounded quotas', async () => {
    for (const key of ['REDIS_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) vi.stubEnv(key, '');
    const { applyRateLimit } = await vi.importActual<typeof import('@/lib/api/withRateLimit')>('@/lib/api/withRateLimit');
    mocks.ratelimit.mockImplementation(applyRateLimit);
    mocks.db.mockResolvedValue({ rpc: mocks.rpc, from: () => ({ insert: vi.fn() }) });
    mocks.fetch.mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockImplementation(async () => Response.json({ data: [] }));
    const { POST: save } = await import('@/apps/admin/app/api/admin/env-vars/route');
    const check = () => POST(request({ provider: 'xai' }));
    const activate = () => POST(request({ provider: 'xai', action: 'activate' }));
    expect((await check()).status).toBe(422);
    expect((await save(request({ entries: [{ key: 'GROK_API_TOKEN', value: credential }] }, '/api/admin/env-vars'))).status).toBe(200);
    expect((await check()).status).toBe(200);
    expect((await activate()).status).toBe(200);
    expect((await check()).status).toBe(200);
    expect((await check()).status).toBe(429);
    expect((await activate()).status).toBe(200);
    expect((await activate()).status).toBe(429);
  });
  it('reports reconciliation if canonical selection cannot be persisted after Cloud Run succeeds', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: credential } });
    const response = await POST(request({ provider: 'xai', action: 'activate' }));
    const result = await response.json();
    expect(response.status).toBe(503);
    expect(result).toMatchObject({
      valid: true,
      code: 'activation_reconciliation_required',
      success: false,
    });
    expect(result.active).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(credential);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

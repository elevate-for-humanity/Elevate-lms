// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/apps/admin/app/api/admin/ai-provider-status/route';

const { authorize, limit, read } = vi.hoisted(() => ({
  authorize: vi.fn(),
  limit: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: authorize }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: limit }));
vi.mock('@/lib/secrets', () => ({ getSelectedRuntimeSecrets: read }));

const request = (suffix = '?view=settings') =>
  new NextRequest('https://admin.example/api/admin/ai-provider-status' + suffix);
beforeEach(() => {
  vi.resetAllMocks();
  authorize.mockResolvedValue({ error: null, effectiveRoles: ['admin'] });
});

it('reads only the displayed families and routing setting, honors aliases, and leaks no credential fragments', async () => {
  read.mockResolvedValue({
    XAI_API_KEY: ' ',
    GROK_API_TOKEN: 'grok-fixture-1234',
    ANTHROPIC_API_TOKEN: 'ant-fixture-9876',
  });
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toContain('no-store');
  const body = await result.json();
  expect(read.mock.calls.flatMap(([keys]) => keys).sort()).toEqual(
    [
      'AI_PROVIDER',
      'XAI_API_KEY',
      'GROK_API_KEY',
      'XAI_API_TOKEN',
      'GROK_API_TOKEN',
      'ANTHROPIC_API_KEY',
      'CLAUDE_API_KEY',
      'ANTHROPIC_API_TOKEN',
    ].sort(),
  );
  expect(read.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  expect(body.keys).toEqual({
    XAI_API_KEY: { set: true, masked: '****' },
    ANTHROPIC_API_KEY: { set: true, masked: '****' },
  });
  expect(body.activeProvider).toBeNull();
  expect(JSON.stringify(body)).not.toMatch(/grok-fixture|1234|ant-fixture|9876/);
});

it('retains the legacy full inventory and reports the explicitly selected provider independently of key presence', async () => {
  read.mockResolvedValue({ GROQ_API_KEY: 'fixture', AI_PROVIDER: ' Elevate ' });
  const result = await GET(request(''));
  const body = await result.json();
  expect(body.activeProvider).toBe('elevate');
  expect(body.keys.GROQ_API_KEY.set).toBe(true);
  expect(body.keys.XAI_API_KEY.set).toBe(false);
  expect(body.keys.GROK_API_KEY.set).toBe(false);
  expect(read.mock.calls[0][0]).toContain('OPENHANDS_API_KEY');
});

it('never reflects an unexpected AI_PROVIDER value in the metadata', async () => {
  read.mockResolvedValue({ AI_PROVIDER: 'unexpected-sensitive-routing-value' });
  const result = await GET(request());
  expect((await result.json()).activeProvider).toBeNull();
});

it('returns unavailable on a failed authoritative read, with no false absence or reflected error detail', async () => {
  read.mockRejectedValue(new Error('database-failure-fixture'));
  const result = await GET(request());
  expect(result.status).toBe(503);
  const body = await result.json();
  expect(body.keys).toBeUndefined();
  expect(body.error).not.toContain('database-failure-fixture');
});

it('denies anonymous reads before accessing credential metadata', async () => {
  authorize.mockResolvedValue({ error: new Response(null, { status: 403 }) });
  expect((await GET(request())).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
});

it.each([['staff', false], ['admin', true]])('reports activation permission for the authenticated %s actor', async (role, allowed) => {
  authorize.mockResolvedValue({ error: null, effectiveRoles: [role] });
  read.mockResolvedValue({});
  expect((await (await GET(request())).json()).canActivate).toBe(allowed);
});


it.each(['xai', 'anthropic'])('keeps the healthy provider available when %s is unreadable', async (failed) => {
  read.mockImplementation(async (keys: string[]) => {
    if (keys.includes(failed === 'xai' ? 'XAI_API_KEY' : 'ANTHROPIC_API_KEY')) {
      throw new Error('unreadable-fixture');
    }
    return { XAI_API_KEY: 'xai-fixture', ANTHROPIC_API_KEY: 'anthropic-fixture', AI_PROVIDER: 'elevate' };
  });
  const response = await GET(request());
  expect(response.status).toBe(200);
  const body = await response.json();
  const working = failed === 'xai' ? 'ANTHROPIC_API_KEY' : 'XAI_API_KEY';
  expect(body.keys).toEqual({ [working]: { set: true, masked: '****' } });
  expect(body.canActivate).toBe(true);
  expect(body.activeProvider).toBe('elevate');
  expect(JSON.stringify(body)).not.toContain('fixture');
});

it('keeps connection tests available when the selection cannot be verified', async () => {
  read.mockImplementation(async (keys: string[]) => {
    if (keys.includes('AI_PROVIDER')) throw new Error('routing read failed');
    return { XAI_API_KEY: 'xai-fixture' };
  });
  const response = await GET(request());
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.canActivate).toBe(false);
  expect(body.activeProvider).toBeNull();
  expect(body.keys.XAI_API_KEY.set).toBe(true);
});

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  integrations: vi.fn(),
  from: vi.fn(),
  github: vi.fn(),
}));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: mocks.auth }));
vi.mock('@/lib/ai/provider-runtime', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/ai/provider-runtime')>()),
  readAIHealthSecrets: mocks.read,
}));
vi.mock('@/lib/secrets', () => ({ getSelectedRuntimeSecrets: mocks.integrations }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: mocks.from }) }));
vi.mock('@/lib/devstudio/github-app-token', () => ({ getGitHubAppToken: mocks.github }));
import { GET } from '@/apps/admin/app/api/admin/dev-studio/platform-state/route';
const url = 'http://localhost/api/admin/dev-studio/platform-state';
const fixture = 'readable-vault-fixture';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ userId: 'admin' });
  mocks.integrations.mockResolvedValue({
    GITHUB_TOKEN: 'fixture-github',
    RESEND_API_KEY: 'fixture-mail',
  });
  mocks.read.mockResolvedValue({ GROK_API_TOKEN: fixture });
  mocks.from.mockImplementation((table: string) => {
    if (table === 'platform_secrets') throw new Error('No metadata read permitted');
    const result = Object.assign(Promise.resolve({ count: 7, error: null }), {
      select: () => result,
      eq: () => result,
    });
    return result;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('platform state uses authoritative scoped credential configuration', () => {
  it('recognizes a decrypted xAI alias without assigning the key holder as operating provider or exposing secret bytes', async () => {
    const response = await GET(new NextRequest(url));
    const state = await response.json();
    expect(response.status).toBe(200);
    expect(state.deployment).toMatchObject({
      ai_provider: 'elevate',
      ai_provider_basis: 'configuration',
      ai_provider_probe: 'completed',
      ai_providers: { xai: true, groq: false, gemini: false, openai: false },
      github_connected: true,
      resend_connected: true,
    });
    // Stripe was eradicated Dec 24, 2026 (owner ruling — billing is
    // QuickBooks + PayPal only): the deployment state carries no
    // stripe_connected field at all.
    expect(state.deployment).not.toHaveProperty('stripe_connected');
    expect(mocks.read).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(JSON.stringify(state)).not.toContain(fixture);
    expect(state.platform).toMatchObject({ total_applications: 7, active_students: 7 });
    expect(mocks.from).not.toHaveBeenCalledWith('platform_secrets');
    expect(state.debt.total_items).toEqual(expect.any(Number));
  });
  it('preserves selected configuration when its own credential is missing and another external credential exists', async () => {
    mocks.read.mockResolvedValue({ AI_PROVIDER: ' anthropic ', XAI_API_KEY: fixture });
    const state = await (await GET(new NextRequest(url))).json();
    expect(state.deployment.ai_provider).toBe('anthropic');
    expect(state.deployment.ai_providers).toMatchObject({ xai: true, anthropic: false });
  });
  it('reports an unknown secret read separately from known missing keys and retains the rest of the snapshot', async () => {
    vi.stubEnv('XAI_API_KEY', fixture);
    mocks.read.mockRejectedValue(new Error('vault inaccessible'));
    const state = await (await GET(new NextRequest(url))).json();
    expect(state.deployment).toMatchObject({
      ai_provider: 'unknown',
      ai_provider_basis: 'unknown',
      ai_provider_probe: 'unavailable',
      ai_providers: { xai: null, groq: null, openai: null, anthropic: null },
      resend_connected: true,
    });
    expect(state.platform.total_enrollments).toBe(7);
  });
  it('bounds an unresponsive configuration reader and surfaces timeout', async () => {
    vi.useFakeTimers();
    mocks.read.mockImplementation(() => new Promise(() => {}));
    const pending = GET(new NextRequest(url));
    await vi.advanceTimersByTimeAsync(4001);
    const state = await (await pending).json();
    expect(state.deployment).toMatchObject({
      ai_provider: 'unknown',
      ai_provider_probe: 'timed_out',
      ai_providers: { xai: null },
    });
  });
  it('preserves GitHub App mode and independent read failures', async () => {
    mocks.integrations.mockResolvedValue({
      PARIS_GITHUB_AUTH_MODE: 'app',
    });
    mocks.github.mockResolvedValue('fixture-issued');
    const state = await (await GET(new NextRequest(url))).json();
    expect(mocks.github).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) });
    expect(state.deployment).toMatchObject({ github_connected: true });
    expect(state.deployment).not.toHaveProperty('stripe_connected');
    mocks.integrations.mockRejectedValue(new Error('unavailable'));
    const next = await (await GET(new NextRequest(url))).json();
    expect(next.deployment).toMatchObject({
      github_connected: null,
      resend_connected: null,
      ai_providers: { xai: true },
    });
    expect(next.deployment).not.toHaveProperty('stripe_connected');
  });
  it('denies unauthorized requests before any credential or inventory reads', async () => {
    mocks.auth.mockResolvedValue({
      error: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.integrations).not.toHaveBeenCalled();
  });
});

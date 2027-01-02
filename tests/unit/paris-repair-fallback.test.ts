import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Item 7 service-level proof (Dec 28, 2026): the owned primary is
 * classified not-ready, the repair-path fallback executor engages the
 * first configured fallback provider through aiChat's explicit
 * 'repair-fallback' policy, the call completes on that provider, and
 * the engagement record names the provider used. The canonical
 * (non-repair) surface keeps its no-fallback rule — see
 * ai-canonical-provider.test.ts.
 */
describe('PARIS repair inference fallback (service level)', () => {
  it('completes on the fallback provider when the owned model is not ready, with the engagement recorded', async () => {
    vi.stubEnv('AI_PROVIDER', 'elevate');
    vi.stubEnv('AI_PROVIDER_ORDER', 'elevate,cloudflare,groq');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'fallback-account-1');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'fallback-token-123456');
    vi.stubEnv('CLOUDFLARE_AI_MODEL', '@cf/meta/llama-3.1-8b-instruct');
    const request = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ result: { response: '{"type":"complete"}' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', request);

    const { aiChat, firstAvailableRepairFallbackProvider } = await import('@/lib/ai/ai-service');
    const { runWithPaidInferenceContext } = await import('@/lib/ai/paid-inference-context');
    const { runRepairInferenceWithFallback } = await import('@/lib/ai/runtime/repair-inference-fallback.mjs');

    expect(firstAvailableRepairFallbackProvider()).toBe('cloudflare');

    const records: Array<Record<string, unknown>> = [];
    const result = await runWithPaidInferenceContext('test-repair-fallback', () =>
      runRepairInferenceWithFallback({
        primaryError: new Error('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY'),
        isAvailable: (provider: string) => provider === firstAvailableRepairFallbackProvider(),
        record: async (entry: Record<string, unknown>) => { records.push(entry); },
        attempt: (provider: string) => aiChat({
          providerPolicy: 'repair-fallback',
          provider,
          messages: [{ role: 'user', content: 'plan the repair' }],
        }),
      }),
    );

    expect(result.providerUsed).toBe('cloudflare');
    expect(result.fallbackEngaged).toBe(true);
    expect(result.value.provider).toBe('cloudflare');
    expect(result.value.content).toContain('complete');
    // The only network call went to the fallback provider's endpoint.
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain('api.cloudflare.com');
    // Engagement recorded, naming the provider used, before completion.
    expect(records.map((r) => [r.provider, r.phase])).toEqual([
      ['cloudflare', 'engaged'],
      ['cloudflare', 'completed'],
    ]);
  });

  it('repair-fallback policy refuses an unconfigured fallback provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'elevate');
    const { aiChat } = await import('@/lib/ai/ai-service');
    const { runWithPaidInferenceContext } = await import('@/lib/ai/paid-inference-context');
    await expect(runWithPaidInferenceContext('test-repair-fallback-unconfigured', () =>
      aiChat({ providerPolicy: 'repair-fallback', provider: 'groq', messages: [{ role: 'user', content: 'x' }] }),
    )).rejects.toThrow('not configured');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
});

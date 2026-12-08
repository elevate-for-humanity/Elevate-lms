// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { runElevateCouncil } from '@/lib/ai/elevate-council';
import { runWithPaidInferenceContext } from '@/lib/ai/paid-inference-context';

// Exercise the actual vendor SDK/HTTP adapters and the owned synthesis adapter.
// Only the network, metering storage and production telemetry are test doubles.
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: () => ({ insert: async () => ({ error: null }) }),
  }),
}));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: vi.fn() }));
vi.mock('@/lib/ai/paid-inference-gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/paid-inference-gateway')>()),
  executePaidInference: async <T>(input: { dispatch: (id: string) => Promise<T> }) => {
    const requestId = crypto.randomUUID();
    const value = await runWithPaidInferenceContext(requestId, () => input.dispatch(requestId));
    return { decision: 'approved', requestId, value };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('sends one shared job to distinct vendor transports and returns a single owned synthesis', async () => {
  const jobId = crypto.randomUUID();
  const actorId = crypto.randomUUID();
  const brief = 'Review the ordering of two synthetic training steps.';
  const privateContext = 'Internal context fixture visible only to the final synthesizer.';
  const vendors = ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'];
  const calls: { host: string; body: string }[] = [];
  vi.stubEnv('STUDIO_COUNCIL_PROVIDERS', 'openai,anthropic,gemini');
  vi.stubEnv('OPENAI_API_KEY', 'unit-test-openai-credential');
  vi.stubEnv('ANTHROPIC_API_KEY', 'unit-test-anthropic-credential');
  vi.stubEnv('GEMINI_API_KEY', 'unit-test-gemini-credential');
  vi.stubEnv('ELEVATE_LLM_CPU_URL', 'https://owned-model.example.test');
  vi.stubEnv('ELEVATE_LLM_CPU_SECRET', 'unit-test-local-credential');
  vi.stubEnv('ELEVATE_LLM_GOOGLE_IAM', 'false');
  vi.stubEnv('PARIS_INFERENCE_TIER', 'cpu');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const host = new URL(request.url).hostname;
    const body = await request.text();
    calls.push({ host, body });
    const text = `Observation from ${host}`;
    if (host === 'api.anthropic.com')
      return Response.json({ model: 'claude-test', content: [{ type: 'text', text }] });
    if (host === 'generativelanguage.googleapis.com')
      return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    if (host === 'api.openai.com' || host === 'owned-model.example.test') {
      return Response.json({
        model: 'transport-test-model',
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
      });
    }
    throw new Error(`Unexpected destination: ${host}`);
  });

  const result = await runElevateCouncil({
    collaboration: { taskBrief: brief, actorId, requestId: jobId },
    messages: [{ role: 'user', content: brief }],
    systemPrompt: privateContext,
  });
  expect([...result.contributors].sort()).toEqual(['anthropic', 'gemini', 'openai']);
  expect(result.collaborationStatus).toBe('complete');
  expect(result.provider).toBe('elevate');
  expect(calls.map((call) => call.host).sort()).toEqual(
    [...vendors, 'owned-model.example.test'].sort(),
  );
  const synthesis = calls.at(-1)!;
  expect(synthesis.host).toBe('owned-model.example.test');
  expect(synthesis.body).toContain(privateContext);
  for (const host of vendors) {
    const outbound = calls.find((call) => call.host === host)!;
    expect(outbound.body).toContain(brief);
    expect(outbound.body).not.toContain(privateContext);
    expect(synthesis.body).toContain(`Observation from ${host}`);
  }
});

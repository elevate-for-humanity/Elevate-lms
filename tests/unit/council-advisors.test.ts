// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@/lib/supabase';
import { getCouncilAdvisors, getRequestedCouncilAdvisors, requestCouncilAdvice } from '@/lib/ai/council-advisors';

const actorId = 'c937390d-3eff-48ac-a331-4621c98bd9af';
const jobId = 'd2799aca-e84b-4de2-8739-a105139061a8';
const requestId = '32f15ef5-ed76-4534-99ed-654b8819b0cb';
const brief = 'Compare the two proposed course schedules.';
const input = { actorId, jobId, brief };

function database(decision = 'approved') {
  let artifact: Record<string, unknown> | undefined;
  const rpc = vi.fn(async (name: string, _parameters: Record<string, unknown>) => ({
    data: name === 'reserve_paid_inference_v1' ? [{ decision, request_id: requestId }] : true,
    error: null,
  }));
  const table = {
    insert: vi.fn(async (row: Record<string, unknown>) => {
      artifact = row;
      return { error: null };
    }),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      data: artifact ? { source_request_id: requestId, metadata: artifact.metadata } : { status: 'completed' },
      error: null,
    })),
  };
  const db = { rpc, from: () => table } as unknown as SupabaseClient;
  return { db, rpc, table, decision: (value: string) => { decision = value; } };
}

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'test-key-for-studio-only');
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-for-studio-only');
  vi.stubEnv('GEMINI_API_KEY', 'test-key-for-studio-only');
  vi.stubEnv('GROQ_API_KEY', 'test-key-for-studio-only');
  vi.stubEnv('STUDIO_COUNCIL_PROVIDERS', 'openai,anthropic,gemini,groq');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('independent Studio council advisors', () => {
  it('intersects the server roster with configured transports and deduplicates aliases', () => {
    vi.stubEnv('STUDIO_COUNCIL_PROVIDERS', 'Gemini,openai,openai,google,groq,disabled');
    vi.stubEnv('OPENAI_API_KEY', 'sk-placeholder-build-key');
    expect(getCouncilAdvisors()).toEqual(['gemini', 'groq']);
    vi.stubEnv('STUDIO_COUNCIL_PROVIDERS', '');
    expect(getCouncilAdvisors()).toEqual([]);
  });

  it('enables each credentialed council transport by default', () => {
    vi.stubEnv('STUDIO_COUNCIL_PROVIDERS', undefined);
    expect(getCouncilAdvisors()).toEqual(['openai', 'anthropic', 'gemini', 'groq']);
  });

  it('never attributes advisors to branded providers when both SDKs point to a shared substitute', () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://shared.test/v1');
    vi.stubEnv('GROQ_BASE_URL', 'https://shared.test/v1');
    expect(getRequestedCouncilAdvisors()).toEqual(['openai', 'anthropic', 'gemini', 'groq']);
    expect(getCouncilAdvisors()).toEqual(['anthropic', 'gemini']);
  });

  it.each([
    ['openai', 'api.openai.com', { choices: [{ message: { content: 'OpenAI advice' } }], model: 'gpt-4.1-mini' }],
    ['anthropic', 'api.anthropic.com', { content: [{ type: 'text', text: 'Anthropic advice' }], model: 'claude-sonnet-4-5' }],
    ['gemini', 'generativelanguage.googleapis.com', { candidates: [{ content: { parts: [{ text: 'Gemini advice' }] } }], modelVersion: 'gemini-resolved-build' }],
    ['groq', 'api.groq.com', { choices: [{ message: { content: 'Groq advice' } }], model: 'openai/gpt-oss-20b' }],
  ] as const)('claims before contacting %s and reports transport provenance', async (provider, host, reply) => {
    const { db, rpc } = database();
    const fetch = vi.fn(async (source: string | Request | URL, init?: RequestInit) => {
      expect(new URL(source instanceof Request ? source.url : source).hostname).toBe(host);
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(['reserve_paid_inference_v1', 'claim_paid_inference_dispatch_v1']);
      const body = JSON.stringify(JSON.parse(init?.body as string));
      expect(body).toContain(brief);
      expect(body).not.toContain(actorId);
      expect(body).not.toContain(jobId);
      expect(body).not.toContain('"tools"');
      expect(init?.signal).toBeTruthy();
      return Response.json(reply);
    });
    vi.stubGlobal('fetch', fetch);
    const result = await requestCouncilAdvice({ ...input, db, provider });
    expect(result).toMatchObject({ provider, status: 'fulfilled', requestId });
    if (provider === 'gemini') expect(result).toMatchObject({ model: 'gemini-resolved-build' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_provider: provider, p_actor_id: actorId, p_run_id: jobId, p_scope_key: 'studio-chat', p_projected_cost_micros: 100000 });
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_status: 'completed' });
  });

  it.each(['approval_required', 'budget_exceeded', 'paused', 'invalid_request'])('does not contact a provider when policy returns %s', async decision => {
    const { db, rpc } = database(decision);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const result = await requestCouncilAdvice({ ...input, db, provider: 'anthropic' });
    expect(result.status).not.toBe('fulfilled');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps operation keys stable across retries and isolated across users, jobs, content and providers', async () => {
    const { db, rpc } = database('paused');
    const defaults = { ...input, db, provider: 'gemini' as const };
    await requestCouncilAdvice(defaults);
    await requestCouncilAdvice(defaults);
    await requestCouncilAdvice({ ...defaults, jobId: requestId });
    await requestCouncilAdvice({ ...defaults, actorId: requestId });
    await requestCouncilAdvice({ ...defaults, brief: 'A different brief' });
    await requestCouncilAdvice({ ...defaults, provider: 'openai' });
    for (const field of ['p_idempotency_key', 'p_artifact_fingerprint']) {
      const keys = rpc.mock.calls.map(([,args]) => args[field]);
      expect(keys[0]).toBe(keys[1]);
      expect(new Set(keys).size).toBe(5);
    }
  });

  it('recovers the stored contribution from its completed scoped receipt without paying twice', async () => {
    const ledger = database();
    const fetch = vi.fn(async () => Response.json({ model: 'claude-reviewed', content: [{ type: 'text', text: 'Compare completion rates.' }] }));
    vi.stubGlobal('fetch', fetch);
    const args = { ...input, db: ledger.db, provider: 'anthropic' as const };
    const first = await requestCouncilAdvice(args);
    expect(first.status).toBe('fulfilled');
    ledger.decision('duplicate');
    expect(await requestCouncilAdvice(args)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(ledger.table.in).toHaveBeenCalledWith('paid_inference_requests.status', ['completed', 'uncertain', 'reconciling']);
    for (const [key, value] of Object.entries({ actor_id: actorId, run_id: jobId, provider: 'anthropic' })) {
      expect(ledger.table.eq).toHaveBeenCalledWith('paid_inference_requests.' + key, value);
    }
  });

  it('marks a received answer uncertain when its artifact cannot be saved', async () => {
    const { db, rpc, table } = database();
    table.insert.mockRejectedValueOnce(new Error('private DB detail'));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      model: 'claude-reviewed', content: [{ type: 'text', text: 'Answer' }],
    })));
    const outcome = await requestCouncilAdvice({ ...input, db, provider: 'anthropic' });
    expect(outcome).toEqual({ provider: 'anthropic', status: 'failed', requestId });
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_status: 'uncertain' });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('private DB detail');
  });

  it('never lets the SDK retry a claimed paid request', async () => {
    const { db, rpc } = database();
    const fetch = vi.fn(async () => Response.json({ error: { message: 'private-provider-details' } }, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    expect(await requestCouncilAdvice({ ...input, db, provider: 'openai' })).toMatchObject({ status: 'failed' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('private-provider-details');
  });

  it('cancels the actual transport, records billing uncertainty, and keeps raw failures private', async () => {
    const { db, rpc } = database();
    const ctl = new AbortController();
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => new Promise((_ok, fail) => {
      started();
      init.signal?.addEventListener('abort', () => fail(new Error('private-test-value')), { once: true });
    })));
    const result = requestCouncilAdvice({ ...input, db, provider: 'anthropic', signal: ctl.signal });
    await waiting;
    ctl.abort();
    expect(await result).toEqual({ provider: 'anthropic', status: 'cancelled', requestId });
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_status: 'uncertain' });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('private-test-value');
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(brief);
  });
});

it('retrieves a validated saved answer after settlement fails without paying again or changing its billing status', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  let status = '';
  let artifact: Record<string, unknown> | undefined;
  let fingerprint = '', idempotency = '', claims = 0;
  const db = createClient('https://receipts.invalid', 'fixture', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const payload = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.pathname.endsWith('/reserve_paid_inference_v1')) {
        fingerprint = payload.p_artifact_fingerprint; idempotency = payload.p_idempotency_key;
        return Response.json([{ decision: status ? 'duplicate' : 'approved', request_id: requestId }]);
      }
      if (url.pathname.endsWith('/claim_paid_inference_dispatch_v1')) { claims++; return Response.json(true); }
      if (url.pathname.endsWith('/finish_paid_inference_v1')) {
        if (payload.p_status === 'completed') return Response.json(false);
        status = payload.p_status;
        return Response.json(true);
      }
      if (url.pathname.endsWith('/paid_inference_requests')) return Response.json([{ status }]);
      if (url.pathname.endsWith('/paid_inference_artifacts') && init?.method === 'POST') {
        artifact = payload; return new Response(null, { status: 201 });
      }
      expect(url.pathname).toMatch(/paid_inference_artifacts$/);
      if (!artifact) throw new Error('Missing test artifact');
      const filters = url.searchParams;
      for (const [key, value] of Object.entries({ actor_id: actorId, run_id: jobId, provider: 'anthropic',
        scope_key: artifact.scope_key, operation: artifact.asset_type, artifact_fingerprint: fingerprint, idempotency_key: idempotency })) {
        expect(filters.get('paid_inference_requests.' + key)).toBe('eq.' + value);
      }
      expect(filters.get('artifact_fingerprint')).toBe('eq.' + fingerprint);
      expect(filters.get('validation_status')).toBe('eq.valid');
      const statuses = filters.get('paid_inference_requests.status') ?? '';
      return Response.json(statuses.includes(status) ? [{ source_request_id: requestId, metadata: artifact.metadata }] : []);
    } },
  }) as unknown as SupabaseClient;
  const vendor = vi.fn(async () => Response.json({ model: 'reviewed-model', content: [{ type: 'text', text: 'Saved answer' }] }));
  vi.stubGlobal('fetch', vendor);
  const options = { ...input, provider: 'anthropic' as const, db };
  expect((await requestCouncilAdvice(options)).status).toBe('failed');
  expect(status).toBe('uncertain');
  expect(await requestCouncilAdvice(options)).toMatchObject({ status: 'fulfilled', requestId, content: 'Saved answer' });
  expect(status).toBe('uncertain');
  expect(vendor).toHaveBeenCalledOnce();
  expect(claims).toBe(1);
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@/lib/supabase';
import type { CandidateJob } from '@/lib/invicta/customer-coding-candidate';

const mocks = vi.hoisted(() => ({
  chat: vi.fn(),
  available: vi.fn(),
  cfCredentials: vi.fn(),
  paid: vi.fn(),
  reserve: vi.fn(),
  fingerprint: vi.fn(),
  usage: vi.fn((value: unknown) => {
    const record = value as { provider?: unknown; model?: unknown; usage?: { promptTokens?: unknown; completionTokens?: unknown } | null } | null;
    if (!record || typeof record !== 'object' || !record.usage) return null;
    const inputUnits = Number(record.usage.promptTokens);
    const outputUnits = Number(record.usage.completionTokens);
    if (!Number.isFinite(inputUnits) || !Number.isFinite(outputUnits)) return null;
    return {
      provider: typeof record.provider === 'string' ? record.provider : null,
      model: typeof record.model === 'string' ? record.model : null,
      inputUnits, outputUnits,
    };
  }),
  recordUsage: vi.fn(async () => false),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ai/providers/elevate', () => ({
  ElevateProvider: class {
    chat = mocks.chat;
    isAvailable = mocks.available;
  },
}));
vi.mock('@/lib/ai/providers/gemini', () => ({
  GeminiProvider: class {
    chat = mocks.chat;
    isAvailable = mocks.available;
  },
}));
vi.mock('@/lib/ai/providers/openai', () => ({
  OpenAIProvider: class {
    chat = mocks.chat;
    isAvailable = mocks.available;
  },
}));
vi.mock('@/lib/ai/providers/cloudflare', () => ({
  CloudflareProvider: class {
    chat = mocks.chat;
    isAvailable = mocks.available;
  },
  cloudflareCredentialsConfigured: mocks.cfCredentials,
}));
vi.mock('@/lib/ai/providers/owned-model-config.mjs', () => ({
  // The real resolver always reports `configured` alongside `tier`;
  // the adapter's owned-stack availability reads it (Dec 28, 2026).
  // Argument-aware since the subscription gate landed: the adapter
  // requests the gate's tier and the mock resolves exactly that tier.
  resolveOwnedModelConnection: (_env: unknown, options?: { tier?: string }) =>
    options?.tier === 'gpu' ? { tier: 'gpu', configured: true } : { tier: 'cpu', configured: true },
}));
vi.mock('@/lib/ai/paid-inference-gateway', () => ({
  executePaidInference: mocks.paid,
  reservePaidInference: mocks.reserve,
  paidArtifactFingerprint: mocks.fingerprint,
  usageFromChatResult: mocks.usage,
  recordProviderUsage: mocks.recordUsage,
}));

import { createCustomerModelAdapter } from '@/lib/invicta/customer-model-adapter';
import { INVICTA_CANDIDATE_BUDGETS, INVICTA_GENERAL_BUDGETS } from '@/lib/invicta/model-catalog';

const BILLING_REQUEST = '00000000-0000-0000-0000-0000000000ab';

/** Drive the mocked paid gateway the way the real one behaves on an
 * approved reservation: authorize, then dispatch, then hand back the
 * value with the request id. No network, wallet or ledger is touched. */
function approveThroughGateway() {
  mocks.reserve.mockResolvedValue({ decision: 'approved', requestId: BILLING_REQUEST });
  mocks.fingerprint.mockReturnValue('fixture-fingerprint');
  mocks.paid.mockImplementation(async ({ authorize, dispatch }: {
    authorize: () => Promise<{ decision: string; requestId: string | null }>;
    dispatch: (requestId: string) => Promise<unknown>;
  }) => {
    const auth = await authorize();
    if (auth.decision !== 'approved' || !auth.requestId) {
      return { decision: auth.decision, requestId: auth.requestId ?? undefined };
    }
    const value = await dispatch(auth.requestId);
    return { decision: 'approved', requestId: auth.requestId, value };
  });
}

const job: CandidateJob = {
  runId: 'fixture-run', ownerId: 'fictional-owner',
  scope: { user_id: 'fictional-owner', workspace_id: 'fixture-workspace', repo: 'fictional-owner/repo', project_ref: 'fixture-project' },
  goal: 'Fictional test', path: 'src/index.ts', baseSha: 'a'.repeat(40),
  modelId: 'elevate', intensity: 'standard', creditReceiptId: 'fixture-credit',
  creditCost: 2, state: 'reserved',
};
const db = {} as SupabaseClient;
const input = { dispatchId: 'fixture-dispatch', prompt: 'Synthetic fixture', model: 'elevate-admin-runtime', maxTokens: 32, intensity: 'standard' as const };

describe('Invicta exact-model provider errors', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.available.mockReturnValue(true);
  });

  it('rejects model substitutions, oversized effort, and deep CPU dispatch before any provider call', async () => {
    const adapter=createCustomerModelAdapter(db,job,{provider:'elevate',model:'elevate-admin-runtime',intensity:'standard'});
    expect(adapter).not.toBeNull();
    await expect(adapter!.invoke({...input,maxTokens:1537})).rejects.toThrow('INVICTA_SELECTED_MODEL_UNAVAILABLE');
    await expect(adapter!.invoke({...input,prompt:'a'.repeat(24577)})).rejects.toThrow('INVICTA_SELECTED_MODEL_UNAVAILABLE');
    await expect(adapter!.invoke({...input,model:'elevate-local'})).rejects.toThrow('INVICTA_SELECTED_MODEL_UNAVAILABLE');
    const deep=createCustomerModelAdapter(db,{...job,intensity:'deep'},{provider:'elevate',model:'elevate-admin-runtime',intensity:'deep'});
    expect(await deep!.available()).toBe(false);
    await expect(deep!.invoke({...input,intensity:'deep'})).rejects.toThrow('INVICTA_SELECTED_MODEL_UNAVAILABLE');
    expect(mocks.chat).not.toHaveBeenCalled();
  });

  it.each([
    ['socket timeout with sensitive fixture detail', 'Invicta provider timeout; reconciliation required'],
    ['provider refused sensitive fixture detail', 'Invicta selected provider rejected the request'],
  ])('retains original error privately while exposing only the fixed safe message: %s', async (originalMessage, safeMessage) => {
    const cause = new Error(originalMessage);
    mocks.chat.mockRejectedValueOnce(cause);
    const adapter = createCustomerModelAdapter(db, job, { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'standard' });
    expect(adapter).not.toBeNull();
    const error = await adapter!.invoke(input).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(safeMessage);
    expect((error as Error).cause).toBe(cause);
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.paid).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('routes a Cloudflare general job through the paid gateway with an exact usage receipt', async () => {
    mocks.cfCredentials.mockReturnValue(true);
    approveThroughGateway();
    mocks.chat.mockResolvedValue({
      content: '{"files":[]}',
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      usage: { promptTokens: 1200, completionTokens: 300, totalTokens: 1500 },
    });
    const adapter = createCustomerModelAdapter(db, { ...job, modelId: 'cloudflare-llama-3-3-70b' },
      { provider: 'cloudflare', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', intensity: 'standard' },
      INVICTA_GENERAL_BUDGETS);
    expect(adapter).not.toBeNull();
    expect(await adapter!.available()).toBe(true);
    const result = await adapter!.invoke({
      dispatchId: 'fixture-dispatch', prompt: 'Synthetic fixture',
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', maxTokens: 6144, intensity: 'standard',
    });
    expect(result.provider).toBe('cloudflare');
    expect(result.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    expect(result.usage).toEqual({ promptTokens: 1200, completionTokens: 300, totalTokens: 1500 });
    expect(result.billingRequestId).toBe(BILLING_REQUEST);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      scopeKey: 'invicta:fictional-owner', provider: 'cloudflare',
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', projectedCostMicros: 34000,
    }));
    expect(mocks.chat).toHaveBeenCalledWith(expect.objectContaining({
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', strictModelReceipt: true,
    }));
  });

  it('routes a Gemini general job through the paid gateway with an exact usage receipt', async () => {
    mocks.available.mockReturnValue(true);
    approveThroughGateway();
    mocks.chat.mockResolvedValue({
      content: '{"files":[]}',
      model: 'gemini-3.8-flash',
      usage: { promptTokens: 900, completionTokens: 200, totalTokens: 1100 },
    });
    const adapter = createCustomerModelAdapter(db, { ...job, modelId: 'gemini-flash' },
      { provider: 'gemini', model: 'gemini-3.8-flash', intensity: 'standard' },
      INVICTA_GENERAL_BUDGETS);
    expect(adapter).not.toBeNull();
    const result = await adapter!.invoke({
      dispatchId: 'fixture-dispatch', prompt: 'Synthetic fixture',
      model: 'gemini-3.8-flash', maxTokens: 6144, intensity: 'standard',
    });
    expect(result.provider).toBe('gemini');
    expect(result.billingRequestId).toBe(BILLING_REQUEST);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      scopeKey: 'invicta:fictional-owner', provider: 'gemini',
      model: 'gemini-3.8-flash', projectedCostMicros: 37000,
    }));
  });

  it('keeps Cloudflare unavailable — before any dispatch — when its credentials are not configured', async () => {
    mocks.cfCredentials.mockReturnValue(false);
    const adapter = createCustomerModelAdapter(db, { ...job, modelId: 'cloudflare-llama-3-1-8b' },
      { provider: 'cloudflare', model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', intensity: 'standard' },
      INVICTA_GENERAL_BUDGETS);
    expect(adapter).not.toBeNull();
    expect(await adapter!.available()).toBe(false);
    await expect(adapter!.invoke({
      dispatchId: 'fixture-dispatch', prompt: 'Synthetic fixture',
      model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', maxTokens: 6144, intensity: 'standard',
    })).rejects.toThrow('INVICTA_SELECTED_MODEL_UNAVAILABLE');
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.paid).not.toHaveBeenCalled();
  });

  it('still refuses a Cloudflare profile that does not match the catalog route', async () => {
    mocks.cfCredentials.mockReturnValue(true);
    const adapter = createCustomerModelAdapter(db, { ...job, modelId: 'cloudflare-llama-3-3-70b' },
      { provider: 'cloudflare', model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', intensity: 'standard' },
      INVICTA_GENERAL_BUDGETS);
    expect(adapter).toBeNull();
  });

  it('hands the same sanitized error to the paid-gateway boundary, without real inference or billing', async () => {
    const cause = new Error('provider rejected fictional private credential');
    mocks.chat.mockRejectedValueOnce(cause);
    // The real gateway records Error.message, not Error.cause. Intercept its
    // dispatch seam here; no authorization, wallet, provider network or ledger write.
    const ledgerMessages: string[] = [];
    mocks.paid.mockImplementationOnce(async ({ dispatch }) => {
      try { return await dispatch(); }
      catch (error) {
        ledgerMessages.push(error instanceof Error ? error.message : String(error));
        throw error;
      }
    });
    const adapter = createCustomerModelAdapter(db, { ...job, modelId: 'openai-gpt-4-1-mini' },
      { provider: 'openai', model: 'gpt-4.1-mini', intensity: 'standard' });
    expect(adapter).not.toBeNull();
    const error = await adapter!.invoke({ ...input, model: 'gpt-4.1-mini' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Invicta selected provider rejected the request');
    expect((error as Error).cause).toBe(cause);
    expect(ledgerMessages).toEqual(['Invicta selected provider rejected the request']);
    expect(mocks.paid).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
});

describe('Invicta subscription compute gate in the adapter (owner rule, Dec 28, 2026)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.available.mockReturnValue(true);
  });

  it('serves a paid-gate job on the GPU tier and meters the served tier to the ledger', async () => {
    mocks.chat.mockResolvedValue({
      content: '{"files":[]}',
      model: 'elevate-admin-runtime',
      inferenceTier: 'gpu',
      usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
    });
    const adapter = createCustomerModelAdapter(db, job,
      { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'standard' },
      INVICTA_CANDIDATE_BUDGETS, { tier: 'gpu' });
    expect(adapter).not.toBeNull();
    expect(adapter!.tier).toBe('gpu');
    const result = await adapter!.invoke(input);
    expect(result.provider).toBe('elevate');
    expect(mocks.chat).toHaveBeenCalledWith(expect.objectContaining({ inferenceTier: 'gpu' }));
    expect(mocks.recordUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actorId: 'fictional-owner', inferenceTier: 'gpu',
    }));
  });

  it('makes deep available only under a paid (GPU) gate', async () => {
    mocks.chat.mockResolvedValue({
      content: '{"files":[]}',
      model: 'elevate-admin-runtime',
      inferenceTier: 'gpu',
      usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
    });
    const deepJob = { ...job, intensity: 'deep' as const };
    const paid = createCustomerModelAdapter(db, deepJob,
      { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'deep' },
      INVICTA_CANDIDATE_BUDGETS, { tier: 'gpu' });
    expect(paid).not.toBeNull();
    expect(await paid!.available()).toBe(true);
    const result = await paid!.invoke({ ...input, intensity: 'deep' });
    expect(result.provider).toBe('elevate');

    const standard = createCustomerModelAdapter(db, deepJob,
      { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'deep' },
      INVICTA_CANDIDATE_BUDGETS, { tier: 'cpu' });
    expect(standard).not.toBeNull();
    expect(await standard!.available()).toBe(false);
  });

  it('serves a standard-gate job on the CPU tier only and meters cpu', async () => {
    mocks.chat.mockResolvedValue({
      content: '{"files":[]}',
      model: 'elevate-admin-runtime',
      inferenceTier: 'cpu',
      usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
    });
    const adapter = createCustomerModelAdapter(db, job,
      { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'standard' },
      INVICTA_CANDIDATE_BUDGETS, { tier: 'cpu' });
    expect(adapter).not.toBeNull();
    expect(adapter!.tier).toBe('cpu');
    await adapter!.invoke(input);
    expect(mocks.chat).toHaveBeenCalledWith(expect.objectContaining({ inferenceTier: 'cpu' }));
    expect(mocks.recordUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      inferenceTier: 'cpu',
    }));
  });

  it('defaults to the CPU tier when no gate is passed — the GPU never wakes by omission', async () => {
    const adapter = createCustomerModelAdapter(db, job,
      { provider: 'elevate', model: 'elevate-admin-runtime', intensity: 'standard' });
    expect(adapter).not.toBeNull();
    expect(adapter!.tier).toBe('cpu');
  });
});

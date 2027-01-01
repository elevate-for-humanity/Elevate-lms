// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * Browser lane admission proofs (Dec 26, 2026): a browser job is
 * admitted only when the Studio browser runtime reports ready, at
 * the credit policy's flat browser_job rate (5) carried by the
 * atomic RPC receipt; a down runtime and an unproven model are both
 * refused before any charge; and an idempotent retry returns the
 * original receipt without a second admission.
 */

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), prior: vi.fn() }));

vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => undefined }));
vi.mock('@/lib/invicta/credits', () => ({
  getInvictaCreditBalance: async () => 25,
  getInvictaWorkCreditBalance: async () => 25,
}));

import { admitCustomerBrowserJob } from '@/lib/invicta/customer-browser-admission';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';

type FailedResult = Extract<DirectInvictaJobResult, { ok: false }>;

const USER = '00000000-0000-0000-0000-0000000000aa';
const REQUEST = '00000000-0000-0000-0000-0000000000bb';
const RUN = '00000000-0000-0000-0000-0000000000cc';
const RECEIPT = '00000000-0000-0000-0000-0000000000dd';
const GOAL = 'Check the supplier portal and report the newest invoice total.';

const READY_HEALTH = {
  service: 'studio-browser', engine: 'direct-cdp-chromium',
  ok: true, ready: true, browserConnected: true, browserState: 'ready',
  providerAuthStorage: { ready: true }, terminalRecovery: { ready: true },
  browserWorkspaceRecovery: { ready: true }, workspaceRecovery: { ready: true },
};

function fakeDb() {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq']) chain[m] = () => chain;
  chain.maybeSingle = async () => mocks.prior();
  return {
    from: () => chain,
    rpc: async (fn: string, args: Record<string, unknown>) => mocks.rpc(fn, args),
  } as never;
}

const realFetch = globalThis.fetch;
function stubHealth(response: { ok: boolean; body: unknown }) {
  globalThis.fetch = vi.fn(async () => ({
    ok: response.ok, json: async () => response.body,
  })) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STUDIO_BROWSER_URL = 'http://browser.internal:8080';
  process.env.STUDIO_BROWSER_PUBLIC_URL = 'http://browser.internal:8080';
  process.env.STUDIO_BROWSER_SECRET = 'test-secret';
  mocks.prior.mockResolvedValue({ data: null, error: null });
  mocks.rpc.mockResolvedValue({
    data: {
      status: 'accepted', run_id: RUN, credit_receipt_id: RECEIPT, credit_cost: 5,
      scope: { user_id: USER, workspace_id: null }, state: 'reserved', duplicate: false,
    },
    error: null,
  });
  stubHealth({ ok: true, body: READY_HEALTH });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.STUDIO_BROWSER_URL;
  delete process.env.STUDIO_BROWSER_PUBLIC_URL;
  delete process.env.STUDIO_BROWSER_SECRET;
});

describe('admitCustomerBrowserJob', () => {
  it('admits at the flat browser_job rate when the runtime reports ready', async () => {
    const result = await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.kind).toBe('browser');
    expect(result.creditCost).toBe(5);
    expect(result.runId).toBe(RUN);
    expect(result.plan.id).toBe('invicta-browser:' + REQUEST);
    expect(result.plan.stepCount).toBe(3);
    expect(mocks.rpc).toHaveBeenCalledWith('admit_invicta_browser_job_v2', {
      p_user_id: USER, p_request_id: REQUEST, p_goal: GOAL, p_model: 'elevate', p_intensity: 'standard',
      p_tier: 'browse', p_vault_item_id: null,
    });
  });

  it('refuses before any charge when the browser runtime is not ready', async () => {
    stubHealth({ ok: false, body: { service: 'studio-browser', engine: 'direct-cdp-chromium', ok: false, ready: false } });
    const result = await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('BROWSER_RUNTIME_UNAVAILABLE');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses an unproven model before the runtime check and before any charge', async () => {
    const result = await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'gemini-flash', intensity: 'standard',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('SELECTED_MODEL_UNAVAILABLE');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns the original receipt on an idempotent retry without a second admission', async () => {
    mocks.prior.mockResolvedValue({
      data: {
        run_id: RUN, scope: { user_id: USER, workspace_id: null }, goal: GOAL,
        model_id: 'elevate', intensity: 'standard', credit_receipt_id: RECEIPT,
        credit_cost: 5, state: 'executing',
      },
      error: null,
    });
    const result = await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.runId).toBe(RUN);
    expect(result.creditCost).toBe(5);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('surfaces an insufficient-credits receipt without admitting', async () => {
    mocks.rpc.mockResolvedValue({ data: { status: 'insufficient_credits' }, error: null });
    const result = await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('INSUFFICIENT_CREDITS');
    expect((result as FailedResult).status).toBe(403);
  });
});

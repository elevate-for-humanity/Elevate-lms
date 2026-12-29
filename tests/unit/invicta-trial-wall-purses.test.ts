// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * Trial-wall purse proofs (Dec 28, 2026): the two Invicta credit
 * purses never pool (owner ruling), so an INSUFFICIENT_CREDITS
 * refusal must name the purse that is actually exhausted and carry
 * that purse's buy call to action. The live walk proved the defect:
 * a trial account that exhausted its 20 REGULAR credits was told
 * "Buy work credits" and routed to ?reason=work-credits under a
 * "Your Browser work credits are used up" banner, while its work
 * purse was never spent. These tests pin the corrected behavior at
 * every layer: the CTA resolver, the Studio (regular-purse)
 * admission, and the Browser (work-purse) admission.
 */

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), prior: vi.fn() }));

vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => undefined }));
vi.mock('@/lib/invicta/credits', () => ({
  getInvictaCreditBalance: async () => 0,
  getInvictaWorkCreditBalance: async () => 0,
}));

import {
  INVICTA_REGULAR_CREDITS_BUY_CTA,
  INVICTA_WORK_CREDITS_BUY_CTA,
  invictaInsufficientCreditsCta,
} from '@/lib/invicta/credit-policy';
import { admitCustomerPlatformJob } from '@/lib/invicta/customer-platform-admission';
import { admitCustomerBrowserJob } from '@/lib/invicta/customer-browser-admission';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';

type FailedResult = Extract<DirectInvictaJobResult, { ok: false }>;

const USER = '00000000-0000-0000-0000-0000000000aa';
const REQUEST = '00000000-0000-0000-0000-0000000000bb';
const GOAL = 'Build a one-page site for my bakery.';

function fakeDb() {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq']) chain[m] = () => chain;
  chain.maybeSingle = async () => mocks.prior();
  return {
    from: () => chain,
    rpc: async (fn: string, args: Record<string, unknown>) => mocks.rpc(fn, args),
  } as never;
}

const READY_HEALTH = {
  service: 'studio-browser', engine: 'direct-cdp-chromium',
  ok: true, ready: true, browserConnected: true, browserState: 'ready',
  providerAuthStorage: { ready: true }, terminalRecovery: { ready: true },
  browserWorkspaceRecovery: { ready: true }, workspaceRecovery: { ready: true },
};

const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STUDIO_BROWSER_URL = 'http://browser.internal:8080';
  process.env.STUDIO_BROWSER_PUBLIC_URL = 'http://browser.internal:8080';
  process.env.STUDIO_BROWSER_SECRET = 'test-secret';
  mocks.prior.mockResolvedValue({ data: null, error: null });
  mocks.rpc.mockResolvedValue({ data: { status: 'insufficient_credits' }, error: null });
  globalThis.fetch = vi.fn(async () => ({
    ok: true, json: async () => READY_HEALTH,
  })) as never;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.STUDIO_BROWSER_URL;
  delete process.env.STUDIO_BROWSER_PUBLIC_URL;
  delete process.env.STUDIO_BROWSER_SECRET;
});

describe('invictaInsufficientCreditsCta', () => {
  it('offers regular credit packs for a regular-purse refusal', () => {
    const cta = invictaInsufficientCreditsCta({ purse: 'regular', upgradeUrl: INVICTA_REGULAR_CREDITS_BUY_CTA.url });
    expect(cta.href).toBe('/store/apps/invicta?reason=credits');
    expect(cta.label).toBe('Buy credits');
  });

  it('offers work credit packs only for a work-purse refusal', () => {
    const cta = invictaInsufficientCreditsCta({ purse: 'work', upgradeUrl: INVICTA_WORK_CREDITS_BUY_CTA.url });
    expect(cta.href).toBe('/store/apps/invicta?reason=work-credits');
    expect(cta.label).toBe('Buy work credits');
  });

  it('defaults to the regular purse when the refusal names none', () => {
    const cta = invictaInsufficientCreditsCta({});
    expect(cta.href).toBe(INVICTA_REGULAR_CREDITS_BUY_CTA.url);
    expect(cta.label).toBe(INVICTA_REGULAR_CREDITS_BUY_CTA.label);
  });
});

describe('admitCustomerPlatformJob on an empty regular purse', () => {
  it('refuses naming the REGULAR purse with the regular buy CTA', async () => {
    const result = (await admitCustomerPlatformJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    })) as FailedResult;
    expect(result.ok).toBe(false);
    expect(result.code).toBe('INSUFFICIENT_CREDITS');
    expect(result.purse).toBe('regular');
    expect(result.upgradeUrl).toBe('/store/apps/invicta?reason=credits');
    expect(result.error).toContain('regular credits');
    expect(result.error).not.toContain('work credits are used up');
    expect(mocks.rpc).toHaveBeenCalledWith('admit_invicta_platform_job_v1', expect.anything());
  });
});

describe('admitCustomerBrowserJob on an empty work purse', () => {
  it('refuses naming the WORK purse with the work buy CTA', async () => {
    const result = (await admitCustomerBrowserJob(fakeDb(), USER, {
      requestId: REQUEST, goal: GOAL, model: 'elevate', intensity: 'standard',
    })) as FailedResult;
    expect(result.ok).toBe(false);
    expect(result.code).toBe('INSUFFICIENT_CREDITS');
    expect(result.purse).toBe('work');
    expect(result.upgradeUrl).toBe('/store/apps/invicta?reason=work-credits');
    expect(result.error).toContain('work credits');
  });
});

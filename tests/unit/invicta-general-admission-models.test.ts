// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * General-lane admission model gate (Dec 26, 2026): every model in the
 * catalog the studio picker offers — the owned Elevate engine plus
 * Gemini, OpenAI and both Cloudflare Workers AI profiles — is admitted
 * into the general lane (preflight + the atomic admission RPC, which
 * also seeds the customer's paid-inference scope policy for external
 * models). A selection with no catalog route is refused with
 * SELECTED_MODEL_UNAVAILABLE before preflight, before the RPC and
 * before any charge.
 */

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  preflight: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/invicta/provisioning', () => ({ getInvictaWorkspace: mocks.workspace }));
vi.mock('@/lib/connections/service', () => ({
  getConnectionCredentialForUser: async () => ({ token: 'fixture', externalAccountLogin: 'alice', externalAccountId: '1' }),
}));
vi.mock('@/lib/invicta/customer-workspace-inspection', () => ({
  inspectCustomerWorkspace: async () => ({ repo: 'alice/invicta-workspace', project_ref: 'a'.repeat(20), commit: 'b'.repeat(40) }),
}));
vi.mock('@/lib/invicta/customer-general-store', () => ({ createCustomerGeneralStore: () => ({}) }));
vi.mock('@/lib/invicta/customer-model-adapter', () => ({ createCustomerModelAdapter: () => null }));
vi.mock('@/lib/invicta/customer-general-executor', () => ({ preflightCustomerGeneralJob: mocks.preflight }));
vi.mock('@/lib/invicta/credits', () => ({ getInvictaCreditBalance: async () => 23 }));

import { admitCustomerGeneralJob } from '@/lib/invicta/customer-general-admission';
import { INVICTA_MODELS, type InvictaModelId } from '@/lib/invicta/model-catalog';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';

// The repo compiles with strictNullChecks off, under which TypeScript
// does not narrow this result union on the false discriminant; the
// failure-side assertions go through an explicit Extract instead.
type FailedResult = Extract<DirectInvictaJobResult, { ok: false }>;

const USER = '00000000-0000-0000-0000-0000000000aa';
const REQUEST = '00000000-0000-0000-0000-0000000000bb';
const RUN = '00000000-0000-0000-0000-0000000000ff';
const RECEIPT = '00000000-0000-0000-0000-0000000000dd';

function fakeDb() {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  return { from: () => chain, rpc: mocks.rpc } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue({
    id: '00000000-0000-0000-0000-0000000000cc', status: 'ready',
    github_connected: true, supabase_connected: true,
    github_repo_full_name: 'alice/invicta-workspace', supabase_project_ref: 'a'.repeat(20),
  });
  mocks.preflight.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({
    data: {
      status: 'accepted', run_id: RUN, credit_cost: 2, credit_receipt_id: RECEIPT, state: 'reserved',
      scope: { user_id: USER, workspace_id: '00000000-0000-0000-0000-0000000000cc', repo: 'alice/invicta-workspace', project_ref: 'a'.repeat(20) },
    },
    error: null,
  });
});

describe('admitCustomerGeneralJob model gate', () => {
  it.each(INVICTA_MODELS.map((model) => model.id))('admits the catalog model %s through preflight and the admission RPC', async (modelId) => {
    const result = await admitCustomerGeneralJob(fakeDb(), USER, {
      requestId: REQUEST, goal: 'Build my bakery a one-page website',
      model: modelId as InvictaModelId, intensity: 'standard',
    });
    expect(result.ok).toBe(true);
    expect(mocks.preflight).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('admit_invicta_general_job_v1', {
      p_user_id: USER, p_request_id: REQUEST,
      p_goal: 'Build my bakery a one-page website', p_model: modelId, p_intensity: 'standard',
    });
    if (result.ok) {
      expect(result.model).toBe(modelId);
      expect(result.creditCost).toBe(2);
    }
  });

  it('refuses a selection with no catalog route before preflight, the RPC, or any charge', async () => {
    const result = await admitCustomerGeneralJob(fakeDb(), USER, {
      requestId: REQUEST, goal: 'Build my bakery a one-page website',
      model: 'gpt-5-ultra' as InvictaModelId, intensity: 'standard',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('SELECTED_MODEL_UNAVAILABLE');
    expect(mocks.preflight).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

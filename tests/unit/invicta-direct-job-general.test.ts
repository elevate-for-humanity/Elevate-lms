// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * Direct-job boundary for the general lane (Dec 26, 2026; platform
 * lane Dec 27, 2026): a general studio job is admitted into the
 * general executor lane when the customer's workspace is ready; when
 * it is not connected, the job is admitted into the Invicta platform
 * lane and runs in an Invicta-provided workspace — a studio job never
 * waits on a connection. Parking remains only for the inspection and
 * candidate paths. Browser jobs route to the browser lane
 * (customer-browser-admission) and never park — browser work needs no
 * connected workspace; and the free workspace inspection still routes
 * to its own admission.
 */

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  workspace: vi.fn(),
  admitGeneral: vi.fn(),
  admitPlatform: vi.fn(),
  admitCandidate: vi.fn(),
  admitBrowser: vi.fn(),
}));

vi.mock('@/lib/invicta/access', () => ({ getInvictaAccess: mocks.access }));
vi.mock('@/lib/invicta/provisioning', () => ({ getInvictaWorkspace: mocks.workspace }));
vi.mock('@/lib/invicta/credits', () => ({ getInvictaCreditBalance: async () => 25 }));
vi.mock('@/lib/invicta/sessions', () => ({ getInvictaSessionLimit: async () => 3 }));
vi.mock('@/lib/invicta/hub', () => ({ recordChatMessage: async () => undefined }));
vi.mock('@/lib/invicta/customer-general-admission', () => ({ admitCustomerGeneralJob: mocks.admitGeneral }));
vi.mock('@/lib/invicta/customer-platform-admission', () => ({ admitCustomerPlatformJob: mocks.admitPlatform }));
vi.mock('@/lib/invicta/customer-candidate-admission', () => ({ admitCustomerSourceCandidate: mocks.admitCandidate }));
vi.mock('@/lib/invicta/customer-browser-admission', () => ({ admitCustomerBrowserJob: mocks.admitBrowser }));

import { directInvictaJob, type DirectInvictaJobResult } from '@/lib/invicta/direct-job';

// The repo compiles with strictNullChecks off, under which TypeScript
// does not narrow this result union on the false discriminant; the
// failure-side assertions go through an explicit Extract instead.
type FailedResult = Extract<DirectInvictaJobResult, { ok: false }>;

const USER = '00000000-0000-0000-0000-0000000000aa';
const REQUEST = '00000000-0000-0000-0000-0000000000bb';
const READY_WORKSPACE = {
  id: '00000000-0000-0000-0000-0000000000cc', user_id: USER, status: 'ready',
  github_connected: true, supabase_connected: true,
  github_repo_full_name: 'alice/invicta-workspace', supabase_project_ref: 'a'.repeat(20),
  supabase_project_name: 'invicta-workspace',
};
const UNCONNECTED_WORKSPACE = { ...READY_WORKSPACE, github_connected: false, github_repo_full_name: null };

function fakeDb() {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'insert', 'update', 'order', 'limit']) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.single = async () => ({ data: { id: '00000000-0000-0000-0000-0000000000dd' }, error: null });
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
  return {
    from: () => chain,
    rpc: async (fn: string) => {
      if (fn === 'admit_invicta_workspace_inspection_v1') {
        return {
          data: {
            status: 'accepted', run_id: '00000000-0000-0000-0000-0000000000ee', plan_id: 'invicta-inspect:' + REQUEST,
            plan_status: 'planning',
            scope: { user_id: USER, repo: 'alice/invicta-workspace', project_ref: 'a'.repeat(20) },
          },
          error: null,
        };
      }
      throw new Error('Unexpected rpc ' + fn);
    },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ allowed: true, isAdmin: false, status: 'active', plan: 'pro' });
  mocks.admitGeneral.mockResolvedValue({
    ok: true, runId: '00000000-0000-0000-0000-0000000000ff', kind: 'studio', creditCost: 2,
    creditBalance: 23, model: 'elevate', intensity: 'standard', environment: 'auto',
    plan: { id: 'invicta-general:' + REQUEST, goal: 'Build my bakery a one-page website', status: 'pending', stepCount: 3, steps: [] },
    target: { repo: 'alice/invicta-workspace', repoUrl: 'https://github.com/alice/invicta-workspace', supabaseProjectRef: 'a'.repeat(20), supabaseProjectName: null },
  });
  mocks.admitPlatform.mockResolvedValue({
    ok: true, runId: '00000000-0000-0000-0000-0000000000ff', kind: 'studio', creditCost: 2,
    creditReceiptId: '00000000-0000-0000-0000-0000000000dd',
    creditBalance: 23, model: 'elevate', intensity: 'standard', environment: 'auto',
    plan: {
      id: 'invicta-platform:' + REQUEST, goal: 'Build my bakery a one-page website', status: 'pending', stepCount: 3,
      steps: [
        { order: 1, title: 'Plan the job', runner: 'invicta-customer-platform', status: 'pending' },
        { order: 2, title: 'Write the files to your Invicta workspace', runner: 'invicta-customer-platform', status: 'pending' },
        { order: 3, title: 'Verify the files by readback', runner: 'invicta-customer-platform', status: 'pending' },
      ],
    },
    target: { repo: null, repoUrl: null, supabaseProjectRef: null, supabaseProjectName: null },
  });
});

describe('directInvictaJob general lane', () => {
  it('admits a general studio job into the general lane when the workspace is ready', async () => {
    mocks.workspace.mockResolvedValue(READY_WORKSPACE);
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Build my bakery a one-page website', kind: 'studio', requestId: REQUEST,
    });
    expect(result.ok).toBe(true);
    expect(mocks.admitGeneral).toHaveBeenCalledWith(expect.anything(), USER, {
      requestId: REQUEST, goal: 'Build my bakery a one-page website', model: 'elevate', intensity: 'standard',
    });
  });

  it('admits a general studio job into the platform lane when the workspace is not connected — no connection needed, no parking', async () => {
    mocks.workspace.mockResolvedValue(UNCONNECTED_WORKSPACE);
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Build my bakery a one-page website', kind: 'studio', requestId: REQUEST,
    });
    expect(result.ok).toBe(true);
    expect(mocks.admitPlatform).toHaveBeenCalledWith(expect.anything(), USER, {
      requestId: REQUEST, goal: 'Build my bakery a one-page website', model: 'elevate', intensity: 'standard',
    });
    expect(mocks.admitGeneral).not.toHaveBeenCalled();
  });

  it('routes a browser job to the browser lane', async () => {
    mocks.workspace.mockResolvedValue(READY_WORKSPACE);
    mocks.admitBrowser.mockResolvedValue({
      ok: true, runId: '00000000-0000-0000-0000-0000000000ff', kind: 'browser', creditCost: 5,
      creditBalance: 20, model: 'elevate', intensity: 'standard', environment: 'auto',
      plan: { id: 'invicta-browser:' + REQUEST, goal: 'Check the supplier portal', status: 'pending', stepCount: 3, steps: [] },
      target: { repo: null, repoUrl: null, supabaseProjectRef: null, supabaseProjectName: null },
    });
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Check the supplier portal and report the newest invoice total', kind: 'browser', requestId: REQUEST,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.kind).toBe('browser');
    expect(mocks.admitBrowser).toHaveBeenCalledWith(expect.anything(), USER, {
      requestId: REQUEST, goal: 'Check the supplier portal and report the newest invoice total', model: 'elevate', intensity: 'standard',
      tier: 'browse', vaultItemId: null,
    });
    expect(mocks.admitGeneral).not.toHaveBeenCalled();
  });

  it('admits a browser job even when the workspace is not connected — browser work never parks', async () => {
    mocks.workspace.mockResolvedValue(UNCONNECTED_WORKSPACE);
    mocks.admitBrowser.mockResolvedValue({
      ok: true, runId: '00000000-0000-0000-0000-0000000000ff', kind: 'browser', creditCost: 5,
      creditBalance: 20, model: 'elevate', intensity: 'standard', environment: 'auto',
      plan: { id: 'invicta-browser:' + REQUEST, goal: 'Check the supplier portal', status: 'pending', stepCount: 3, steps: [] },
      target: { repo: null, repoUrl: null, supabaseProjectRef: null, supabaseProjectName: null },
    });
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Check the supplier portal and report the newest invoice total', kind: 'browser', requestId: REQUEST,
    });
    expect(result.ok).toBe(true);
    expect(mocks.admitBrowser).toHaveBeenCalledOnce();
  });

  it('refuses a browser job that asks to launch an environment, before admission', async () => {
    mocks.workspace.mockResolvedValue(READY_WORKSPACE);
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Check the supplier portal and report the newest invoice total', kind: 'browser', requestId: REQUEST,
      environment: 'static-site',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('BROWSER_SCOPE_REQUIRED');
    expect(mocks.admitBrowser).not.toHaveBeenCalled();
  });

  it('refuses a general job that asks to launch an environment, before admission', async () => {
    mocks.workspace.mockResolvedValue(READY_WORKSPACE);
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Build my bakery a one-page website', kind: 'studio', requestId: REQUEST,
      environment: 'static-site',
    });
    expect(result.ok).toBe(false);
    expect((result as FailedResult).code).toBe('GENERAL_SCOPE_REQUIRED');
    expect(mocks.admitGeneral).not.toHaveBeenCalled();
  });

  it('still routes the free workspace inspection to its own admission, not the general lane', async () => {
    mocks.workspace.mockResolvedValue(READY_WORKSPACE);
    const result = await directInvictaJob(fakeDb(), USER, {
      goal: 'Verify my workspace (read only)', kind: 'studio', requestId: REQUEST,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.creditCost).toBe(0);
    expect(mocks.admitGeneral).not.toHaveBeenCalled();
  });
});

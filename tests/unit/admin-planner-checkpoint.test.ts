import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({
  admin: vi.fn(), prepare: vi.fn(), failed: vi.fn(), verified: vi.fn(), sync: vi.fn(), retry: vi.fn(),
  createTask: vi.fn(), receipt: null as Record<string, unknown> | null,
  runUpdate: vi.fn(), memoryWrites: 0, failWrite: 0, taskStatus: 'completed', taskError: null as string | null, attempts: 1, payload: { ok: true } as Record<string, unknown>,
}));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: async () => ({ id: 'admin', effectiveRoles: ['admin'] }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/studio/master-runtime', () => ({ prepareMasterStudioPlan: mocks.prepare }));
vi.mock('@/lib/platform/events', () => ({ emitEvent: async () => {} }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/devstudio/os/task-runner', () => ({ createAiTask: mocks.createTask, runTaskExecution: mocks.retry }));
vi.mock('@/lib/platform/orchestration/context-service', () => ({ loadSharedContext: async () => null }));
vi.mock('@/lib/ai/tools/registry', () => ({ getAITool: () => ({ idempotent: true, classification: 'read' }) }));
vi.mock('@/lib/utils/siteUrl', () => ({ getAdminUrl: () => 'https://admin.example.test' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/devstudio/studio-run', () => ({
  bindCanonicalTask: async () => {}, ensureCanonicalStudioRun: async () => ({ id: 'run', stepIds: new Map([['s1', 'step']]) }),
  startCanonicalStudioStep: async () => 'step', syncCanonicalStudioRunCheckpoint: mocks.sync,
  readOwnedStudioCheckpoint: async () => null, refreshCanonicalStudioTaskCheckpoint: async () => {},
  verifyCanonicalStudioStep: mocks.verified, failCanonicalStudioStep: mocks.failed,
}));
import { POST } from '@/apps/admin/app/api/admin/dev-studio/plan/route';
beforeEach(() => {
  vi.clearAllMocks(); mocks.memoryWrites = 0; mocks.failWrite = 0; mocks.payload = { ok: true };
  mocks.createTask.mockResolvedValue({id: 'task'}); mocks.receipt = null;
  mocks.taskStatus = 'completed'; mocks.taskError = null; mocks.attempts = 1; mocks.retry.mockReset(); mocks.sync.mockReset();
  mocks.prepare.mockImplementation(() => ({ id: 'plan', goal: 'Audit the Course Builder', status: 'pending', created_at: '', steps: [{ id: 's1', order: 1, title: 'Health', command: 'Check health', status: 'pending' }] }));
  mocks.admin.mockResolvedValue({ from: (table: string) => {
    // The route's actor is a platform admin (apiRequireDevStudio above);
    // the Invicta job gate reads the same fact from the profiles row and
    // bypasses metering for admins, so the planner flow is unmetered here.
    if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' }, error: null }) }) }) };
    if (table === 'execution_controls') return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
    if (table === 'studio_runs') return { update: (value: unknown) => { mocks.runUpdate(value); return { eq: async () => ({ error: null }) }; } };
    if (table === 'ai_tasks') {
      const lookup = {
        eq: () => lookup,
        maybeSingle: async () => ({ data: { id: 'task', status: mocks.taskStatus, tool_name: 'devstudio.health', tool_output: mocks.payload, result_json: mocks.receipt, attempts: mocks.attempts, error_message: mocks.taskError }, error: null }),
      };
      return { select: () => lookup };
    }
    if (table === 'ai_memory') {
      const lookup: Record<string, unknown> = {};
      lookup.eq = () => lookup; lookup.is = () => lookup; lookup.maybeSingle = async () => ({ data: null, error: null });
      return { select: () => lookup, insert: async () => { mocks.memoryWrites += 1; return { error: mocks.memoryWrites === mocks.failWrite ? new Error('checkpoint unavailable') : null }; } };
    }
    throw new Error(`Unexpected table ${table}`);
  } });
});
const execute = async () => (await POST(new NextRequest('https://admin.example.test/api/admin/dev-studio/plan', { method: 'POST', body: JSON.stringify({ goal: 'Audit the Course Builder' }) }))).text();
describe('planner execution and checkpoint reporting', () => {
  it('persists a required failure before reporting the final failed checkpoint', async () => {
    mocks.payload = { ok: false, message: 'Provider unavailable' };
    const text = await execute();
    expect(mocks.failed).toHaveBeenCalled();
    expect(mocks.verified).not.toHaveBeenCalled();
    expect(mocks.sync.mock.calls.at(-1)?.[2].status).toBe('failed');
    expect(text).toContain('failed verification');
  });
  it('does not retry a terminal completed task whose payload failed verification', async () => {
    mocks.payload = { ok: false, error: 'temporary timeout', statusCode: 503 };
    const text = await execute();
    expect(mocks.retry).not.toHaveBeenCalled();
    expect(mocks.failed).toHaveBeenCalled();
    expect(text).toContain('failed verification');
    expect(text).not.toContain('Recovery did not advance');
  });
  it('retries a genuinely failed idempotent task using its recorded attempt', async () => {
    mocks.taskStatus = 'failed';
    mocks.taskError = 'temporary timeout';
    mocks.retry.mockImplementation(async () => {
      mocks.taskStatus = 'completed';
      mocks.taskError = null;
      mocks.attempts += 1;
    });
    const text = await execute();
    expect(mocks.retry).toHaveBeenCalledExactlyOnceWith(
      expect.anything(), 'task', 'admin', expect.objectContaining({ expectedRetryAttempt: 1 }),
    );
    expect(mocks.verified).toHaveBeenCalledOnce();
    expect(text).toContain('Completed and verified: 1/1');
  });
  it('does not relabel a verified task as failed execution when saving its checkpoint fails', async () => {
    mocks.sync.mockImplementation(async (_db, _run, _plan, finalize) => {
      if (finalize !== false) throw new Error('checkpoint unavailable');
    });
    const text = await execute();
    expect(mocks.verified).toHaveBeenCalledOnce();
    expect(mocks.failed).not.toHaveBeenCalled();
    expect(mocks.runUpdate).not.toHaveBeenCalled();
    expect(text).not.toContain('Completed and verified:');
    expect(text).toContain('checkpoint save failed');
    expect(text).not.toContain('Step 1 failed:');
    expect(text).toContain('"status":"failed"');
  });
  it('reports success only after all steps and durable checkpoints pass', async () => {
    const text = await execute();
    expect(mocks.verified).toHaveBeenCalledOnce();
    expect(mocks.sync.mock.calls.at(-1)?.[2].status).toBe('done');
    expect(text).toContain('Completed and verified: 1/1');
    expect(mocks.runUpdate).not.toHaveBeenCalled();
    expect(text).not.toContain('Verified role:');
  });

  it.each([['ai-developer','LIZZY'],['zora','PARIS']])('does not credit fallback or mismatched operators', async (slug, agent) => {
    mocks.receipt = {tool:'devstudio.health',status:'completed',executed:true,operator_slug:slug,tool_run:{id:'run',agent}};
    expect(await execute()).not.toContain('Verified role:');
  });
  it('does not credit historical assignment-derived roles without a tool audit record', async () => {
    mocks.receipt = {tool: 'devstudio.health', status: 'completed', executed: true, capability_role: 'ZORA'};
    expect(await execute()).not.toContain('Verified role:');
    expect(mocks.verified.mock.calls[0]?.[3]).not.toHaveProperty('capability_role');
  });

  it('passes the planned role into dispatch and reports the role on the verified tool receipt', async () => {
    mocks.prepare.mockReturnValueOnce({id: 'plan', goal: 'Audit health', status: 'pending', steps: [
      {id: 's1', order: 1, title: 'Health', command: 'Check health', runner: 'ZORA', status: 'pending'},
    ]});
    mocks.receipt = {tool: 'devstudio.health', status: 'completed', executed: true, operator_slug: 'zora', tool_run: { id: 'recorded-run', agent: 'ZORA' }};
    const text = await execute();
    expect(mocks.createTask).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({agentSlug: 'zora', studioRunId: 'run'}), expect.anything());
    expect(mocks.verified.mock.calls[0]?.[3]).toMatchObject({capability_role: 'ZORA', tool: 'devstudio.health'});
    expect(text).toContain('Verified role: ZORA');
  });
});

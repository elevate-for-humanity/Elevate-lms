import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { AIAgent } from '@/lib/ai/types';
import {
  DelegationRouter, OutOfRoleAssignmentError,
  InMemorySharedMemory, MemoryScopeError, SupabaseSharedMemory,
  SharedChatSurface,
  addContribution, createConsolidatedResult, isComplete, missingRoles,
  CANONICAL_AGENT_NAMES, ROLE_AGENT,
} from '@/lib/ai/unified';

const scopeA = { tenantId: 'tenant-1', userId: 'user-a' };
const scopeB = { tenantId: 'tenant-1', userId: 'user-b' };
const scopeOtherTenant = { tenantId: 'tenant-2', userId: 'user-a' };

describe('cross-agent memory recall (Line 6)', () => {
  it('fact written via Paris path is read via Ellie/Lizzy/Zora paths', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    await surface.remember(scopeA, 'student:program', 'HVAC EPA 608', AIAgent.PARIS);
    // Same store, same scope — the asking agent does not change the result.
    for (const _agent of [AIAgent.ELLIE, AIAgent.LIZZY, AIAgent.ZORA]) {
      expect(await surface.recall(scopeA, 'student:program')).toBe('HVAC EPA 608');
    }
    const entry = await surface.memory.read(scopeA, 'student:program');
    expect(entry?.writtenBy).toBe(AIAgent.PARIS);
  });
});

describe('tenant/user isolation (Dec 7 holder-context leak class)', () => {
  it('same key in another user or tenant scope is invisible', async () => {
    const mem = new InMemorySharedMemory();
    await mem.write(scopeA, 'k', 'A-secret', AIAgent.PARIS);
    expect((await mem.read(scopeA, 'k'))?.value).toBe('A-secret');
    expect(await mem.read(scopeB, 'k')).toBeNull();
    expect(await mem.read(scopeOtherTenant, 'k')).toBeNull();
    expect(await mem.list(scopeB)).toEqual([]);
  });

  it('refuses missing/blank scope — no global or ambient fallback', async () => {
    const mem = new InMemorySharedMemory();
    await expect(mem.write({ tenantId: '', userId: 'u' }, 'k', 1, AIAgent.PARIS)).rejects.toBeInstanceOf(MemoryScopeError);
    await expect(mem.read({ tenantId: 't', userId: ' ' }, 'k')).rejects.toBeInstanceOf(MemoryScopeError);
    await expect(mem.read(undefined as never, 'k')).rejects.toBeInstanceOf(MemoryScopeError);
  });
});

describe('role-routing table (Line 7)', () => {
  it('repair→Paris, check→Ellie, produce→Lizzy, verify→Zora', () => {
    const router = new DelegationRouter();
    expect(router.routingTable()).toEqual({
      repair: AIAgent.PARIS, check: AIAgent.ELLIE,
      produce: AIAgent.LIZZY, verify: AIAgent.ZORA,
    });
    expect(ROLE_AGENT.verify).toBe(AIAgent.ZORA);
    for (const [role, agent] of Object.entries(router.routingTable())) {
      const d = router.delegate(role as keyof typeof ROLE_AGENT);
      expect(d.agent).toBe(agent);
      expect(d.registryAgentId).toBeTruthy();
    }
  });

  it('no agent is label-only once the Items 1-4 engines are wired (2026-12-13)', () => {
    // Before the executors wiring, Lizzy and Zora were pinned here as
    // engine seams. Their engines exist and are registered on the shared
    // surface by lib/ai/unified/executors.ts, so no delegation reports a
    // seam any longer.
    const router = new DelegationRouter();
    expect(router.delegate('produce').engineSeam).toBe(false);
    expect(router.delegate('verify').engineSeam).toBe(false);
    expect(router.delegate('repair').engineSeam).toBe(false);
    expect(router.delegate('check').engineSeam).toBe(false);
  });
});

describe('out-of-role refusal', () => {
  it('throws for every mismatched assignment, including ROUTER', () => {
    const router = new DelegationRouter();
    expect(() => router.assign('repair', AIAgent.LIZZY)).toThrow(OutOfRoleAssignmentError);
    expect(() => router.assign('verify', AIAgent.ELLIE)).toThrow(OutOfRoleAssignmentError);
    expect(() => router.assign('check', AIAgent.ZORA)).toThrow(OutOfRoleAssignmentError);
    expect(() => router.assign('produce', AIAgent.ROUTER)).toThrow(OutOfRoleAssignmentError);
    expect(router.assign('repair', AIAgent.PARIS).agent).toBe(AIAgent.PARIS);
    // PARS alias canonicalizes to PARIS.
    expect(router.assign('repair', AIAgent.PARS).agent).toBe(AIAgent.PARIS);
  });

  it('consolidated record also refuses a wrong-agent contribution', () => {
    const r = createConsolidatedResult('t1', scopeA, 'x');
    expect(() => addContribution(r, 'verify', AIAgent.PARIS, 'ok', { verdict: 'pass' })).toThrow();
  });
});

describe('consolidated result completeness (Line 7)', () => {
  it('complete only with all four roles + Zora verdict', () => {
    const r = createConsolidatedResult('t1', scopeA, 'Build thing');
    expect(isComplete(r)).toBe(false);
    addContribution(r, 'repair', AIAgent.PARIS, 'fixed');
    addContribution(r, 'check', AIAgent.ELLIE, 'checked');
    addContribution(r, 'produce', AIAgent.LIZZY, 'produced');
    expect(missingRoles(r)).toEqual(['verify']);
    expect(isComplete(r)).toBe(false);
    addContribution(r, 'verify', AIAgent.ZORA, 'verified', { verdict: 'pass' });
    expect(isComplete(r)).toBe(true);
  });

  it('shared surface: no executors -> seam-pending, result stays incomplete', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    const r = await surface.runUnifiedTask('task-seam', scopeA, 'Anything');
    expect(isComplete(r)).toBe(false);
    expect(Object.values(r.contributions).every((c) => c?.status === 'seam-pending')).toBe(true);
  });

  it('shared surface: four registered executors -> one complete consolidated result', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    surface.registerExecutor(AIAgent.PARIS, async () => ({ output: 'repaired' }));
    surface.registerExecutor(AIAgent.ELLIE, async ({ prior }) => ({ output: `checked:${String(prior.repair)}` }));
    surface.registerExecutor(AIAgent.LIZZY, async () => ({ output: 'produced' }));
    surface.registerExecutor(AIAgent.ZORA, async () => ({ output: 'verified', verdict: 'pass' as const }));
    const r = await surface.runUnifiedTask('task-full', scopeA, 'Build a course');
    expect(isComplete(r)).toBe(true);
    expect(r.contributions.check?.output).toBe('checked:repaired');
    expect(surface.getResult(scopeA, 'task-full')).toEqual(r);
    expect(surface.getResult(scopeB, 'task-full')).toBeNull();
  });
});

describe('canonical agent identity (Dec 14, 2026 ELLA/ELLIE proof wrinkle)', () => {
  it('the routing table emits exactly the four canonical agent names', () => {
    expect(Object.values(ROLE_AGENT).sort()).toEqual(['ELLIE', 'LIZZY', 'PARIS', 'ZORA']);
    expect([...CANONICAL_AGENT_NAMES].sort()).toEqual(['ELLIE', 'LIZZY', 'PARIS', 'ZORA']);
    expect(CANONICAL_AGENT_NAMES).not.toContain('ELLA');
  });

  it('a contribution output that mislabels its own agent is corrected to the canonical name', () => {
    const r = createConsolidatedResult('t-names', scopeA, 'Check names');
    addContribution(r, 'check', AIAgent.ELLIE, { agent: 'ELLA', detail: 'checked' });
    expect(r.contributions.check?.agent).toBe(AIAgent.ELLIE);
    expect((r.contributions.check?.output as any).agent).toBe('ELLIE');
    expect((r.contributions.check?.output as any).detail).toBe('checked');
    expect(JSON.stringify(r)).not.toContain('ELLA');
  });

  it('surface run: contributions and memory writes agree on ELLIE even when the executor emits ELLA', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    surface.registerExecutor(AIAgent.PARIS, async () => ({ output: 'repaired' }));
    surface.registerExecutor(AIAgent.ELLIE, async ({ scope, memory }) => {
      await memory.write(scope, 'check:task-names', { agent: 'ELLA', detail: 'check report' }, AIAgent.ELLIE);
      return { output: { agent: 'ELLA', detail: 'check report' } };
    });
    surface.registerExecutor(AIAgent.LIZZY, async () => ({ output: 'produced' }));
    surface.registerExecutor(AIAgent.ZORA, async () => ({ output: 'verified', verdict: 'pass' as const }));
    const r = await surface.runUnifiedTask('task-names', scopeA, 'Check the names');
    expect(isComplete(r)).toBe(true);
    // The result_json side of the proof's failure mode.
    expect(r.contributions.check?.agent).toBe(AIAgent.ELLIE);
    expect((r.contributions.check?.output as any).agent).toBe('ELLIE');
    expect(JSON.stringify(r)).not.toContain('ELLA');
    // The agent_memory side: writtenBy and the value's embedded identity agree.
    const entry = await surface.memory.read(scopeA, 'check:task-names');
    expect(entry?.writtenBy).toBe(AIAgent.ELLIE);
    expect((entry?.value as any).agent).toBe('ELLIE');
    expect(JSON.stringify(entry)).not.toContain('ELLA');
  });
});

describe('session-scoped agent memory and results', () => {
  it('keeps keys, task results, and listings independent for compound identifiers', async () => {
    const surface = new SharedChatSurface();
    const first = { tenantId: 'district::north', userId: 'acct' };
    const other = { tenantId: 'district', userId: 'north::acct' };
    await surface.remember(first, 'subject', 'HVAC', AIAgent.ELLIE);
    expect(await surface.memory.list(other)).toEqual([]);
    expect(await surface.memory.forget(other, 'subject')).toBe(false);
    expect(await surface.recall(first, 'subject')).toEqual('HVAC');
    await surface.runUnifiedTask(' winter ', first, 'workbook');
    expect(surface.getResult(first, ' winter ')?.taskId).toBe('winter');
    expect(surface.getResult(other, 'winter')).toBeNull();
  });

  it('binds executor memory to the task owner', async () => {
    const surface = new SharedChatSurface();
    surface.registerExecutor(AIAgent.ELLIE, async ({ memory }) => {
      await memory.read(scopeB, 'program');
      return { output: 'checked' };
    });
    const result = await surface.runUnifiedTask('scoped', scopeA, 'verify enrollment');
    expect(result.contributions.check?.status).toBe('failed');
  });

  it('keeps the stored result independent of values returned to the caller', async () => {
    const surface = new SharedChatSurface();
    const result = await surface.runUnifiedTask('history', scopeA, 'workbook');
    result.title = 'edited';
    const previous = surface.getResult(scopeA, 'history')!;
    expect(previous.title).toBe('workbook');
    previous.title = 'edited again';
    expect(surface.getResult(scopeA, 'history')?.title).toBe('workbook');
  });

  it('requires a passing verifier for completion and validates the default contribution status', () => {
    const r = createConsolidatedResult('task', scopeA, 'check');
    addContribution(r, 'repair', AIAgent.PARIS, 'repair');
    addContribution(r, 'check', AIAgent.ELLIE, 'check');
    addContribution(r, 'produce', AIAgent.LIZZY, 'produce');
    expect(() => addContribution(r, 'verify', AIAgent.ZORA, 'unverified')).toThrow();
    addContribution(r, 'verify', AIAgent.ZORA, 'rejected', { verdict: 'fail' });
    expect(isComplete(r)).toBe(false);
  });
});

describe('Supabase owner-scoped operations', () => {
  it('filters list and deletion on the owner and rejects blank keys before issuing a request', async () => {
    const requests: { url: URL; method: string }[] = [];
    const client = createClient('https://qa.invalid', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        requests.push({ url, method });
        if (method === 'DELETE') {
          return new Response(null, { status: 204, headers: { 'content-range': '*/1' } });
        }
        return Response.json([{
          tenant_id: scopeA.tenantId, user_id: scopeA.userId, memory_key: 'course',
          value: 1, written_by: AIAgent.PARIS, updated_at: '2026-12-07T00:00:00Z',
        }]);
      } },
    });
    const mem = new SupabaseSharedMemory(client, 'agent_memory');
    expect(await mem.list(scopeA)).toMatchObject([{ key: 'course', scope: scopeA }]);
    expect(await mem.forget(scopeA, ' course ')).toBe(true);
    await expect(mem.write(scopeA, ' ', 1, AIAgent.PARIS)).rejects.toBeInstanceOf(MemoryScopeError);
    await expect(mem.read(scopeA, ' ')).rejects.toBeInstanceOf(MemoryScopeError);
    await expect(mem.forget(scopeA, ' ')).rejects.toBeInstanceOf(MemoryScopeError);
    expect(requests.map(({ method }) => method)).toEqual(['GET', 'DELETE']);
    for (const { url } of requests) {
      expect(url.searchParams.get('tenant_id')).toBe(`eq.${scopeA.tenantId}`);
      expect(url.searchParams.get('user_id')).toBe(`eq.${scopeA.userId}`);
    }
    expect(requests[1].url.searchParams.get('memory_key')).toBe('eq.course');
    await expect(mem.list(scopeB)).rejects.toBeInstanceOf(MemoryScopeError);
  });
});

it('keeps the checked history when an earlier agent cannot run', async () => {
  const router = new DelegationRouter();
  const delegate = router.delegate.bind(router);
  router.delegate = role => {
    if (role === 'check') throw new Error('Ellie temporarily unavailable');
    return delegate(role);
  };
  const surface = new SharedChatSurface(new InMemorySharedMemory(), router);
  surface.registerExecutor(AIAgent.PARIS, async () => ({ output: 'repair' }));
  surface.registerExecutor(AIAgent.ZORA, async ({ prior }) => ({
    output: prior, verdict: 'fail',
  }));
  const result = await surface.runUnifiedTask('partial', scopeA, 'workbook');
  expect(result.contributions.verify?.output).toEqual({
    repair: 'repair', check: { error: 'Ellie temporarily unavailable' }, produce: { status: 'seam-pending' },
  });
  await expect(surface.postMessage(scopeA, AIAgent.ROUTER, 'message')).rejects.toThrow();
  expect(isComplete(result)).toBe(false);
});

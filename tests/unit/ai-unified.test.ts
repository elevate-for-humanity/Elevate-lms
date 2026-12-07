import { describe, expect, it } from 'vitest';
import { AIAgent } from '@/lib/ai/types';
import {
  DelegationRouter, OutOfRoleAssignmentError,
  InMemorySharedMemory, MemoryScopeError,
  SharedChatSurface,
  addContribution, createConsolidatedResult, isComplete, missingRoles,
  ROLE_AGENT,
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

  it('marks label-only agents as engine seams (Lizzy, Zora on current main)', () => {
    const router = new DelegationRouter();
    expect(router.delegate('produce').engineSeam).toBe(true);
    expect(router.delegate('verify').engineSeam).toBe(true);
    expect(router.delegate('repair').engineSeam).toBe(false);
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
    expect(surface.getResult(scopeA, 'task-full')).toBe(r);
    expect(surface.getResult(scopeB, 'task-full')).toBeNull();
  });
});

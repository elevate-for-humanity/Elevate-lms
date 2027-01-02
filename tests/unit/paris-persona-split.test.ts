import { describe, expect, it, vi } from 'vitest';

/**
 * PARIS persona split — code level (unified-team corrective audit
 * §5.2 item 5; registry half: migration 20270101150000, engineering
 * row: migration 20270102030000).
 *
 * The Dev Studio task runner is the privileged engineering execution
 * system. A PARIS assignment there must resolve to the engineering
 * orchestration registry row ('paris-engineering') and stamp THAT
 * row's id on the task — never the public guide row ('paris'). While
 * the engineering row is still in flight, resolution falls back to
 * the 'paris' row so task creation never breaks on registry timing.
 * Other agents' resolution is untouched.
 */

vi.mock('@/lib/devstudio/os/risk', () => ({
  detectRiskTags: () => [],
  requiresApproval: () => false,
  approvalReason: () => '',
}));
vi.mock('@/lib/devstudio/os/audit', () => ({
  newTraceId: () => 'trace-test',
  writeDevAuditLog: vi.fn(async () => {}),
}));
vi.mock('@/lib/ai/tools/registry', () => ({
  getAITool: (name: string) => ({ name, approvalRequired: false, idempotent: true }),
  canAgentUseTool: () => true,
}));
vi.mock('@/lib/ai/tools/planner', () => ({
  planAIToolFromCommand: () => null,
}));
vi.mock('@/lib/ai/command-intent', () => ({
  isUnregisteredInvoiceExecution: () => false,
}));
vi.mock('@/lib/ai/runtime/command-executor', () => ({ executeAICommand: vi.fn() }));
vi.mock('@/lib/devstudio/studio-run-reconciler', () => ({
  reconcileStudioRunFromTask: vi.fn(async () => {}),
}));
vi.mock('@/lib/ai/runtime/code-repair', () => ({ enqueueParisRepair: vi.fn() }));
vi.mock('@/lib/autopilot/agent-queue-trigger', () => ({
  fireAgentQueueDrain: vi.fn(),
}));

import { parisCapabilityRole } from '@/lib/ai/paris-identity';
import { createAiTask, parisEngineeringSurfaceSlug } from '@/lib/devstudio/os/task-runner';

const PUBLIC_GUIDE = { id: 'agent-paris-public', slug: 'paris', name: 'PARIS', role: 'public_guide' };
const ENGINEERING = {
  id: 'agent-paris-engineering',
  slug: 'paris-engineering',
  name: 'PARIS — Engineering',
  role: 'engineering_orchestration',
};
const ELLIE = { id: 'agent-ellie', slug: 'ellie', name: 'ELLIE', role: 'curriculum_intelligence' };
const DEVELOPER = { id: 'agent-developer', slug: 'ai-developer', name: 'AI Developer', role: 'developer' };

function makeDb(agentsBySlug: Record<string, any>) {
  const insertedTasks: any[] = [];
  const db: any = {
    from(table: string) {
      if (table === 'ai_agents') {
        let slug: string | null = null;
        const q: any = {
          select: () => q,
          eq: (col: string, val: string) => {
            if (col === 'slug') slug = val;
            return q;
          },
          maybeSingle: async () => ({ data: slug ? (agentsBySlug[slug] ?? null) : null, error: null }),
        };
        return q;
      }
      if (table === 'ai_tasks') {
        const q: any = {
          insert: (row: any) => {
            insertedTasks.push(row);
            return q;
          },
          select: () => q,
          single: async () => ({
            data: { id: 'task-1', ...insertedTasks[insertedTasks.length - 1] },
            error: null,
          }),
          then: (resolve: any) => resolve({ data: null, error: null }),
        };
        return q;
      }
      return { insert: async () => ({ error: null }) };
    },
    rpc: async () => ({ data: null, error: null }),
  };
  return { db, insertedTasks };
}

const baseInput = {
  title: 'Investigate the failing portal check',
  requestedBy: 'owner-1',
  executionMode: 'interactive' as const,
};

describe('parisEngineeringSurfaceSlug', () => {
  it('maps only the public-guide slug to the engineering surface', () => {
    expect(parisEngineeringSurfaceSlug('paris')).toBe('paris-engineering');
    expect(parisEngineeringSurfaceSlug('ellie')).toBe('ellie');
    expect(parisEngineeringSurfaceSlug('ai-developer')).toBe('ai-developer');
    expect(parisEngineeringSurfaceSlug(undefined)).toBeUndefined();
    expect(parisEngineeringSurfaceSlug(null)).toBeNull();
  });
});

describe('parisCapabilityRole — surface slugs keep the PARIS capability', () => {
  it('resolves the engineering surface slug to PARIS', () => {
    expect(parisCapabilityRole('paris-engineering')).toBe('PARIS');
    expect(parisCapabilityRole('paris')).toBe('PARIS');
    expect(parisCapabilityRole('PARIS')).toBe('PARIS');
  });
});

describe('createAiTask — PARIS persona resolution', () => {
  it('stamps the engineering persona id on a PARIS task', async () => {
    const { db, insertedTasks } = makeDb({
      paris: PUBLIC_GUIDE,
      'paris-engineering': ENGINEERING,
      'ai-developer': DEVELOPER,
    });
    const task = await createAiTask(db, { ...baseInput, agentSlug: 'paris' });
    expect(insertedTasks).toHaveLength(1);
    expect(insertedTasks[0].agent_id).toBe(ENGINEERING.id);
    expect(task.agent_id).toBe(ENGINEERING.id);
    expect(insertedTasks[0].agent_type).toBe('PARIS');
  });

  it('stamps the engineering persona id on a studio-bound PARIS step task', async () => {
    const { db, insertedTasks } = makeDb({
      paris: PUBLIC_GUIDE,
      'paris-engineering': ENGINEERING,
      'ai-developer': DEVELOPER,
    });
    await createAiTask(db, {
      ...baseInput,
      agentSlug: 'PARIS',
      studioRunId: 'run-1',
      studioRunStepId: 'step-1',
    });
    expect(insertedTasks[0].agent_id).toBe(ENGINEERING.id);
  });

  it('falls back to the public-guide row while the engineering row is in flight', async () => {
    const { db, insertedTasks } = makeDb({
      paris: PUBLIC_GUIDE,
      'ai-developer': DEVELOPER,
    });
    const task = await createAiTask(db, { ...baseInput, agentSlug: 'paris' });
    expect(insertedTasks[0].agent_id).toBe(PUBLIC_GUIDE.id);
    expect(task.agent_id).toBe(PUBLIC_GUIDE.id);
  });

  it('leaves other agents’ resolution untouched', async () => {
    const { db, insertedTasks } = makeDb({
      paris: PUBLIC_GUIDE,
      'paris-engineering': ENGINEERING,
      ellie: ELLIE,
      'ai-developer': DEVELOPER,
    });
    await createAiTask(db, { ...baseInput, agentSlug: 'ellie' });
    expect(insertedTasks[0].agent_id).toBe(ELLIE.id);
    expect(insertedTasks[0].agent_type).toBe('ELLIE');
  });
});

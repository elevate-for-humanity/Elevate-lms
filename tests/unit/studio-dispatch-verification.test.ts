import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/devstudio/os/risk', () => ({
  detectRiskTags: () => [],
  requiresApproval: () => false,
  approvalReason: () => '',
}));
vi.mock('@/lib/devstudio/os/audit', () => ({
  newTraceId: () => 'trace',
  writeDevAuditLog: vi.fn(),
}));
vi.mock('@/lib/ai/runtime/command-executor', () => ({ executeAICommand: vi.fn() }));
vi.mock('@/lib/devstudio/studio-run-reconciler', () => ({
  reconcileStudioRunFromTask: vi.fn(),
}));

import { createAiTask } from '@/lib/devstudio/os/task-runner';
import { canAgentUseTool, getAITool } from '@/lib/ai/tools/registry';
import { selectMasterStudioSpecialist } from '@/lib/studio/master-runtime';
import { planAIToolFromCommand } from '@/lib/ai/tools/planner';
import { evaluateExecution } from '@/lib/platform/orchestration/evaluator';

describe('Studio dispatch and negative verification', () => {
  it.each([
    ['paris', 'PARIS'], ['ellie', 'ELLIE'], ['lizzy', 'LIZZY'], ['zora', 'ZORA'],
    ['ai-architect', 'LIZZY'], ['ai-business-operations-manager', 'LIZZY'],
    ['ai-compliance-assistant', 'ZORA'], ['ai-debugger', 'LIZZY'], ['ai-developer', 'LIZZY'],
    ['ai-devops-engineer', 'LIZZY'], ['ai-lms-builder', 'ELLIE'], ['ai-qa-tester', 'ZORA'],
    ['ai-website-manager', 'LIZZY'], ['ai-workflow-builder', 'LIZZY'],
  ])('binds the original %s task to its assigned %s capability', async (slug, role) => {
    const capture = vi.fn().mockResolvedValue({error: {message: 'Captured original task'}});
    const lookup = vi.fn((_column: string, queried: string) => ({
      maybeSingle: async () => ({data: {id: queried + '-id', slug: queried, role: 'specialist'}}),
    }));
    const db = { from: () => ({select: () => ({eq: lookup})}), rpc: capture };
    await expect(createAiTask(db as never, {
      title: 'Check course health', command: 'Check course health', toolName:'courses.health', agentSlug: slug,
      requestedBy: 'admin', studioRunId: 'shared-run', studioRunStepId: slug + '-step',
    })).rejects.toThrow('Captured original task');
    // Persona split (Jan 2, 2027): this runner is the privileged
    // engineering execution system, so a PARIS assignment resolves to
    // the engineering surface row ('paris-engineering') and stamps
    // THAT row's id — the capability stamped stays PARIS. Every other
    // slug resolves to its own row exactly as before.
    const surfaceSlug = slug === 'paris' ? 'paris-engineering' : slug;
    expect(lookup).toHaveBeenCalledExactlyOnceWith('slug', surfaceSlug);
    expect(capture).toHaveBeenCalledWith('bind_original_studio_task_v1', expect.objectContaining({
      p_task: expect.objectContaining({agent_type: role, agent_id: surfaceSlug + '-id', studio_run_id: 'shared-run'}),
    }));
  });

  it('binds student analytics to an allowed operator before the durable plan step dispatches', async () => {
    const command = 'Check student analytics';
    const preferred = selectMasterStudioSpecialist(command);
    const name = planAIToolFromCommand(command)?.name;
    expect(preferred).toBe('ELLIE');
    expect(name).toBe('analytics.read');
    const tool = getAITool(name!)!;
    expect(canAgentUseTool(tool,'ELLIE')).toBe(false);
    const capture = vi.fn().mockResolvedValue({error:{message:'Captured original task'}});
    const lookup = vi.fn((_column: string, slug: string)=>({maybeSingle:async()=>({data:{id:slug+'-id',slug}})}));
    const db = {from:()=>({select:()=>({eq:lookup})}),rpc:capture};
    await expect(createAiTask(db as never, {
      title:command,command,agentSlug:preferred.toLowerCase(),requestedBy:'existing-actor',
      studioRunId:'run',studioRunStepId:'step',
    }, {actorRoles:['admin'],tenantId:'existing-tenant'})).rejects.toThrow('Captured original task');
    const task=capture.mock.calls[0]?.[1].p_task;
    // The PARIS binding resolves through the engineering surface
    // (persona split, Jan 2, 2027): the lookup names 'paris-engineering'
    // and the task carries that row's id, with the PARIS capability.
    expect(lookup).toHaveBeenCalledWith('slug','paris-engineering');
    expect(task).toMatchObject({tool_name:name,agent_id:'paris-engineering-id',agent_type:'PARIS',
      requested_by:'existing-actor',tenant_id:'existing-tenant'});
    expect(canAgentUseTool(tool,task.agent_type)).toBe(true);
  });

  it('does not substitute an unrelated developer when the assigned capability cannot be loaded', async () => {
    const lookup = vi.fn().mockReturnValue({maybeSingle: async () => ({data: null})});
    const db = { from: () => ({select: () => ({eq: lookup})}), rpc: vi.fn() };
    await expect(createAiTask(db as never, {
      title: 'Check status', agentSlug: 'zora', requestedBy: 'admin',
    })).rejects.toThrow('Assigned PARIS role could not be loaded: zora');
    expect(lookup).toHaveBeenCalledExactlyOnceWith('slug', 'zora');
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(['system.health', 'devstudio.health', 'workflows.inspect'])(
    'does not verify an explicit failed result from %s',
    (tool) => {
      expect(evaluateExecution({
        tool, result: { ok: false }, attempts: 1, maxAttempts: 2,
      }).status).toBe('FAIL_BLOCKING');
    },
  );

  it('keeps transient failure retries bounded', () => {
    const input = {
      tool: 'system.health',
      result: { ok: false, message: '503 temporarily unavailable' },
      maxAttempts: 2,
    };
    expect(evaluateExecution({ ...input, attempts: 1 }).status).toBe('FAIL_RETRYABLE');
    expect(evaluateExecution({ ...input, attempts: 2 }).status).toBe('FAIL_BLOCKING');
  });

  it('rejects negative flags even when durable evidence is present', () => {
    expect(evaluateExecution({
      tool: 'deployments.autopilot',
      result: { success: false, deploymentId: 'deployment', status: 'ready' },
    }).status).toBe('FAIL_BLOCKING');
  });

  it.each([
    { ok: false, error: { message: 'Upstream failed', code: 'ETIMEDOUT' } },
    { ok: false, error: { message: 'Upstream failed', statusCode: 503 } },
    { success: false, httpStatus: 429 },
  ])('recognizes structured transient failures without retrying forever', (result) => {
    const input = { tool: 'system.health', result, maxAttempts: 3 };
    expect(evaluateExecution({ ...input, attempts: 1 }).status).toBe('FAIL_RETRYABLE');
    expect(evaluateExecution({ ...input, attempts: 3 }).status).toBe('FAIL_BLOCKING');
  });

  it('does not retry an authorization failure as a transient error', () => {
    expect(evaluateExecution({
      tool: 'system.health', result: { ok: false, statusCode: 403 },
      attempts: 1, maxAttempts: 3,
    }).status).toBe('FAIL_BLOCKING');
  });

  it('preserves a successful read-only result', () => {
    expect(evaluateExecution({tool: 'system.health', result: {ok: true}}).status).toBe('PASS');
  });

  it('routes the canonical platform snapshot to a read-only tool', () => {
    expect(planAIToolFromCommand('Get live platform state')?.name).toBe('system.health');
  });

  it('dispatches a plan step without selecting tools from its overall goal', async () => {
    let inserted: Record<string, unknown> | undefined;
    const db = {
      from(table: string) {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: null }),
          insert(value: Record<string, unknown>) {
            if (table === 'ai_tasks') inserted = value;
            return query;
          },
          single: async () => ({ data: null, error: { message: 'Captured dispatch' } }),
        };
        return query;
      },
    };
    await expect(createAiTask(db as never, {
      title: '[plan] Get platform state',
      description: 'Plan step for goal: resume course and repair media for course f15c10b6-3c01-4465-8765-a7e311d63f2c',
      command: 'Get live platform state',
      requestedBy: 'admin',
    })).rejects.toThrow('Captured dispatch');
    expect(inserted).toMatchObject({
      command: 'Get live platform state',
      tool_name: 'system.health',
      requires_approval: false,
    });
  });
});

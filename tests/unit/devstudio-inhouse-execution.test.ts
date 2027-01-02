import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Item 7 — Dev Studio completion + OwnEngine removal.
 *
 * Guard: the OwnEngine execution modules are deleted and no execution-path
 * source references them or their entry points. History projections stay.
 *
 * Execution: every Dev Studio task type runs end-to-end through the shared
 * in-house service (lib/devstudio/engineering-execution.ts) on the
 * canonical task runner; a task pinned to the retired OwnEngine tool
 * fails closed and never reaches the command executor.
 */

vi.mock('@/lib/devstudio/os/risk', () => ({
  detectRiskTags: () => [],
  requiresApproval: () => false,
  approvalReason: () => '',
}));
vi.mock('@/lib/devstudio/os/audit', () => ({
  newTraceId: () => 'trace',
  writeDevAuditLog: vi.fn(async () => {}),
}));
vi.mock('@/lib/ai/tools/registry', () => ({
  getAITool: (name: string) => ({ name, approvalRequired: false, idempotent: true }),
}));
vi.mock('@/lib/ai/runtime/command-executor', () => ({ executeAICommand: vi.fn() }));
vi.mock('@/lib/devstudio/studio-run-reconciler', () => ({
  reconcileStudioRunFromTask: vi.fn(async () => {}),
}));
vi.mock('@/lib/ai/runtime/code-repair', () => ({ enqueueParisRepair: vi.fn() }));

import { executeAICommand } from '@/lib/ai/runtime/command-executor';
import { enqueueParisRepair } from '@/lib/ai/runtime/code-repair';
import {
  assertInHouseExecutionTool,
  createStudioTask,
  enqueueEngineeringRepair,
  executeStudioTask,
  IN_HOUSE_ENGINEERING_TOOL,
} from '@/lib/devstudio/engineering-execution';
import { runTaskExecution } from '@/lib/devstudio/os/task-runner';
import { repairDashboardReceipt } from '@/lib/devstudio/repair-dashboard';
import { publicLegacyProviderEvidence } from '@/lib/devstudio/own-engine/public-lifecycle';

const executeMock = vi.mocked(executeAICommand);
const enqueueMock = vi.mocked(enqueueParisRepair);

const ROOT = process.cwd();

describe('OwnEngine execution removal guard', () => {
  it('the provider client, dispatch runtime and Paris adapter are deleted', () => {
    for (const file of [
      'lib/devstudio/openhands/client.ts',
      'lib/devstudio/openhands/runtime.ts',
      'lib/devstudio/paris-openhands-adapter.ts',
    ]) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(false);
    }
  });

  it('no execution-path source references the removed OwnEngine execution entry points', () => {
    const banned = [
      'openhands/runtime',
      'openhands/client',
      'paris-own-engine-adapter',
      'dispatchOwnEngineTask',
      'refreshOwnEngineTask',
      'reconcileOwnEngineTasks',
      'startOwnEngineTask',
      'sendOwnEngineMessage',
      'resumeOwnEngineSandbox',
      'getLegacyProviderLifecycle',
      'getHydratedOwnEngineConfig',
    ];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry === 'node_modules' || entry === '.next') continue;
          walk(full);
        } else if (/\.(ts|tsx|mjs)$/.test(entry)) {
          // The architecture gate names the removed modules in forbidFile /
          // forbidText assertions; it is a checker, not an execution path.
          if (full.endsWith('scripts/check-synthetic-intelligence-architecture.mjs')) continue;
          const text = readFileSync(full, 'utf8');
          for (const token of banned) {
            if (text.includes(token)) offenders.push(`${path.relative(ROOT, full)}: ${token}`);
          }
        }
      }
    };
    for (const dir of ['apps', 'lib', 'components', 'scripts']) walk(path.join(ROOT, dir));
    expect(offenders).toEqual([]);
  });

  it('the retired tool fails closed at the shared service boundary', () => {
    expect(() => assertInHouseExecutionTool('openhands.execute')).toThrow('OWN_ENGINE_EXECUTION_RETIRED');
    expect(() => assertInHouseExecutionTool(IN_HOUSE_ENGINEERING_TOOL)).not.toThrow();
    expect(() => assertInHouseExecutionTool(null)).not.toThrow();
  });
});

type FakeTask = Record<string, any>;

function fakeDb(task: FakeTask, steps: FakeTask[]) {
  const updates: Record<string, any>[] = [];
  const makeQuery = (table: string): any => {
    const query: any = {
      select: () => query,
      eq: () => query,
      is: () => query,
      or: () => query,
      order: () => query,
      limit: () => query,
      insert: () => query,
      update: (patch: Record<string, any>) => {
        if (table === 'ai_tasks') updates.push(patch);
        return query;
      },
      single: async () => ({ data: task, error: null }),
      maybeSingle: async () =>
        table === 'ai_tasks' ? { data: task, error: null } : { data: null, error: null },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          table === 'ai_task_steps'
            ? { data: steps, error: null }
            : { data: null, error: null },
        ).then(resolve),
    };
    return query;
  };
  const db: any = {
    from: (table: string) => makeQuery(table),
    rpc: async () => ({ data: true, error: null }),
  };
  return { db, updates };
}

const STEPS: FakeTask[] = [
  { id: 'step-resolve', action_type: 'resolve', action: 'resolve' },
  { id: 'step-execute', action_type: 'execute', action: 'execute' },
  { id: 'step-record', action_type: 'record', action: 'record' },
];

function planningTask(toolName: string | null): FakeTask {
  return {
    id: 'task-1',
    status: 'planning',
    attempts: 0,
    agent_id: null,
    agent_type: 'LIZZY',
    title: 'Dev Studio task',
    command: 'Execute the assigned Dev Studio task',
    tool_name: toolName,
    tool_input: {},
    tenant_id: null,
    trace_id: 'trace-1',
    correlation_id: 'trace-1',
    studio_run_id: null,
    studio_run_step_id: null,
    risk_tags: [],
    approval_status: 'not_required',
    plan_json: { steps: [{ input_json: { command: 'Execute the assigned Dev Studio task' } }] },
  };
}

describe('Dev Studio task execution on the in-house path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    executeMock.mockImplementation(async (_command: string, context: any) => ({
      ok: true,
      executed: true,
      status: 'completed',
      message: 'done',
      tool: context.commandContext?.toolName ?? null,
      // An engineering run completes only on evidence the run itself
      // produced (2026-12-10 run-evidence gate): the working-branch
      // head it created, the files it changed, and its commit receipts.
      // Mirror that real payload here; every other tool completes on
      // its plain result.
      payload:
        context.commandContext?.toolName === 'studio.engineering.execute'
          ? {
              branch: { name: 'studio/task-1', sha: 'b'.repeat(40) },
              base_sha: 'a'.repeat(40),
              changed_files: ['lib/example.ts'],
              commits: [{ sha: 'b'.repeat(40) }],
            }
          : null,
      traceId: 'trace-1',
    }) as never);
  });

  it.each([
    'studio.engineering.execute',
    'browser.execute',
    'courses.generate',
    'system.health',
    'workflows.runTests',
    'studio.runtime.exec',
  ])('executes a %s task end-to-end through the shared service', async (toolName) => {
    const { db, updates } = fakeDb(planningTask(toolName), STEPS);
    await executeStudioTask(db, 'task-1', 'admin');
    expect(executeMock).toHaveBeenCalledOnce();
    const context = executeMock.mock.calls[0][1] as any;
    expect(context.idempotencyKey).toBe(`devstudio:task-1:${toolName}`);
    expect(JSON.stringify(context)).not.toContain('openhands');
    const completed = updates.find((patch) => patch.status === 'completed');
    expect(completed?.result_json).toMatchObject({ ok: true, tool: toolName });
  });

  it('executes an advisory task (no registered tool) end-to-end', async () => {
    const { db, updates } = fakeDb(planningTask(null), STEPS);
    await executeStudioTask(db, 'task-1', 'admin');
    expect(executeMock).toHaveBeenCalledOnce();
    expect(updates.find((patch) => patch.status === 'completed')).toBeTruthy();
  });

  it('refuses to execute a historical OwnEngine task and never calls the executor', async () => {
    const { db } = fakeDb(planningTask('openhands.execute'), STEPS);
    await expect(executeStudioTask(db, 'task-1', 'admin')).rejects.toThrow('OWN_ENGINE_EXECUTION_RETIRED');
    await expect(runTaskExecution(db, 'task-1', 'admin')).rejects.toThrow('OWN_ENGINE_EXECUTION_RETIRED');
    expect(executeMock).not.toHaveBeenCalled();
  });

  it('refuses to create a task pinned to the retired OwnEngine tool', async () => {
    const { db } = fakeDb(planningTask(null), STEPS);
    await expect(
      createStudioTask(db, {
        title: 'Legacy provider task',
        requestedBy: 'admin',
        toolName: 'openhands.execute',
      }),
    ).rejects.toThrow('OWN_ENGINE_EXECUTION_RETIRED');
    expect(executeMock).not.toHaveBeenCalled();
  });

  it('enqueues engineering repairs on the owned Paris engineer', async () => {
    enqueueMock.mockResolvedValue({ id: 'repair-1' } as never);
    const result = await enqueueEngineeringRepair({ actorId: 'admin', goal: 'Fix the login page' });
    expect(enqueueMock).toHaveBeenCalledWith({ actorId: 'admin', goal: 'Fix the login page' });
    expect(result).toEqual({ id: 'repair-1' });
  });
});

describe('historical OwnEngine records remain readable', () => {
  it('projects a historical OwnEngine repair receipt without executing anything', () => {
    const taskId = '11111111-1111-4111-8111-111111111111';
    const row = {
      id: 'repair-historical',
      status: 'blocked',
      source_job_id: null,
      workflow_run_id: null,
      release_sha: null,
      error_code: 'PARIS_OWN_ENGINE_EXECUTION_FAILED',
      updated_at: '2026-11-24T00:00:00.000Z',
      candidate: { kind: 'openhands-checkpoint', checkpoint: { taskId, branch: 'studio/paris-openhands-x-1' } },
      verification: null,
    };
    const task = {
      id: taskId,
      user_id: 'admin',
      tenant_id: null,
      tool_name: 'openhands.execute',
      status: 'failed',
      requires_approval: false,
      approval_status: 'not_required',
      tool_output: { conversation_id: 'conversation-1' },
    };
    const receipt = repairDashboardReceipt(row, task, 'admin');
    expect(receipt.taskId).toBe(taskId);
    expect(receipt.engine).toBe('openhands');
    expect(receipt.conversationId).toBe('conversation-1');
    expect(receipt.blockerCode).toBe('PARIS_OWN_ENGINE_EXECUTION_FAILED');
  });

  it('redacts provider credentials from historical evidence at read time', () => {
    const projected = publicLegacyProviderEvidence({
      tool_output: { session_api_key: 'secret-value', status: 'failed' },
    }) as any;
    expect(projected.tool_output.session_api_key).toBe('[REDACTED]');
    expect(projected.tool_output.status).toBe('failed');
  });
});

/**
 * ELLIS's lane + the permission gate + the dead-table recording
 * hooks in the lane engine (owner orders, Jan 1, 2027).
 *
 * Before this change ELLIS had a registry row but no lane: he was
 * absent from AiLaneAgent/AI_LANE_AGENTS, no drain claimed his
 * tasks, no watchdog derived his status, and the Dev Studio task
 * runner resolved his infrastructure_engineering role to the LIZZY
 * fallback. These tests pin:
 *   - ELLIS is a first-class lane agent with his own engine id;
 *   - a census task executes through his lane-internal executor
 *     and completes with the census as its output;
 *   - a task whose tool is outside the lane's permission map is
 *     NOT claimed and NOT executed — it stays waiting, the refusal
 *     is recorded, and the drain summary counts it separately;
 *   - an in-map task flows unchanged, and its claim + terminal
 *     outcome are recorded through the store's recording hooks
 *     (the agent_task_assignments / agent_activities writers).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  AI_LANE_AGENTS,
  AI_LANE_ENGINE_IDS,
  ELLIS_CENSUS_TOOL,
  drainLaneQueue,
  executeLaneTask,
  type LizzyExecutionResult,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from '@/lib/ai/lizzy/engine';

const NOW = new Date('2027-01-01T15:00:00.000Z');

class LaneMemoryStore implements LizzyTaskStore {
  rows: LizzyTaskRow[];
  agentType: 'ELLIS' | 'ELLIE';
  assignments: LizzyTaskRow[] = [];
  activities: Array<{ task: LizzyTaskRow; status: string; action: string }> = [];
  refusals: Array<{ taskId: string; tool: string; reason: string }> = [];
  permittedTools: Set<string> | null = null;
  censusResult: LizzyExecutionResult = {
    ok: true,
    executed: true,
    status: 'completed',
    message: 'ELLIS database census: 15 registered agents',
    tool: ELLIS_CENSUS_TOOL,
    provider: 'elevate',
    payload: { lane: 'ELLIS', census: { registry: { agents: 15 } } },
  };
  constructor(agentType: 'ELLIS' | 'ELLIE', rows: LizzyTaskRow[]) {
    this.agentType = agentType;
    this.rows = rows.map((r) => ({ ...r }));
  }
  async fetchTasks(statuses: readonly string[]) {
    return this.rows
      .filter((r) => r.agent_type === this.agentType && statuses.includes(r.status))
      .map((r) => ({ ...r }));
  }
  async updateTask(
    id: string,
    patch: Record<string, unknown>,
    guard: { expectedStatus: string; expectedAttempts?: number | null; expectedToken?: string },
  ) {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.agent_type !== this.agentType || row.status !== guard.expectedStatus) return false;
    if (guard.expectedAttempts !== undefined && (row.attempts ?? null) !== guard.expectedAttempts) return false;
    if (guard.expectedToken !== undefined && row.execution_token !== guard.expectedToken) return false;
    Object.assign(row, patch);
    return true;
  }
  async checkToolPermission(_agent: string, toolName: string) {
    if (this.permittedTools === null) return { permitted: true };
    return this.permittedTools.has(toolName)
      ? { permitted: true }
      : { permitted: false, reason: `PERMISSION_OUT_OF_SCOPE: ${toolName}` };
  }
  async recordPermissionRefusal(_agent: string, taskId: string, toolName: string, reason: string) {
    this.refusals.push({ taskId, tool: toolName, reason });
  }
  async recordAssignment(task: LizzyTaskRow) {
    this.assignments.push(task);
  }
  async recordActivity(task: LizzyTaskRow, outcome: { status: 'completed' | 'failed' | 'blocked'; action: string }) {
    this.activities.push({ task, status: outcome.status, action: outcome.action });
  }
  async executeEllisCensus() {
    return this.censusResult;
  }
  get(id: string) {
    return this.rows.find((r) => r.id === id)!;
  }
}

function ellisRow(overrides: Partial<LizzyTaskRow>): LizzyTaskRow {
  return {
    id: 'ellis-task-1',
    agent_type: 'ELLIS',
    status: 'queued',
    title: 'Verify production database census',
    command: 'run the production database census',
    tool_name: ELLIS_CENSUS_TOOL,
    tool_input: {},
    attempts: 0,
    created_at: '2027-01-01T14:55:00.000Z',
    ...overrides,
  };
}

describe('ELLIS lane registration', () => {
  it('ELLIS is a lane agent with his own engine id', () => {
    expect(AI_LANE_AGENTS).toContain('ELLIS');
    expect(AI_LANE_ENGINE_IDS.ELLIS).toBe('ellis-engine-v1');
  });
});

describe('ELLIS census execution', () => {
  it('claims and completes a census task with the census as output, recording assignment + activity', async () => {
    const store = new LaneMemoryStore('ELLIS', [ellisRow({})]);
    const summary = await drainLaneQueue(store, { now: () => NOW }, 10, 'ELLIS');
    expect(summary.claimed).toBe(1);
    expect(summary.completed).toBe(1);
    const row = store.get('ellis-task-1');
    expect(row.status).toBe('completed');
    expect(row.tool_name).toBe(ELLIS_CENSUS_TOOL);
    expect(row.result_json).toMatchObject({ ok: true, engine: 'ellis-engine-v1', agent: 'ELLIS', role: 'INFRASTRUCTURE' });
    expect(store.assignments.map((t) => t.id)).toEqual(['ellis-task-1']);
    expect(store.activities).toEqual([
      { task: expect.objectContaining({ id: 'ellis-task-1' }), status: 'completed', action: ELLIS_CENSUS_TOOL },
    ]);
  });
});

describe('permission gate', () => {
  it('refuses an out-of-map task: not claimed, not executed, refusal recorded, task stays waiting', async () => {
    const store = new LaneMemoryStore('ELLIS', [
      ellisRow({ id: 'ellis-bad-1', tool_name: 'courses.generate', command: 'generate a course' }),
    ]);
    store.permittedTools = new Set([ELLIS_CENSUS_TOOL, 'system.health']);
    const execute = vi.fn(async () => ({
      ok: true, executed: true, status: 'completed' as const, message: 'x', tool: 'courses.generate',
    }));
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ELLIS');
    expect(summary.permissionRefused).toBe(1);
    expect(summary.claimed).toBe(0);
    expect(execute).not.toHaveBeenCalled();
    const row = store.get('ellis-bad-1');
    expect(row.status).toBe('queued');
    expect(row.attempts).toBe(0);
    expect(store.refusals).toEqual([
      { taskId: 'ellis-bad-1', tool: 'courses.generate', reason: expect.stringContaining('PERMISSION_OUT_OF_SCOPE') },
    ]);
    expect(store.assignments).toEqual([]);
    expect(store.activities).toEqual([]);
  });

  it('an in-map ELLIS registry-tool task flows through the generic executor unchanged', async () => {
    const store = new LaneMemoryStore('ELLIS', [
      ellisRow({ id: 'ellis-health-1', tool_name: 'system.health', command: 'check system health' }),
    ]);
    store.permittedTools = new Set([ELLIS_CENSUS_TOOL, 'system.health']);
    const execute = vi.fn(async (command: string) => ({
      ok: true,
      executed: true,
      status: 'completed' as const,
      message: `health ok: ${command}`,
      tool: 'system.health',
      payload: { overall: 'healthy' },
    }));
    const outcome = await executeLaneTask(store, store.get('ellis-health-1'), { execute, now: () => NOW }, 'ELLIS');
    expect(outcome).toMatchObject({ outcome: 'completed', tool: 'system.health' });
    expect(store.get('ellis-health-1').status).toBe('completed');
    expect(store.activities.map((a) => a.action)).toEqual(['system.health']);
  });

  it('crew reviews for the existing lanes remain permitted when the map lists paris.crew.review', async () => {
    const store = new LaneMemoryStore('ELLIE', [{
      id: 'ellie-crew-1',
      agent_type: 'ELLIE',
      status: 'queued',
      title: '[paris-crew abc] ELLIE acceptance review',
      command: 'review',
      tool_name: 'paris.crew.review',
      correlation_id: 'paris-repair:abc:run:1',
      attempts: 0,
      created_at: '2027-01-01T14:55:00.000Z',
    }]);
    store.permittedTools = new Set(['paris.crew.review']);
    store.reviewCrewTask = async () => ({
      ok: true,
      executed: true,
      status: 'completed',
      message: 'ACCEPTANCE CLEAR',
      tool: 'paris.crew.review',
      provider: 'elevate',
      payload: { verdict: 'ACCEPTANCE CLEAR' },
    });
    const outcome = await executeLaneTask(store, store.get('ellie-crew-1'), { now: () => NOW }, 'ELLIE');
    expect(outcome).toMatchObject({ outcome: 'completed', tool: 'paris.crew.review' });
    expect(store.refusals).toEqual([]);
  });
});

/**
 * Dead-table rewire writers (owner decision, Jan 1, 2027: REWIRE,
 * not retire). agent_task_assignments, agent_activities and
 * ai_agent_status sat at 0 rows for their entire existence because
 * no writer was ever built (and two schema defects made them
 * unwritable — see migration 20270103090000). These tests pin the
 * single writer module (lib/ai/lane-recording.ts):
 *   - an assignment insert carries the lane's ai_agents id and the
 *     real ai_task_id in input_data;
 *   - an activity insert carries the terminal outcome;
 *   - a status snapshot insert carries the watchdog-derived status;
 *   - every writer is failure-isolated: a broken db returns
 *     null/false and never throws, so a recording failure can
 *     never strand a drain.
 */
import { describe, expect, it } from 'vitest';
import {
  completeTaskAssignment,
  recordAgentStatusSnapshot,
  recordPermissionRefusal,
  recordTaskActivity,
  recordTaskAssignment,
} from '@/lib/ai/lane-recording';

type Row = Record<string, unknown>;

function fakeDb(failTables: Set<string> = new Set()) {
  const inserted: Record<string, Row[]> = {};
  const updated: Record<string, Row[]> = {};
  const db = {
    inserted,
    updated,
    from(table: string) {
      const chain: Record<string, unknown> = {};
      chain.insert = (row: Row) => {
        if (failTables.has(table)) return failingChain();
        (inserted[table] ??= []).push(row);
        const insertChain: Record<string, unknown> = {};
        insertChain.select = () => insertChain;
        insertChain.single = async () => ({ data: { id: `${table}-row-1` }, error: null });
        // ai_agent_status inserts are awaited directly.
        (insertChain as { then?: unknown }).then = (resolve: (v: { error: null }) => void) =>
          resolve({ error: null });
        return insertChain;
      };
      chain.update = (patch: Row) => {
        if (failTables.has(table)) return failingChain();
        (updated[table] ??= []).push(patch);
        const updateChain: Record<string, unknown> = {};
        updateChain.eq = () => updateChain;
        updateChain.filter = () => updateChain;
        updateChain.select = async () => ({ data: [{ id: 'x' }], error: null });
        return updateChain;
      };
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({
        data: { id: 'agent-row-1', metadata: { ellis_feed: { claimable: 2 } } },
        error: null,
      });
      return chain;
    },
  };
  return db;
}

function failingChain(): Record<string, unknown> {
  const chain: Record<string, unknown> = {};
  const fail = async () => ({ data: null, error: { message: 'db down' } });
  chain.insert = fail;
  chain.update = fail;
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.filter = () => chain;
  chain.single = fail;
  chain.maybeSingle = fail;
  (chain as { then?: unknown }).then = (resolve: (v: { error: { message: string } }) => void) =>
    resolve({ error: { message: 'db down' } });
  return chain;
}

const TASK = {
  id: 'task-9',
  agent_type: 'ELLIS',
  title: 'Verify production database census',
  tool_name: 'ellis.database.census',
  priority: 'medium',
  correlation_id: null,
};

describe('recordTaskAssignment', () => {
  it('writes the claim with the registry agent id and the real task id', async () => {
    const db = fakeDb();
    const id = await recordTaskAssignment(db as never, {
      agentId: 'agent-row-1',
      agentSlug: 'ellis',
      task: TASK,
      now: new Date('2027-01-01T15:00:00.000Z'),
    });
    expect(id).toBe('agent_task_assignments-row-1');
    const row = db.inserted.agent_task_assignments[0];
    expect(row.agent_id).toBe('agent-row-1');
    expect(row.task_name).toBe('ellis.database.census');
    expect(row.status).toBe('in_progress');
    expect(row.priority).toBe('normal');
    expect(row.input_data).toMatchObject({ ai_task_id: 'task-9', agent_type: 'ELLIS', agent_slug: 'ellis' });
  });

  it('records nothing when the lane has no registry row', async () => {
    const db = fakeDb();
    expect(await recordTaskAssignment(db as never, { agentId: null, agentSlug: 'ghost', task: TASK })).toBeNull();
    expect(db.inserted.agent_task_assignments).toBeUndefined();
  });

  it('never throws on a write failure', async () => {
    const db = fakeDb(new Set(['agent_task_assignments']));
    await expect(
      recordTaskAssignment(db as never, { agentId: 'a', agentSlug: 'ellis', task: TASK }),
    ).resolves.toBeNull();
  });
});

describe('recordTaskActivity + completeTaskAssignment', () => {
  it('writes the terminal outcome as an activity', async () => {
    const db = fakeDb();
    const id = await recordTaskActivity(db as never, {
      agentId: 'agent-row-1',
      agentSlug: 'ellis',
      task: TASK,
      action: 'ellis.database.census',
      status: 'completed',
      output: { census: { registry: { agents: 15 } } },
      durationMs: 1234,
    });
    expect(id).toBe('agent_activities-row-1');
    const row = db.inserted.agent_activities[0];
    expect(row).toMatchObject({ agent_id: 'agent-row-1', type: 'lane_execution', status: 'completed', duration: 1234 });
    expect(row.input).toMatchObject({ ai_task_id: 'task-9', agent_slug: 'ellis' });
  });

  it('closes the assignment for the same task id', async () => {
    const db = fakeDb();
    await expect(
      completeTaskAssignment(db as never, { agentId: 'agent-row-1', task: TASK, status: 'completed' }),
    ).resolves.toBe(true);
    expect(db.updated.agent_task_assignments[0]).toMatchObject({ status: 'completed' });
  });

  it('never throws on a write failure', async () => {
    const db = fakeDb(new Set(['agent_activities']));
    await expect(
      recordTaskActivity(db as never, {
        agentId: 'a', agentSlug: 'ellis', task: TASK, action: 'x', status: 'failed',
      }),
    ).resolves.toBeNull();
  });
});

describe('recordAgentStatusSnapshot', () => {
  it('writes the derived status snapshot', async () => {
    const db = fakeDb();
    await expect(
      recordAgentStatusSnapshot(db as never, {
        agentType: 'ELLIS',
        status: 'active',
        activeTasks: 0,
        metadata: { slug: 'ellis', source: 'lane_feed_health' },
      }),
    ).resolves.toBe(true);
    expect(db.inserted.ai_agent_status[0]).toMatchObject({
      agent_type: 'ELLIS', status: 'active', active_tasks: 0,
    });
  });

  it('never throws on a write failure', async () => {
    const db = fakeDb(new Set(['ai_agent_status']));
    await expect(
      recordAgentStatusSnapshot(db as never, { agentType: 'ELLIS', status: 'idle', activeTasks: 0 }),
    ).resolves.toBe(false);
  });
});

describe('recordPermissionRefusal', () => {
  it('appends the refusal to the lane feed metadata', async () => {
    const db = fakeDb();
    const ok = await recordPermissionRefusal(db as never, {
      agentSlug: 'ellis',
      refusal: { task_id: 'task-9', tool: 'courses.generate', reason: 'PERMISSION_OUT_OF_SCOPE', at: '2027-01-01T15:00:00.000Z' },
    });
    expect(ok).toBe(true);
    const patch = db.updated.ai_agents[0] as { metadata: { ellis_feed: { permission_refusals: unknown[] } } };
    expect(patch.metadata.ellis_feed.permission_refusals).toHaveLength(1);
  });
});

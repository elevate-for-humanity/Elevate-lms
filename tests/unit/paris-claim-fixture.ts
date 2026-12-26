import { expect } from 'vitest';

type Run = { repair_id: string; status: string; run_id: number; created_at: string };
type Task = { correlation_id: string; agent_type: string; id: string };
type Phase = { repair_id: string; run_id: number; idempotency_key: string };

function returning<T>(columns: string, write: () => T) {
  return {
    select(projection: string) {
      expect(projection).toBe(columns);
      return { single: async () => ({ data: write(), error: null }) };
    },
  };
}

/** Tables written after the repair's queue claim succeeds. One instance per test. */
export function createParisClaimFixture() {
  const runs: Run[] = [];
  const tasks = new Map<string, Task>();
  const phases = new Map<string, Phase>();

  function from(table: string) {
    if (table === 'paris_inprocess_runs') return {
      insert(row: Omit<Run, 'run_id' | 'created_at'>) {
        return returning('run_id,created_at', () => {
          const run_id = 9_000_000_000_000 + runs.length;
          const created_at = new Date().toISOString();
          runs.push({ ...row, run_id, created_at });
          return { run_id, created_at };
        });
      },
    };
    if (table === 'paris_repair_phase_jobs') return {
      async upsert(row: Phase, options: unknown) {
        expect(options).toMatchObject({ onConflict: 'idempotency_key', ignoreDuplicates: true });
        if (!phases.has(row.idempotency_key)) phases.set(row.idempotency_key, row);
        return { error: null };
      },
    };
    if (table === 'ai_tasks') return {
      select: () => ({
        eq(column: string, key: string) {
          expect(column).toBe('correlation_id');
          return { maybeSingle: async () => ({ data: tasks.get(key) ?? null, error: null }) };
        },
      }),
      insert(row: Omit<Task, 'id'>) {
        return returning('id', () => {
          expect(tasks.has(row.correlation_id)).toBe(false);
          const id = `task-${tasks.size + 1}`;
          tasks.set(row.correlation_id, { ...row, id });
          return { id };
        });
      },
    };
  }

  function expectClaim(result: unknown, repairId: string, repair: unknown) {
    expect(runs).toMatchObject([{ repair_id: repairId, status: 'in_progress' }]);
    const runId = runs[0].run_id;
    expect(result).toMatchObject({ inProcess: true, dispatched: 0, repairId, runId });
    expect(result).not.toHaveProperty('dispatchRequired');
    expect([...phases.values()]).toMatchObject([{
      repair_id: repairId, run_id: runId, phase: 'prepare', status: 'queued',
      idempotency_key: `paris-repair:${repairId}:prepare:${runId}`,
    }]);
    expect(tasks.size).toBe(3);
    for (const lane of ['ELLIE', 'LIZZY', 'ZORA']) {
      const task = tasks.get(`paris-repair:${repairId}:${lane}`);
      expect(task).toMatchObject({ agent_type: lane, status: 'pending' });
      expect(repair).toMatchObject({ verification: { crewTasks: { [lane]: task?.id } } });
    }
    expect(repair).toMatchObject({
      id: repairId, status: 'dispatched',
      attempt_history: expect.arrayContaining([
        expect.objectContaining({ event: 'dispatch-claimed' }),
        expect.objectContaining({ event: 'inprocess-dispatch', runId }),
        expect.objectContaining({ event: 'crew-joint-claim', runId }),
      ]),
    });
  }

  function expectNoClaim() {
    expect(runs).toHaveLength(0);
    expect(phases.size).toBe(0);
    expect(tasks.size).toBe(0);
  }

  return { from, expectClaim, expectNoClaim };
}

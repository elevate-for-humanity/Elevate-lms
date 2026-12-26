import { expect } from 'vitest';

type Run = { repair_id: string; status: string; run_id: number; created_at: string };
type Task = { correlation_id: string; agent_type: string; id: string };
type Phase = { repair_id: string; run_id: number; idempotency_key: string };

type ClaimArgs = { p_repair_id: string; p_revision: number; p_attempt: number; p_capacity: number;
  p_specs: {lane: string; title: string; command: string}[]; p_division: unknown; p_signing: unknown };

/** A single transaction fixture: no child rows escape a stale claim. */
export function createParisClaimFixture() {
  const runs: Run[] = [];
  const tasks = new Map<string, Task>();
  const phases = new Map<string, Phase>();

  async function rpc(name: string, args: ClaimArgs, repair: any, commit: (values: any) => void) {
    expect(name).toBe('claim_paris_core_dispatch');
    if (!repair || repair.status !== 'queued' || repair.ledger_revision !== args.p_revision ||
        repair.attempt_count !== args.p_attempt) return {data:{state:'stale'},error:null};
    const runId = 9_000_000_000_000 + runs.length;
    const created_at = new Date().toISOString();
    const crewTasks: Record<string,string> = {};
    for (const spec of args.p_specs) {
      const correlation_id = `paris-repair:${args.p_repair_id}:${spec.lane}:run:${runId}:initial`;
      const id = `task-${tasks.size + 1}`;
      tasks.set(correlation_id,{correlation_id,agent_type:spec.lane,id,status:'pending'} as Task);
      crewTasks[spec.lane] = id;
    }
    const phaseKey = `paris-repair:${args.p_repair_id}:prepare:${runId}`;
    phases.set(phaseKey,{repair_id:args.p_repair_id,run_id:runId,idempotency_key:phaseKey,phase:'prepare',status:'queued'} as Phase);
    runs.push({repair_id:args.p_repair_id,status:'in_progress',run_id:runId,created_at});
    commit({status:'dispatched',workflow_run_id:null,attempt_count:args.p_attempt+1,ledger_revision:args.p_revision+1,
      attempt_history:[...(repair.attempt_history??[]),{event:'dispatch-claimed',attempt:args.p_attempt+1},
        {event:'inprocess-dispatch',runId},{event:'crew-joint-claim',runId}],
      verification:{...(repair.verification??{}),inProcessRunId:runId,crewTasks}});
    return {data:{state:'claimed',repairId:args.p_repair_id,runId,ledgerRevision:args.p_revision+1},error:null};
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
      const task = tasks.get(`paris-repair:${repairId}:${lane}:run:${runId}:initial`);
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

  return { rpc, expectClaim, expectNoClaim };
}

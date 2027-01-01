import { describe, expect, it } from 'vitest';
import {
  REPAIR_ROLE_MODEL,
  RepairGovernanceError,
  assertRepairAction,
  assertGovernedRepairAction,
  claimRepairDeployment,
  createInMemoryRepairEventStore,
  createSupabaseRepairEventStore,
  latestTestGateResult,
  recordLaneVerdict,
  recordRepairEvent,
  recordRepairTestGateResult,
  repairDeploymentClaim,
  teamStateForRepair,
} from '@/lib/ai/runtime/repair-governance';

const repairA = '00000000-0000-4000-8000-0000000000a1';
const repairB = '00000000-0000-4000-8000-0000000000b2';
const sha = 'c'.repeat(40);

describe('one role model at the repair layer', () => {
  it('PARIS is the only patcher and the only deploy claimant', () => {
    expect(() => assertRepairAction('PARIS', 'patch')).not.toThrow();
    expect(() => assertRepairAction('PARIS', 'deploy-claim')).not.toThrow();
    for (const actor of ['ELLIE', 'LIZZY', 'ZORA'] as const) {
      expect(() => assertRepairAction(actor, 'patch')).toThrowError('REPAIR_ROLE_FORBIDDEN');
      expect(() => assertRepairAction(actor, 'deploy-claim')).toThrowError('REPAIR_ROLE_FORBIDDEN');
    }
  });

  it('ELLIE is comms-only and LIZZY is admin/docs-only; ZORA verifies', () => {
    expect(REPAIR_ROLE_MODEL.ELLIE.actions).toEqual(['comms', 'record-verdict']);
    expect(REPAIR_ROLE_MODEL.LIZZY.actions).toEqual(['admin-docs', 'record-verdict']);
    expect(() => assertRepairAction('ELLIE', 'comms')).not.toThrow();
    expect(() => assertRepairAction('ELLIE', 'publish')).toThrowError('REPAIR_ROLE_FORBIDDEN');
    expect(() => assertRepairAction('LIZZY', 'admin-docs')).not.toThrow();
    expect(() => assertRepairAction('LIZZY', 'publish')).toThrowError('REPAIR_ROLE_FORBIDDEN');
    expect(() => assertRepairAction('ZORA', 'verify')).not.toThrow();
    expect(() => assertRepairAction('ZORA', 'test-gate')).not.toThrow();
  });

  it('an out-of-lane attempt is refused with the named error and the refusal is recorded', async () => {
    const store = createInMemoryRepairEventStore();
    await expect(
      assertGovernedRepairAction(store, { repairId: repairA, actor: 'ELLIE', action: 'patch' }),
    ).rejects.toThrowError('REPAIR_ROLE_FORBIDDEN');
    await expect(
      claimRepairDeployment(store, { repairId: repairA, actor: 'LIZZY', releaseSha: sha }),
    ).rejects.toThrowError('REPAIR_ROLE_FORBIDDEN');
    const events = await store.list(repairA);
    expect(events.filter((event) => event.event === 'role-refused')).toHaveLength(2);
    expect(events.every((event) => event.repairId === repairA)).toBe(true);
  });
});

describe('single-ID continuity across a handoff', () => {
  it('one repair ID carries intake → claim → ZORA verdict → gate → deploy claim', async () => {
    const store = createInMemoryRepairEventStore();
    await recordRepairEvent(store, { repairId: repairA, actor: 'PARIS', event: 'intake' });
    await recordRepairEvent(store, { repairId: repairA, actor: 'PARIS', event: 'claim', payload: { runId: 7 } });
    await recordRepairEvent(store, { repairId: repairA, actor: 'ZORA', event: 'lane-assignment', payload: { lane: 'ZORA' } });
    // The handoff: PARIS hands verification to ZORA under the same ID.
    const verdict = await recordLaneVerdict(store, { repairId: repairA, actor: 'ZORA', verdict: 'CLEAR', line: 'RULES CLEAR' });
    expect(verdict.repairId).toBe(repairA);
    expect(verdict.role).toBe('verification');
    await recordRepairTestGateResult(store, { repairId: repairA, actor: 'ZORA', passed: true, evidence: { basis: 'ci-required-gate' } });
    const claim = await claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha });
    expect(claim.repairId).toBe(repairA);
    const events = await store.list(repairA);
    expect(events.map((event) => event.event)).toEqual([
      'intake',
      'claim',
      'lane-assignment',
      'lane-verdict',
      'test-gate-result',
      'deploy-claimed',
    ]);
    expect(new Set(events.map((event) => event.repairId))).toEqual(new Set([repairA]));
    expect(await store.list(repairB)).toEqual([]);
  });
});

describe('test gate and single deployment authority per repair', () => {
  it('deploy is refused without a passing gate record, allowed with one, and refused a second time', async () => {
    const store = createInMemoryRepairEventStore();
    await expect(claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha }))
      .rejects.toThrowError('REPAIR_TEST_GATE_REQUIRED');
    // A FAILED gate result does not open the gate.
    await recordRepairTestGateResult(store, { repairId: repairA, actor: 'PARIS', passed: false });
    await expect(claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha }))
      .rejects.toThrowError('REPAIR_TEST_GATE_REQUIRED');
    await recordRepairTestGateResult(store, { repairId: repairA, actor: 'PARIS', passed: true });
    const claim = await claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha });
    expect(claim.event).toBe('deploy-claimed');
    expect(claim.payload.releaseSha).toBe(sha);
    // Second deploy attempt for the same repair: refused and logged.
    await expect(claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha }))
      .rejects.toThrowError('REPAIR_DEPLOY_ALREADY_CLAIMED');
    const events = await store.list(repairA);
    expect(events.filter((event) => event.event === 'deploy-claimed')).toHaveLength(1);
    expect(events.filter((event) => event.event === 'deploy-refused').map((event) => event.payload.reason)).toEqual([
      'REPAIR_TEST_GATE_REQUIRED',
      'REPAIR_TEST_GATE_REQUIRED',
      'REPAIR_DEPLOY_ALREADY_CLAIMED',
    ]);
    expect(repairDeploymentClaim(events)?.payload.releaseSha).toBe(sha);
    expect(latestTestGateResult(events)?.payload.passed).toBe(true);
  });

  it('a ZORA verdict on one repair never gates an unrelated repair (Dec 8 no-bottleneck rule)', async () => {
    const store = createInMemoryRepairEventStore();
    await recordLaneVerdict(store, { repairId: repairA, actor: 'ZORA', verdict: 'BLOCKING', line: 'RULES BLOCKING' });
    await recordRepairTestGateResult(store, { repairId: repairB, actor: 'ZORA', passed: true });
    // Repair B deploys on its own gate record; repair A's BLOCKING
    // verdict is a recorded signal on A, not a block on B. And repair
    // A itself is gated by the test gate, not by the verdict: with a
    // passing gate record of its own it may claim — the verdict flags
    // rework in the record, it does not silently veto deployment.
    await expect(claimRepairDeployment(store, { repairId: repairB, actor: 'PARIS', releaseSha: sha })).resolves.toBeTruthy();
    await recordRepairTestGateResult(store, { repairId: repairA, actor: 'PARIS', passed: true });
    await expect(claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha })).resolves.toBeTruthy();
  });
});

describe('truthful team state mapping', () => {
  it('maps real ledger statuses honestly, including verified-without-a-release', () => {
    expect(teamStateForRepair({ status: 'queued' })).toBe('queued');
    expect(teamStateForRepair({ status: 'dispatched' })).toBe('assigned');
    expect(teamStateForRepair({ status: 'patching' })).toBe('assigned');
    expect(teamStateForRepair({ status: 'validating' })).toBe('testing');
    expect(teamStateForRepair({ status: 'verifying' })).toBe('testing');
    expect(teamStateForRepair({ status: 'deploying' })).toBe('deploying');
    expect(teamStateForRepair({ status: 'blocked' })).toBe('blocked');
    expect(teamStateForRepair({ status: 'failed' })).toBe('failed');
    expect(teamStateForRepair({ status: 'verified', release_sha: sha })).toBe('deployed');
    expect(teamStateForRepair({ status: 'verified', release_sha: null })).toBe('verified-undeployed');
  });
});

describe('supabase event store (function-mediated, append-only table)', () => {
  it('round-trips through the record/read functions', async () => {
    const rows: any[] = [];
    const db = {
      rpc: async (fn: string, args: any) => {
        if (fn === 'record_paris_repair_event') {
          const row = {
            id: rows.length + 1, repair_id: args.p_repair_id, actor: args.p_actor, role: args.p_role,
            event: args.p_event, payload: args.p_payload, created_at: new Date().toISOString(),
          };
          rows.push(row);
          return { data: [{ id: row.id, created_at: row.created_at }], error: null };
        }
        if (fn === 'read_paris_repair_events') {
          return { data: rows.filter((row) => row.repair_id === args.p_repair_id), error: null };
        }
        return { data: null, error: { message: 'unknown function' } };
      },
    };
    const store = createSupabaseRepairEventStore(db);
    await recordRepairTestGateResult(store, { repairId: repairA, actor: 'ZORA', passed: true });
    const claim = await claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha });
    expect(claim.payload.releaseSha).toBe(sha);
    const events = await store.list(repairA);
    expect(events.map((event) => event.event)).toEqual(['test-gate-result', 'deploy-claimed']);
  });

  it('reports REPAIR_EVENT_LOG_UNAVAILABLE when the migration has not landed', async () => {
    const db = {
      rpc: async () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.read_paris_repair_events in the schema cache' },
      }),
    };
    const store = createSupabaseRepairEventStore(db);
    await expect(store.list(repairA)).rejects.toMatchObject({ code: 'REPAIR_EVENT_LOG_UNAVAILABLE' });
    await expect(claimRepairDeployment(store, { repairId: repairA, actor: 'PARIS', releaseSha: sha }))
      .rejects.toMatchObject({ code: 'REPAIR_EVENT_LOG_UNAVAILABLE' });
    expect(new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE')).toBeInstanceOf(Error);
  });
});

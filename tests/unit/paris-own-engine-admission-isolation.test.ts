import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  policyEnabled: false,
  admissionState: 'approved',
  reads: [] as string[],
  mutations: [] as { table: string; operation: string }[],
  actorId: '22222222-2222-4222-8222-222222222222',
  repairId: '11111111-1111-4111-8111-111111111111',
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      h.reads.push(table);
      const authorizedAt = Date.now();
      const active = h.admissionState === 'active';
      const rows: Record<string, unknown> = {
        paris_autopilot_policy: { id: true, enabled: h.policyEnabled, actor_id: h.actorId },
        paris_code_repairs: {
          id: h.repairId, actor_id: h.actorId, status: active ? 'patching' : 'queued',
          goal: 'Correct the independently observed failing operation.',
          fingerprint: 'workflow:owned-admission-isolation', source_job_id: null,
          ledger_revision: active ? 2 : 0, attempt_count: active ? 1 : 0,
          workflow_run_id: active ? 71 : null,
        },
        // A valid, exact repair grant exists. Its authority is restricted to
        // the admission controller and must not leak into the older loop.
        paris_repair_admissions: {
          id: '33333333-3333-4333-8333-333333333333',
          repair_id: h.repairId,
          actor_id: h.actorId,
          authorized_by: h.actorId,
          authorized_at: new Date(authorizedAt).toISOString(),
          state: h.admissionState,
          expires_at: new Date(authorizedAt + 30 * 60_000).toISOString(),
          expected_revision: 0,
          expected_attempt: 0,
          expected_main_sha: 'a'.repeat(40),
          source_snapshot: {
            goal: 'Correct the independently observed failing operation.',
            fingerprint: 'workflow:owned-admission-isolation', source_job_id: null,
          },
          source_evidence: active ? { verified: true, kind: 'workflow' } : null,
          revoked_at: null,
          closed_at: null,
          dispatch_nonce: '44444444-4444-4444-8444-444444444444',
          dispatch_monitor_run_id: active ? 70 : null,
          dispatch_monitor_run_attempt: active ? 1 : null,
          dispatched_at: active ? new Date(authorizedAt).toISOString() : null,
          worker_run_id: active ? 71 : null,
          worker_run_attempt: active ? 1 : null,
          worker_sha: active ? 'a'.repeat(40) : null,
        },
      };
      if (!(table in rows)) throw new Error(`Unexpected table: ${table}`);
      const result = async () => ({ data: rows[table], error: null });
      const query: any = {
        select: () => query,
        eq: () => query,
        maybeSingle: result,
        single: result,
        insert: () => { h.mutations.push({ table, operation: 'insert' }); return query; },
        update: () => { h.mutations.push({ table, operation: 'update' }); return query; },
      };
      return query;
    },
  }),
}));

import { runOwnEngineLoop } from '@/lib/devstudio/own-engine/agent-loop';
import { createOwnEngineRepair, createParisOwnEngineLedger } from '@/lib/devstudio/own-engine/paris-ledger';

beforeEach(() => {
  h.policyEnabled = false;
  h.admissionState = 'approved';
  h.reads = [];
  h.mutations = [];
});

describe('single-repair admission cannot authorize the legacy own-engine loop', () => {
  it('does not create a legacy repair when an exact scoped approval exists but global admissions are paused', async () => {
    await expect(createOwnEngineRepair({
      goal: 'Correct the independently observed failing operation.',
      actorId: h.actorId,
      branch: 'studio/owned-admission-isolation',
    })).rejects.toThrow('OWN_ENGINE_APPROVAL_REQUIRED');

    expect(h.reads).toEqual(['paris_autopilot_policy']);
    expect(h.mutations).toEqual([]);
  });

  it.each(['approved', 'active'])('does not execute the named legacy repair with a %s scoped grant', async state => {
    h.admissionState = state;
    const runTask = vi.fn();
    const executeHands = vi.fn();

    await expect(runOwnEngineLoop({
      goal: 'Correct the independently observed failing operation.',
      repairId: h.repairId,
      actorId: h.actorId,
      branch: 'studio/owned-admission-isolation',
      title: 'Repair the observed operation',
      maxAttempts: 1,
    }, {
      runTask,
      executeHands,
      ledger: createParisOwnEngineLedger(),
      modelConnection: () => ({ configured: true, tier: 'cpu' }),
    })).rejects.toThrow('OWN_ENGINE_APPROVAL_REQUIRED');

    expect(runTask).not.toHaveBeenCalled();
    expect(executeHands).not.toHaveBeenCalled();
    expect(h.reads).toEqual(['paris_autopilot_policy']);
    expect(h.mutations).toEqual([]);
  });

  it('retains the older exact owner/status approval when its own global policy is enabled', async () => {
    h.policyEnabled = true;
    await expect(createParisOwnEngineLedger().verifyApproval({
      repairId: h.repairId,
      actorId: h.actorId,
    })).resolves.toBeUndefined();

    expect(h.reads).toEqual(['paris_autopilot_policy', 'paris_code_repairs']);
    expect(h.mutations).toEqual([]);
  });
});

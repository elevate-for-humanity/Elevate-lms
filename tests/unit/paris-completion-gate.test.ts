import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { certifiedVerificationFixture, releaseAcceptanceResponse } from '../helpers/paris-certification-fixture';

/**
 * Completion-evidence gate (Elizabeth, 2026-12-08): no PARIS task or
 * repair closes as completed/certified without verified production
 * evidence. These tests drive the three gated paths — repair
 * certification (certifyVerifiedRepair), the Dev Studio task runner,
 * and the autonomous recovery sweeper's atomic disposition — plus the
 * runner's retry ceiling.
 */

const h = vi.hoisted(() => ({ row: null as any, updates: [] as any[] }));
vi.mock('server-only', () => ({}));
// These receipts exercise independent release proof without a configured QA
// signing provider. Secret hydration and external telemetry are separate tests.
vi.mock('@/lib/secrets', () => ({ getSecret: async () => undefined }));
vi.mock('@/lib/devstudio/github-token', () => ({ getGitHubHeaders: async () => ({ Authorization: 'Bearer test-only' }) }));
vi.mock('@/lib/devstudio/github-app-token', () => ({ getGitHubAppToken: async () => 'app-only-fixture' }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      let values: any; let projection = '*'; const eqs: any[] = [];
      const q: any = {
        select: (fields = '*') => { projection = fields; return q; },
        eq: (k: any, v: any) => { eqs.push([k, v]); return q; },
        update: (v: any) => { values = v; return q; },
        maybeSingle: async () => {
          if (table !== 'paris_code_repairs') return { data: null, error: null };
          if (!values) return { data: eqs.every(([k, v]) => h.row?.[k] === v) ? h.row : null, error: null };
          if (!eqs.every(([k, v]) => h.row?.[k] === v)) return { data: null, error: null };
          h.updates.push(values); h.row = { ...h.row, ...values, ledger_revision: h.row.ledger_revision + 1 }; values = undefined; eqs.length = 0;
          return { data: projection === '*' ? h.row : Object.fromEntries(projection.split(',').map(key => [key, h.row[key]])), error: null };
        },
      };
      return q;
    },
  }),
}));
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

import { certifyVerifiedRepair } from '@/lib/ai/runtime/code-repair';
import { executeAICommand } from '@/lib/ai/runtime/command-executor';
import { runTaskExecution } from '@/lib/devstudio/os/task-runner';
import { createSupabaseRecoveryAdapter } from '@/lib/recovery/supabase-recovery-adapter.mjs';
import { sweepQueue } from '@/lib/recovery/autonomous-recovery-sweeper.mjs';

const SHA = 'a'.repeat(40);
const SRC = 'b'.repeat(40);
const ORIGINS = [
  'https://admin.elevateforhumanity.org',
  'https://app.elevateforhumanity.org',
  'https://www.elevateforhumanity.org',
].map((origin) => ({ origin, ok: true, commit: SHA, expectedSha: SHA, verified: true }));

function fullVerification() {
  const { completionEvidence: _gateIsEvaluatedByTheWriter, ...receipts } = certifiedVerificationFixture({ releaseSha: SHA, sourceSha: SRC });
  return {
    ...receipts,
    tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
    runtimeVerifiedAt: '2026-12-08T01:00:00.000Z', runtimeOrigins: ORIGINS,
    symptom: 'Independent regression tests and exact production runtime verified.',
    pullRequest: { number: 3210, headSha: SRC },
    protectedMergeResult: { merged: true, mergeCommitSha: SHA, headSha: SRC, prNumber: 3210 },
    ciEvidence: { runId: 48061261511, sha: SHA, workflow: 'ci.yml', conclusion: 'success' },
    dualMode: 'off',
  };
}

function verifyingRepair() {
  return {
    id: 'repair-1', status: 'verifying', release_sha: SHA, source_job_id: null,
    ledger_revision: 3, dual_mode: 'off',
    candidate: { branch: { sha: SRC }, base_sha: 'd'.repeat(40) },
    verification: { pullRequest: { number: 3210, headSha: SRC } },
  };
}

describe('certifyVerifiedRepair — the certification choke point', () => {
  beforeEach(() => {
    h.row = verifyingRepair(); h.updates = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const response = releaseAcceptanceResponse(url, SHA);
      if (!response) throw Error('Unexpected certification fixture request: ' + url);
      return response;
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses certification without a green CI run for the exact commit', async () => {
    const verification: any = fullVerification();
    delete verification.ciEvidence;
    const result = await certifyVerifiedRepair(h.row, verification, SHA);
    expect(result).toEqual({ certified: false, missing: ['CI_RUN_GREEN'] });
    expect(h.row.status).toBe('verifying');
    expect(h.row.verification.completionBlocked).toEqual(['CI_RUN_GREEN']);
    expect(h.row.verification.completionEvidence.complete).toBe(false);
  });

  it('refuses certification when production serves a different commit', async () => {
    const verification: any = fullVerification();
    verification.runtimeOrigins = ORIGINS.map((p: any) => ({ ...p, commit: 'c'.repeat(40) }));
    const result = await certifyVerifiedRepair(h.row, verification, SHA);
    expect(result.certified).toBe(false);
    expect(result.missing).toContain('PRODUCTION_COMMIT_MATCH');
    expect(h.row.status).toBe('verifying');
  });

  it('certifies with all five evidence items and records the passing verdict', async () => {
    const result = await certifyVerifiedRepair(h.row, fullVerification(), SHA);
    expect(result).toEqual({ certified: true, missing: [] });
    expect(h.row.status).toBe('verified');
    expect(h.row.verification.completionEvidence.complete).toBe(true);
    expect(h.row.verification.completionBlocked).toEqual([]);
    expect(h.row.verification.zoraGate).toMatchObject({ allowed: false, code: 'ZORA_VERIFICATION_REQUIRED' });
  });

  it.each(['e2e-desktop-chrome.yml', 'accessibility-monitor.yml'])('refuses certification without the exact %s acceptance run', async workflow => {
    const acceptedFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes(`/workflows/${workflow}/runs`)
      ? Response.json({ total_count: 0, workflow_runs: [] }) : acceptedFetch(url)));
    const result = await certifyVerifiedRepair(h.row, fullVerification(), SHA);
    expect(result).toEqual({ certified: false, missing: ['EXACT_RELEASE_BROWSER_ACCESSIBILITY_AND_PATCH_RECEIPTS'] });
    expect(h.row.status).toBe('verifying');
    expect(h.updates.some(update => update.status === 'verified')).toBe(false);
  });

  it.each(['native deployment', 'original patch head'])('refuses certification without the %s receipt', async missing => {
    const verification: any = fullVerification();
    if (missing === 'native deployment') delete verification.webDeploymentEvidence;
    else h.row.verification.pullRequest.headSha = 'c'.repeat(40);
    const result = await certifyVerifiedRepair(h.row, verification, SHA);
    expect(result).toEqual({ certified: false, missing: ['EXACT_RELEASE_BROWSER_ACCESSIBILITY_AND_PATCH_RECEIPTS'] });
    expect(h.row.status).toBe('verifying');
    expect(h.updates.some(update => update.status === 'verified')).toBe(false);
  });

  it('a certified record whose evidence was edited after evaluation no longer reads certified', async () => {
    const { certifiedRepairSha } = await import('@/lib/ai/runtime/repair-certification.server.mjs');
    const result = await certifyVerifiedRepair(h.row, fullVerification(), SHA);
    expect(result.certified).toBe(true);
    expect(certifiedRepairSha(h.row)).toBe(SHA);
    const tampered = {
      ...h.row,
      verification: {
        ...h.row.verification,
        completionEvidence: { ...h.row.verification.completionEvidence, productionCommit: 'c'.repeat(40) },
      },
    };
    expect(certifiedRepairSha(tampered)).toBeNull();
  });
});

/** Stateful fake for the task runner: updates apply only when every
 * eq fence matches the row's current state, mirroring the real CAS. */
function runnerFakeDb(task: any, repair?: any) {
  const updates: { table: string; patch: any }[] = [];
  const steps = [
    { id: 'step-resolve', action_type: 'resolve', action: 'resolve' },
    { id: 'step-execute', action_type: 'execute', action: 'execute' },
    { id: 'step-record', action_type: 'record', action: 'record' },
  ];
  const from = (table: string): any => {
    let patch: any; const eqs: [string, any][] = [];
    const q: any = {
      select: () => q, order: () => q, limit: () => q, is: () => q, or: () => q,
      eq: (k: string, v: any) => { eqs.push([k, v]); return q; },
      update: (p: any) => { patch = p; return q; },
      insert: (p: any) => { updates.push({ table, patch: p }); return q; },
      single: async () => ({ data: table === 'ai_tasks' ? task : null, error: null }),
      maybeSingle: async () => {
        const row = table === 'ai_tasks' ? task : table === 'paris_code_repairs' ? repair : null;
        if (patch) {
          if (row && eqs.every(([k, v]) => row[k] === v)) {
            Object.assign(row, patch); updates.push({ table, patch });
            return { data: { id: row.id }, error: null };
          }
          return { data: null, error: null };
        }
        return { data: row ?? null, error: null };
      },
      then: (resolve: any) =>
        Promise.resolve(table === 'ai_task_steps' ? { data: steps, error: null } : { data: null, error: null }).then(resolve),
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: true, error: null }) } as any, updates };
}

function planningTask(extra: Record<string, any> = {}) {
  return {
    id: 'task-1', status: 'planning', attempts: 0, agent_id: null, agent_type: 'PARIS',
    title: 'Repair-linked task', command: 'Fix the orientation page',
    tool_name: 'studio.engineering.execute', tool_input: {}, tool_output: { repairId: 'repair-1' },
    tenant_id: null, trace_id: 'trace-1', correlation_id: 'trace-1',
    studio_run_id: null, studio_run_step_id: null, risk_tags: [], approval_status: 'not_required',
    plan_json: { steps: [{ input_json: { command: 'Fix the orientation page' } }] },
    ...extra,
  };
}

const executeMock = vi.mocked(executeAICommand);

describe('task runner — completion gate and retry ceiling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    executeMock.mockImplementation(async () => ({
      ok: true, executed: true, status: 'completed', message: 'done',
      tool: 'studio.engineering.execute', payload: {}, traceId: 'trace-1',
    }) as never);
  });

  it('refuses to complete a repair-linked task while the repair is uncertified', async () => {
    const task = planningTask();
    const repair = { id: 'repair-1', status: 'verifying', release_sha: SHA, candidate: null, verification: {}, source_job_id: null };
    const { db, updates } = runnerFakeDb(task, repair);
    await runTaskExecution(db, 'task-1', 'admin');
    expect(executeMock).toHaveBeenCalledOnce();
    expect(updates.some((u) => u.table === 'ai_tasks' && u.patch.status === 'completed')).toBe(false);
    const refusal = updates.find((u) => u.table === 'ai_tasks' && u.patch.result_json?.completionBlocked);
    expect(refusal?.patch.result_json.completionBlocked).toEqual([
      'SOURCE_COMMIT_SHA', 'MERGE_PULL_REQUEST', 'CI_RUN_GREEN', 'PRODUCTION_COMMIT_MATCH', 'LIVE_VERIFICATION',
    ]);
    expect(task.status).toBe('running');
  });

  it('completes a repair-linked task once the repair is certified, evidence attached', async () => {
    const task = planningTask();
    const repair = {
      id: 'repair-1', status: 'verified', release_sha: SHA, source_job_id: null,
      candidate: { branch: { sha: SRC } },
      verification: certifiedVerificationFixture({ releaseSha: SHA, sourceSha: SRC }),
    };
    const { db, updates } = runnerFakeDb(task, repair);
    await runTaskExecution(db, 'task-1', 'admin');
    const completed = updates.find((u) => u.table === 'ai_tasks' && u.patch.status === 'completed');
    expect(completed).toBeTruthy();
    expect(completed?.patch.result_json.completionEvidence.complete).toBe(true);
    expect(completed?.patch.result_json.completionBlocked).toEqual([]);
    expect(task.status).toBe('completed');
  });

  it('parks a retry that would exceed the attempt ceiling instead of executing', async () => {
    const task = planningTask({
      status: 'failed', attempts: 3, max_attempts: 3, tool_name: 'system.health', tool_output: {},
    });
    const { db } = runnerFakeDb(task);
    await runTaskExecution(db, 'task-1', 'admin', { actorRoles: [], expectedRetryAttempt: 3 });
    expect(executeMock).not.toHaveBeenCalled();
    expect(task.status).toBe('blocked');
    expect(task.attempts).toBe(4);
    expect(String(task.error_message)).toContain('retry budget exhausted');
  });

  it('an unlinked task still completes on executor evidence (no production claim)', async () => {
    const task = planningTask({ tool_output: {}, tool_name: 'system.health' });
    executeMock.mockImplementation(async () => ({
      ok: true, executed: true, status: 'completed', message: 'done',
      tool: 'system.health', payload: {}, traceId: 'trace-1',
    }) as never);
    const { db, updates } = runnerFakeDb(task);
    await runTaskExecution(db, 'task-1', 'admin');
    expect(updates.some((u) => u.table === 'ai_tasks' && u.patch.status === 'completed')).toBe(true);
  });

  it('refuses to complete an unlinked engineering task whose run produced no repository change', async () => {
    const task = planningTask({ tool_output: {} });
    const { db, updates } = runnerFakeDb(task);
    await runTaskExecution(db, 'task-1', 'admin');
    expect(updates.some((u) => u.table === 'ai_tasks' && u.patch.status === 'completed')).toBe(false);
    const refusal = updates.find((u) => u.table === 'ai_tasks' && u.patch.result_json?.completionBlocked);
    expect(refusal?.patch.result_json.completionBlocked).toEqual([
      'RUN_BRANCH_COMMIT', 'RUN_CHANGED_FILES', 'RUN_COMMIT_RECEIPT',
    ]);
    expect(task.status).toBe('running');
  });

  it('completes an unlinked engineering task on run-produced branch, change and commit evidence', async () => {
    const task = planningTask({ tool_output: {} });
    executeMock.mockImplementation(async () => ({
      ok: true, executed: true, status: 'completed', message: 'done',
      tool: 'studio.engineering.execute', traceId: 'trace-1',
      payload: {
        branch: { name: 'studio/task-1', sha: SRC }, base_sha: SHA,
        changed_files: ['lib/example.ts', 'tests/unit/example.test.ts'],
        commits: [{ sha: SRC }],
      },
    }) as never);
    const { db, updates } = runnerFakeDb(task);
    await runTaskExecution(db, 'task-1', 'admin');
    const completed = updates.find((u) => u.table === 'ai_tasks' && u.patch.status === 'completed');
    expect(completed).toBeTruthy();
    expect(completed?.patch.result_json.runEvidence.complete).toBe(true);
    expect(completed?.patch.result_json.runEvidence.headCommit).toBe(SRC);
    expect(task.status).toBe('completed');
  });
});

describe('autonomous recovery — atomic disposition', () => {
  const D = 86_400_000;
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

  function atomicFakeDb() {
    const state = {
      events: [] as any[],
      row: { id: 'ai-q1', status: 'queued', attempts: 0, max_attempts: 3, created_at: iso(40 * D), updated_at: iso(40 * D) },
      loseClaim: false,
    };
    const db: any = {
      rpc: async (_fn: string, args: any) => {
        // The real function runs in ONE transaction: the signature
        // insert comes first (a duplicate short-circuits), then the
        // guarded row write; a lost claim raises and rolls the ledger
        // insert back with the row write.
        if (state.events.some((e) => e.signature === args.p_event.signature)) return { data: 'duplicate', error: null };
        if (state.loseClaim || state.row.status !== args.p_expected_status || state.row.updated_at !== args.p_expected_updated_at) {
          return { data: null, error: { code: 'AR001', message: 'AUTONOMOUS_RECOVERY_LOST_CLAIM' } };
        }
        state.events.push(args.p_event);
        if (args.p_patch) Object.assign(state.row, args.p_patch);
        return { data: 'applied', error: null };
      },
    };
    return { db, state };
  }

  it('a mid-recovery failure leaves the prior consistent state — no stranded event', async () => {
    const { db, state } = atomicFakeDb();
    const adapter = createSupabaseRecoveryAdapter(db);
    const row = { ...state.row };
    const disposition: any = { action: 'retry', kind: 'queued', reason: 'stale', attempts: 0, maxAttempts: 3, nextAttemptAt: null };
    const event: any = {
      queue_name: 'ai_tasks', record_id: row.id, action: 'retry', reason: 'stale',
      attempts_before: 0, max_attempts: 3, signature: 'sig-1', sweeper_id: 'test',
    };
    state.loseClaim = true;
    await expect(adapter.applyRecoveryDisposition('ai_tasks', row, disposition, event)).resolves.toBe('lost_claim');
    // Rollback semantics: the event did NOT persist and the row is untouched,
    // so the next sweep sees a clean row instead of a duplicate signature.
    expect(state.events).toHaveLength(0);
    expect(state.row.status).toBe('queued');
    expect(state.row.attempts).toBe(0);
    state.loseClaim = false;
    await expect(adapter.applyRecoveryDisposition('ai_tasks', row, disposition, event)).resolves.toBe('applied');
    expect(state.events).toHaveLength(1);
    expect(state.row.status).toBe('queued');
    await expect(adapter.applyRecoveryDisposition('ai_tasks', row, disposition, event)).resolves.toBe('duplicate');
    expect(state.events).toHaveLength(1);
  });

  it('reports unavailable when the RPC is not deployed, so the sweeper can fall back', async () => {
    const noRpc = createSupabaseRecoveryAdapter({} as any);
    await expect(
      noRpc.applyRecoveryDisposition('ai_tasks', { id: 'x', status: 'queued' } as any, { action: 'retry' } as any, {} as any),
    ).resolves.toBe('unavailable');
    const notDeployed = createSupabaseRecoveryAdapter({
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
    } as any);
    await expect(
      notDeployed.applyRecoveryDisposition('ai_tasks', { id: 'x', status: 'queued' } as any, { action: 'retry' } as any, {} as any),
    ).resolves.toBe('unavailable');
  });

  it('the sweeper uses the single atomic call when the adapter offers it', async () => {
    const row = { id: 'ai-q1', status: 'queued', attempts: 0, max_attempts: 3, created_at: iso(40 * D), updated_at: iso(40 * D) };
    const calls: string[] = [];
    const adapter: any = {
      listCandidates: async () => [row],
      applyRecoveryDisposition: async () => { calls.push('atomic'); return 'applied'; },
      recordEvent: async () => { calls.push('recordEvent'); return true; },
      claim: async () => { calls.push('claim'); return true; },
      applyDisposition: async () => { calls.push('applyDisposition'); },
    };
    const summary = await sweepQueue(adapter, 'ai_tasks', { sweeperId: 'test' });
    expect(calls).toEqual(['atomic']);
    expect(summary.retried).toBe(0);
    expect(summary.escalated).toBe(1);
  });
});

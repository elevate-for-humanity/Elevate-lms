import { expect, it, vi } from 'vitest';
import {
  classifyMachineryRefusal,
  machineryGapFingerprint,
  buildMachineryBrief,
  recordMachineryGap,
  runMachineryGapWatch,
  UNDISPATCHED_RUN_AFTER_MS,
} from '@/lib/ai/paris/machinery-gaps';

vi.mock('server-only', () => ({}));

// ---------------------------------------------------------------------------
// Fixture DB: a lazy, thenable stand-in for the Supabase query builder,
// covering exactly the shapes lib/ai/paris/machinery-gaps.ts uses.
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

function resolveCol(row: Row, col: string): unknown {
  if (col.includes('->>')) {
    const [head, key] = col.split('->>');
    return (row[head] as Row | undefined)?.[key];
  }
  return row[col];
}

class FakeQuery {
  mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  payload: any = null;
  selectOpts: any = null;
  filters: Array<(row: Row) => boolean> = [];
  orderSpec: { col: string; ascending: boolean } | null = null;
  limitN: number | null = null;

  constructor(private db: FixtureDb, private table: string) {}

  select(_cols?: string, opts?: any) {
    if (opts) this.selectOpts = opts;
    return this;
  }
  insert(row: any) { this.mode = 'insert'; this.payload = row; return this; }
  update(row: any) { this.mode = 'update'; this.payload = row; return this; }
  upsert(row: any) { this.mode = 'upsert'; this.payload = row; return this; }
  eq(col: string, val: unknown) {
    this.filters.push((row) => resolveCol(row, col) === val);
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filters.push((row) => vals.includes(resolveCol(row, col)));
    return this;
  }
  not(col: string, op: string, val: unknown) {
    this.filters.push((row) => {
      const v = resolveCol(row, col);
      if (op === 'is' && val === null) return v !== null && v !== undefined;
      return v !== val;
    });
    return this;
  }
  lt(col: string, val: string) {
    this.filters.push((row) => String(resolveCol(row, col)) < val);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderSpec = { col, ascending: opts?.ascending !== false };
    return this;
  }
  limit(n: number) { this.limitN = n; return this; }

  private matching(): Row[] {
    let rows = (this.db.tables[this.table] ?? []).filter((row) => this.filters.every((f) => f(row)));
    if (this.orderSpec) {
      const { col, ascending } = this.orderSpec;
      rows = [...rows].sort((a, b) => {
        const av = String(resolveCol(a, col) ?? '');
        const bv = String(resolveCol(b, col) ?? '');
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (this.limitN !== null) rows = rows.slice(0, this.limitN);
    return rows;
  }

  private execute(): { data: any; error: any; count?: number } {
    const table = (this.db.tables[this.table] ??= []);
    if (this.mode === 'insert') {
      const row = { id: `row-${++this.db.seq}`, created_at: new Date().toISOString(), ...this.payload };
      table.push(row);
      return { data: row, error: null };
    }
    if (this.mode === 'upsert') {
      const key = this.payload?.idempotency_key;
      if (!key || !table.some((r) => r.idempotency_key === key)) table.push({ id: `row-${++this.db.seq}`, ...this.payload });
      return { data: null, error: null };
    }
    if (this.mode === 'update') {
      const rows = this.matching();
      for (const row of rows) Object.assign(row, this.payload);
      return { data: rows, error: null };
    }
    if (this.selectOpts?.count === 'exact' && this.selectOpts?.head) {
      return { data: null, error: null, count: this.matching().length };
    }
    return { data: this.matching().map((r) => ({ ...r })), error: null };
  }

  single() {
    const { data, error } = this.execute();
    if (Array.isArray(data)) return Promise.resolve({ data: data[0] ?? null, error });
    return Promise.resolve({ data, error });
  }
  maybeSingle() {
    const { data, error } = this.execute();
    if (Array.isArray(data)) return Promise.resolve({ data: data[0] ?? null, error });
    return Promise.resolve({ data, error });
  }
  then(resolve: (v: any) => void, reject?: (e: any) => void) {
    try {
      resolve(this.execute());
    } catch (e) {
      if (reject) reject(e);
    }
  }
}

class FixtureDb {
  tables: Record<string, Row[]> = {};
  seq = 0;
  from(table: string) {
    return new FakeQuery(this, table);
  }
}

const NOW = new Date('2026-12-24T12:00:00.000Z');
const iso = (msAgo: number) => new Date(NOW.getTime() - msAgo).toISOString();

function baseDb(): FixtureDb {
  const db = new FixtureDb();
  db.tables['ai_agents'] = [{ id: 'agent-paris', slug: 'paris', metadata: {} }];
  db.tables['paris_autopilot_policy'] = [{ id: true, actor_id: 'owner-1', enabled: true }];
  db.tables['paris_machinery_gaps'] = [];
  db.tables['paris_code_repairs'] = [];
  db.tables['ultimate_build_jobs'] = [];
  db.tables['studio_runs'] = [];
  db.tables['studio_run_steps'] = [];
  db.tables['ai_tasks'] = [];
  db.tables['notifications'] = [];
  return db;
}

function enqueueStub() {
  const calls: any[] = [];
  let n = 0;
  const fn = async (input: any) => {
    calls.push(input);
    n += 1;
    return { id: `build-repair-${n}` };
  };
  return { fn, calls };
}

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------

it('classifier: the planner rejection is a planner_gate_rejection wall', () => {
  const c = classifyMachineryRefusal({
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
  });
  expect(c?.wallClass).toBe('planner_gate_rejection');
});

it('classifier: an undispatched run type is its own wall class', () => {
  const c = classifyMachineryRefusal({ component: 'studio-run dispatch', code: 'RUN_NEVER_DISPATCHED' });
  expect(c?.wallClass).toBe('undispatched_run_type');
});

it('classifier: a configure leg refused provisioning authority is provision_authority_missing', () => {
  const c = classifyMachineryRefusal({
    component: 'cloud-budget-alerts configure leg',
    code: 'HTTP 403',
    message: 'PERMISSION_DENIED while provisioning the budget notification subscription',
  });
  expect(c?.wallClass).toBe('provision_authority_missing');
});

it('classifier: a success that never wrote its record is record_path_unwritten', () => {
  const c = classifyMachineryRefusal({ component: 'owned-model sync', code: 'SYNC_RECORD_MISSING' });
  expect(c?.wallClass).toBe('record_path_unwritten');
});

it('classifier: a consumer reading a field no producer emits is contract_mismatch', () => {
  const c = classifyMachineryRefusal({
    component: 'student-career-production-acceptance',
    code: 'CONTRACT_FIELD_MISSING',
    message: 'version field commit is not emitted by any app',
  });
  expect(c?.wallClass).toBe('contract_mismatch');
});

it('classifier: beyond-held authority outranks the provisioning pattern', () => {
  const c = classifyMachineryRefusal({
    component: 'github app key creation',
    code: 'HTTP 403',
    message: 'provisioning requires a UI-only creation the platform cannot perform',
    authorityBeyondHeld: true,
  });
  expect(c?.wallClass).toBe('permission_beyond_held_authority');
});

it('classifier: ordinary failures are not walls', () => {
  expect(classifyMachineryRefusal({ component: 'worker', code: 'ECONNRESET' })).toBeNull();
  expect(classifyMachineryRefusal({ component: 'worker', message: 'assertion failed: expected 200, got 500' })).toBeNull();
  expect(classifyMachineryRefusal({ component: 'worker', code: 'ULTIMATE_INTERNAL_REPAIR_REQUIRED' })).toBeNull();
});

it('classifier: the scene-license evidence wall is NOT a machinery build (evidence is never fabricated)', () => {
  expect(
    classifyMachineryRefusal({
      component: 'planDraftSourceReconciliation',
      code: 'ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED',
    }),
  ).toBeNull();
});

// ---------------------------------------------------------------------------
// Fingerprint + brief
// ---------------------------------------------------------------------------

it('fingerprint: one wall, one fingerprint, regardless of dependents', () => {
  const c = classifyMachineryRefusal({
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
  })!;
  const a = machineryGapFingerprint(c, 'planDraftSourceReconciliation');
  const b = machineryGapFingerprint(c, 'planDraftSourceReconciliation');
  expect(a).toBe(b);
  expect(a).toContain('planner_gate_rejection');
});

it('brief: carries the wall evidence and the closing test', () => {
  const brief = buildMachineryBrief({
    fingerprint: 'machinery:planner_gate_rejection:x:y',
    wallClass: 'planner_gate_rejection',
    component: 'planDraftSourceReconciliation',
    gate: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
    blockedWork: [{ kind: 'repair', id: 'repair-52-a' }],
    evidence: { gates_failed: 4 },
  });
  expect(brief).toContain('repair-52-a');
  expect(brief).toContain('gates_failed');
  expect(brief).toContain('Closing test');
  expect(brief).toContain('closes only when');
});

// ---------------------------------------------------------------------------
// recordMachineryGap
// ---------------------------------------------------------------------------

it('record: first filing creates the gap and enqueues ONE build item', async () => {
  const db = baseDb();
  const enq = enqueueStub();
  const filed = await recordMachineryGap(db, {
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
    blockedWork: [{ kind: 'repair', id: 'r-1' }, { kind: 'repair', id: 'r-2' }],
  }, NOW, { enqueueRepair: enq.fn });
  expect(filed.recorded).toBe(true);
  if (!filed.recorded) throw new Error('unreachable');
  expect(filed.status).toBe('build_queued');
  expect(filed.buildRepairId).toBe('build-repair-1');
  expect(enq.calls).toHaveLength(1);
  expect(enq.calls[0].fingerprint).toContain('machinery-gap:');
  expect(enq.calls[0].goal).toContain('MACHINERY GAP');
  const gap = db.tables['paris_machinery_gaps'][0];
  expect(gap.blocked_count).toBe(2);
  expect(gap.status).toBe('build_queued');
});

it('record: the same wall with a new dependent merges into the same gap, no second build', async () => {
  const db = baseDb();
  const enq = enqueueStub();
  const refusal = {
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
  };
  await recordMachineryGap(db, { ...refusal, blockedWork: [{ kind: 'repair', id: 'r-1' }] }, NOW, { enqueueRepair: enq.fn });
  const later = new Date(NOW.getTime() + 7 * 60 * 60 * 1000);
  const second = await recordMachineryGap(db, { ...refusal, blockedWork: [{ kind: 'repair', id: 'r-2' }] }, later, { enqueueRepair: enq.fn });
  expect(second.recorded).toBe(true);
  expect(db.tables['paris_machinery_gaps']).toHaveLength(1);
  expect(db.tables['paris_machinery_gaps'][0].blocked_count).toBe(2);
  expect(enq.calls).toHaveLength(1);
});

it('record: an unchanged wall inside the refresh guard dedupes without a write', async () => {
  const db = baseDb();
  const enq = enqueueStub();
  const refusal = {
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
    blockedWork: [{ kind: 'repair' as const, id: 'r-1' }],
  };
  await recordMachineryGap(db, refusal, NOW, { enqueueRepair: enq.fn });
  const again = await recordMachineryGap(db, refusal, new Date(NOW.getTime() + 60 * 1000), { enqueueRepair: enq.fn });
  expect(again.recorded).toBe(true);
  if (!again.recorded) throw new Error('unreachable');
  expect(again.deduped).toBe(true);
  expect(db.tables['paris_machinery_gaps'][0].detection_count).toBe(1);
});

it('record: beyond-held authority becomes ONE setup item — no build item, one notification', async () => {
  const db = baseDb();
  const enq = enqueueStub();
  const filed = await recordMachineryGap(db, {
    component: 'github app key creation',
    authorityBeyondHeld: true,
    setupAction: 'Create the spare GitHub App key in the GitHub UI (keys are UI-only to create).',
    blockedWork: [{ kind: 'repair', id: 'r-9' }],
  }, NOW, { enqueueRepair: enq.fn });
  expect(filed.recorded).toBe(true);
  if (!filed.recorded) throw new Error('unreachable');
  expect(filed.status).toBe('setup_item');
  expect(enq.calls).toHaveLength(0);
  expect(db.tables['notifications']).toHaveLength(1);
  expect(db.tables['paris_machinery_gaps'][0].setup_item.action).toContain('GitHub UI');
});

it('record: with no autopilot policy actor the gap stays detected and says why', async () => {
  const db = baseDb();
  db.tables['paris_autopilot_policy'] = [];
  const enq = enqueueStub();
  const filed = await recordMachineryGap(db, {
    component: 'planDraftSourceReconciliation',
    code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
    blockedWork: [{ kind: 'repair', id: 'r-1' }],
  }, NOW, { enqueueRepair: enq.fn });
  expect(filed.recorded).toBe(true);
  if (!filed.recorded) throw new Error('unreachable');
  expect(filed.status).toBe('detected');
  expect(filed.buildRepairId).toBeNull();
  expect(db.tables['paris_machinery_gaps'][0].evidence.enqueue_blocked).toBe('POLICY_ACTOR_MISSING');
  expect(enq.calls).toHaveLength(0);
});

it('record: a non-wall refusal records nothing', async () => {
  const db = baseDb();
  const filed = await recordMachineryGap(db, { component: 'worker', code: 'ECONNRESET' }, NOW, { enqueueRepair: enqueueStub().fn });
  expect(filed.recorded).toBe(false);
  expect(db.tables['paris_machinery_gaps']).toHaveLength(0);
});

// ---------------------------------------------------------------------------
// Watch: census
// ---------------------------------------------------------------------------

it('watch census: a step-less, task-less worker-created Studio run past threshold files ONE gap', async () => {
  const db = baseDb();
  db.tables['studio_runs'] = [
    { id: 'run-media-1', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
    { id: 'run-media-2', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
    { id: 'run-fresh', status: 'planning', created_at: iso(60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
    { id: 'run-has-step', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
    { id: 'run-chat', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { plan_id: 'p-1' } },
  ];
  db.tables['studio_run_steps'] = [{ id: 'step-1', run_id: 'run-has-step', status: 'pending' }];
  const enq = enqueueStub();
  const summary = await runMachineryGapWatch(db, NOW, { enqueueRepair: enq.fn });
  expect(summary.censusFiled).toHaveLength(1);
  const gap = db.tables['paris_machinery_gaps'].find((g) => g.wall_class === 'undispatched_run_type');
  expect(gap).toBeTruthy();
  expect(gap.blocked_count).toBe(2);
  expect(gap.blocked_work.map((w: any) => w.id).sort()).toEqual(['run-media-1', 'run-media-2']);
});

it('watch census: planner-held repairs file as dependents of ONE planner gap', async () => {
  const db = baseDb();
  db.tables['paris_code_repairs'] = [
    { id: 'rep-1', status: 'blocked', error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job-1' },
    { id: 'rep-2', status: 'blocked', error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job-2' },
    { id: 'rep-3', status: 'blocked', error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job-3' },
  ];
  db.tables['ultimate_build_jobs'] = [
    { id: 'job-1', last_error: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED' },
    { id: 'job-2', last_error: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED' },
    { id: 'job-3', last_error: 'OWNER_PAUSED' },
  ];
  const summary = await runMachineryGapWatch(db, NOW, { enqueueRepair: enqueueStub().fn });
  expect(summary.censusFiled).toHaveLength(1);
  const gap = db.tables['paris_machinery_gaps'].find((g) => g.wall_class === 'planner_gate_rejection');
  expect(gap).toBeTruthy();
  expect(gap.blocked_count).toBe(2);
});

// ---------------------------------------------------------------------------
// Watch: lifecycle + the closing test
// ---------------------------------------------------------------------------

it('watch: a landed build does NOT close the gap while the wall still holds its dependents', async () => {
  const db = baseDb();
  db.tables['studio_runs'] = [
    { id: 'run-media-1', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
  ];
  db.tables['paris_code_repairs'] = [
    { id: 'build-repair-1', status: 'verified', release_sha: 'a'.repeat(40) },
  ];
  db.tables['paris_machinery_gaps'] = [{
    id: 'gap-1',
    fingerprint: 'machinery:undispatched_run_type:studio-run-dispatch:run-never-dispatched',
    wall_class: 'undispatched_run_type',
    refusing_component: 'studio-run dispatch',
    gate_or_reason: 'RUN_NEVER_DISPATCHED',
    evidence: {},
    blocked_work: [{ kind: 'studio_run', id: 'run-media-1' }],
    blocked_count: 1,
    status: 'build_queued',
    build_repair_id: 'build-repair-1',
    detection_count: 1,
    first_detected_at: iso(3_600_000),
    last_detected_at: iso(3_600_000),
  }];
  const summary = await runMachineryGapWatch(db, NOW, { enqueueRepair: enqueueStub().fn });
  const gap = db.tables['paris_machinery_gaps'].find((g) => g.id === 'gap-1');
  expect(gap.status).toBe('verifying');
  expect(gap.landed_release_sha).toBe('a'.repeat(40));
  expect(gap.retest.moved).toBe(0);
  expect(summary.closed).not.toContain(gap.fingerprint);
});

it('watch: the gap closes only when every dependent has actually moved', async () => {
  const db = baseDb();
  db.tables['studio_runs'] = [
    { id: 'run-media-1', status: 'planning', created_at: iso(UNDISPATCHED_RUN_AFTER_MS + 60_000), context: { acquisition_mode: 'envato-workspace-batch' } },
  ];
  // The dispatcher the build produced has now materialized a step.
  db.tables['studio_run_steps'] = [{ id: 'step-1', run_id: 'run-media-1', status: 'pending' }];
  db.tables['paris_code_repairs'] = [
    { id: 'build-repair-1', status: 'verified', release_sha: 'b'.repeat(40) },
  ];
  db.tables['paris_machinery_gaps'] = [{
    id: 'gap-1',
    fingerprint: 'machinery:undispatched_run_type:studio-run-dispatch:run-never-dispatched',
    wall_class: 'undispatched_run_type',
    refusing_component: 'studio-run dispatch',
    gate_or_reason: 'RUN_NEVER_DISPATCHED',
    evidence: {},
    blocked_work: [{ kind: 'studio_run', id: 'run-media-1' }],
    blocked_count: 1,
    status: 'landed',
    build_repair_id: 'build-repair-1',
    landed_release_sha: 'b'.repeat(40),
    detection_count: 1,
    first_detected_at: iso(3_600_000),
    last_detected_at: iso(3_600_000),
  }];
  const summary = await runMachineryGapWatch(db, NOW, { enqueueRepair: enqueueStub().fn });
  const gap = db.tables['paris_machinery_gaps'].find((g) => g.id === 'gap-1');
  expect(gap.status).toBe('closed');
  expect(gap.closed_at).toBeTruthy();
  expect(gap.blocked_count).toBe(0);
  expect(summary.closed).toContain(gap.fingerprint);
  const heartbeat = db.tables['ai_agents'][0].metadata.machinery_gaps;
  expect(heartbeat.closed_total).toBe(1);
  expect(heartbeat.open_gaps).toBe(0);
});

it('watch: a terminally failed build item recycles the gap for a fresh build generation', async () => {
  const db = baseDb();
  db.tables['paris_code_repairs'] = [
    { id: 'build-repair-1', status: 'failed', release_sha: null },
  ];
  db.tables['paris_machinery_gaps'] = [{
    id: 'gap-1',
    fingerprint: 'machinery:planner_gate_rejection:planner:x',
    wall_class: 'planner_gate_rejection',
    refusing_component: 'planDraftSourceReconciliation',
    gate_or_reason: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
    evidence: {},
    blocked_work: [{ kind: 'repair', id: 'rep-1' }],
    blocked_count: 1,
    status: 'building',
    build_repair_id: 'build-repair-1',
    detection_count: 1,
    first_detected_at: iso(3_600_000),
    last_detected_at: iso(3_600_000),
  }];
  const enq = enqueueStub();
  await runMachineryGapWatch(db, NOW, { enqueueRepair: enq.fn });
  const gap = db.tables['paris_machinery_gaps'][0];
  // Recycled to detected in this pass; the build is re-filed by the
  // record path on the next detection or watch pass — never abandoned.
  expect(gap.status).toBe('detected');
  expect(gap.build_repair_id).toBeNull();
  expect(gap.evidence.last_build_outcome).toBe('build_repair_failed');
});

it('watch: an unprobeable dependent keeps the gap verifying — never closed on no evidence', async () => {
  const db = baseDb();
  db.tables['paris_code_repairs'] = [
    { id: 'build-repair-1', status: 'verified', release_sha: 'c'.repeat(40) },
  ];
  db.tables['paris_machinery_gaps'] = [{
    id: 'gap-1',
    fingerprint: 'machinery:record_path_unwritten:sync:x',
    wall_class: 'record_path_unwritten',
    refusing_component: 'owned-model sync',
    gate_or_reason: 'SYNC_RECORD_MISSING',
    evidence: {},
    blocked_work: [{ kind: 'workflow_run', id: '51564680999' }],
    blocked_count: 1,
    status: 'landed',
    build_repair_id: 'build-repair-1',
    landed_release_sha: 'c'.repeat(40),
    detection_count: 1,
    first_detected_at: iso(3_600_000),
    last_detected_at: iso(3_600_000),
  }];
  await runMachineryGapWatch(db, NOW, { enqueueRepair: enqueueStub().fn });
  const gap = db.tables['paris_machinery_gaps'][0];
  expect(gap.status).toBe('verifying');
  expect(gap.retest.unprobeable).toBe(1);
});

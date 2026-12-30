import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyGuardedParisRepairWrite, isStaleExecution, staleExecutionElement } from './paris-guarded-write.mjs';

const RUN = 9000000000007;
const baseRow = {
  id: 'repair', status: 'patching', ledger_revision: 4, workflow_run_id: RUN,
  goal: 'Fix the thing', actor_id: 'owner', release_sha: null, attempt_count: 1,
  verification: { prior: true }, attempt_history: [], candidate: { branch: { sha: 'b'.repeat(40) } },
  updated_at: '2026-12-30T00:00:00.000Z',
};
function staleError(element = 'revision') {
  return Object.assign(Error('PARIS_STALE_EXECUTION'), { details: `element=${element} expected=5 supplied=4`, code: 'P0001' });
}
// Fake supabase-js client: a write matches only when every eq/is
// filter equals the row's current value; a matched write applies the
// patch and bumps ledger_revision, like the production guard.
function fixture({ row = baseRow, onWrite = null, writeError = null } = {}) {
  const state = { row: structuredClone(row), reads: 0, writes: 0 };
  const db = { from(table) {
    assert.equal(table, 'paris_code_repairs');
    const filters = {}; let patch = null;
    const query = {
      select() { return query; },
      eq(k, v) { filters[k] = v; return query; },
      is(k, v) { filters[k] = v; return query; },
      update(v) { patch = v; return query; },
      async maybeSingle() {
        const matches = () => Object.entries(filters).every(([k, v]) => state.row[k] === v);
        if (!patch) { state.reads++; return { data: matches() ? structuredClone(state.row) : null, error: null }; }
        state.writes++;
        onWrite?.(state);
        if (writeError) return { data: null, error: writeError };
        if (!matches()) return { data: null, error: null };
        state.row = { ...state.row, ...patch, ledger_revision: state.row.ledger_revision + 1 };
        return { data: structuredClone(state.row), error: null };
      },
    };
    return query;
  } };
  return { db, state };
}
// Monitor-kind writes exercise status-preserving legs the guard
// admits for a monitor packet (validating -> validating here);
// patching -> patching is a worker leg, not a monitor one.
const validatingRow = { ...baseRow, status: 'validating' };
const monitorSpec = (snapshot, patch = { note: 'x' }) => ({
  id: 'repair', kind: 'monitor', snapshot,
  build: (fresh) => ({ toStatus: fresh.status, values: { verification: { ...(fresh.verification ?? {}), ...patch } } }),
});

test('stale classification reads the DETAIL element', () => {
  assert.equal(staleExecutionElement(staleError('run')), 'run');
  assert.equal(isStaleExecution(staleError()), true);
  assert.equal(isStaleExecution(Error('PARIS_INVALID_TRANSITION')), false);
});

test('revision-only drift heals and preserves the advancing write', async () => {
  const { db, state } = fixture({ row: validatingRow, onWrite: (s) => {
    if (s.writes === 1) { s.row = { ...s.row, ledger_revision: 5, verification: { ...s.row.verification, other: true } }; }
  } });
  const healed = [];
  const data = await applyGuardedParisRepairWrite(db, { ...monitorSpec(structuredClone(validatingRow)), onHeal: (i) => healed.push(i) });
  assert.equal(data.ledger_revision, 6);
  assert.deepEqual(state.row.verification, { prior: true, other: true, note: 'x' });
  assert.equal(healed.length, 1);
  assert.equal(healed[0].element, 'cas');
});

test('a raised PARIS_STALE_EXECUTION heals the same way', async () => {
  // The trigger raises on the first attempt (the row advanced under
  // the writer); the heal re-reads and the retry lands.
  const fx = fixture({ row: validatingRow });
  const origFrom = fx.db.from;
  fx.db.from = (t) => {
    const q = origFrom(t);
    let isWrite = false;
    const origUpdate = q.update.bind(q);
    q.update = (v) => { isWrite = true; return origUpdate(v); };
    const origSingle = q.maybeSingle.bind(q);
    q.maybeSingle = async () => {
      if (isWrite && fx.state.writes === 0) {
        fx.state.writes++;
        fx.state.row = { ...fx.state.row, ledger_revision: 5 };
        return { data: null, error: staleError('revision') };
      }
      return origSingle();
    };
    return q;
  };
  const data = await applyGuardedParisRepairWrite(fx.db, monitorSpec(structuredClone(validatingRow)));
  assert.equal(data.ledger_revision, 6);
});

test('a terminal fresh row is refused with the original error', async () => {
  const { db } = fixture({ row: validatingRow, onWrite: (s) => { s.row = { ...s.row, ledger_revision: 5, status: 'failed' }; } });
  await assert.rejects(applyGuardedParisRepairWrite(db, monitorSpec(structuredClone(validatingRow))),
    (e) => e.message === 'PARIS_REPAIR_SNAPSHOT_STALE' && e.parisHealRefused === true);
});

test('a competing run is refused (worker kind)', async () => {
  const { db } = fixture({ onWrite: (s) => { s.row = { ...s.row, ledger_revision: 5, workflow_run_id: RUN + 1 }; } });
  await assert.rejects(applyGuardedParisRepairWrite(db, {
    id: 'repair', kind: 'worker', runId: RUN, snapshot: structuredClone(baseRow),
    build: (fresh) => ({ toStatus: 'patching', values: { verification: { ...fresh.verification } } }),
  }), (e) => e.parisHealRefused === true);
});

test('a moved release_sha is refused (monitor kind)', async () => {
  const { db } = fixture({ row: validatingRow, onWrite: (s) => { s.row = { ...s.row, ledger_revision: 5, release_sha: 'a'.repeat(40) }; } });
  await assert.rejects(applyGuardedParisRepairWrite(db, monitorSpec(structuredClone(validatingRow))),
    (e) => e.parisHealRefused === true);
});

test('an illegal transition from the fresh state is refused', async () => {
  const { db } = fixture({ onWrite: (s) => { s.row = { ...s.row, ledger_revision: 5, status: 'queued' }; } });
  await assert.rejects(applyGuardedParisRepairWrite(db, {
    id: 'repair', kind: 'worker', runId: RUN, snapshot: structuredClone(baseRow),
    build: () => ({ toStatus: 'patching', values: {} }),
  }), (e) => e.parisHealRefused === true);
});

test('a malformed packet (revision never moved) is refused, not looped', async () => {
  const fx = fixture({ row: validatingRow });
  let writeAttempts = 0;
  const origFrom = fx.db.from;
  fx.db.from = (t) => {
    const q = origFrom(t);
    let isWrite = false;
    const origUpdate = q.update.bind(q);
    q.update = (v) => { isWrite = true; return origUpdate(v); };
    const origSingle = q.maybeSingle.bind(q);
    q.maybeSingle = async () => (isWrite ? (writeAttempts++, { data: null, error: staleError('run') }) : origSingle());
    return q;
  };
  await assert.rejects(applyGuardedParisRepairWrite(fx.db, monitorSpec(structuredClone(validatingRow))),
    (e) => e.message === 'PARIS_STALE_EXECUTION' && e.parisHealRefused === true);
  assert.equal(writeAttempts, 1);
});

test('contention on every attempt exhausts the bound with the original error', async () => {
  const { db, state } = fixture({ row: validatingRow, onWrite: (s) => { s.row = { ...s.row, ledger_revision: s.row.ledger_revision + 1 }; } });
  await assert.rejects(applyGuardedParisRepairWrite(db, monitorSpec(structuredClone(validatingRow))),
    (e) => e.parisHealRefused === true);
  assert.equal(state.writes, 3);
});

test('non-stale guard errors throw on the first attempt, untagged, with no re-read', async () => {
  const { db, state } = fixture({ writeError: Error('PARIS_INVALID_TRANSITION') });
  await assert.rejects(applyGuardedParisRepairWrite(db, monitorSpec(structuredClone(baseRow))),
    (e) => e.message === 'PARIS_INVALID_TRANSITION' && e.parisHealRefused === undefined);
  assert.equal(state.writes, 1);
  assert.equal(state.reads, 0);
});

test('the claim already landed returns alreadyApplied without a second write', async () => {
  const snapshot = { ...structuredClone(baseRow), status: 'dispatched', workflow_run_id: null };
  const { db, state } = fixture({ row: snapshot, onWrite: (s) => {
    s.row = { ...s.row, status: 'patching', workflow_run_id: RUN, ledger_revision: 5 };
  } });
  const data = await applyGuardedParisRepairWrite(db, {
    id: 'repair', kind: 'worker', runId: RUN, snapshot: structuredClone(snapshot),
    build: () => ({ toStatus: 'patching', values: { status: 'patching' } }),
  });
  assert.equal(data.alreadyApplied, true);
  assert.equal(state.writes, 1);
});

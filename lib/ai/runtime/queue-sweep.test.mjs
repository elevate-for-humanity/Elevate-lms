import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUndispatchedQueued, planQueuedSweep, applyQueuedSweep,
  QUEUED_UNDISPATCHED_BOUND_MS,
} from './queue-sweep.mjs';

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const queued = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', status: 'queued', error_code: null,
  attempt_count: 0, attempt_history: [], workflow_run_id: null, candidate: null,
  verification: {}, fingerprint: 'fp', release_sha: null, dispatched_at: null,
  priority: false, ledger_revision: 3,
  created_at: iso(NOW - QUEUED_UNDISPATCHED_BOUND_MS - 60_000),
  updated_at: iso(NOW - QUEUED_UNDISPATCHED_BOUND_MS - 60_000),
  ...overrides,
});

test('a queued row past the age bound is classified for dispatch through the normal path', () => {
  const d = classifyUndispatchedQueued(queued(), NOW);
  assert.equal(d.action, 'dispatch');
  assert.equal(d.reasonCode, 'QUEUE_SWEEP_UNDISPATCHED_PAST_BOUND');
  assert.ok(d.ageMs > QUEUED_UNDISPATCHED_BOUND_MS);
});

test('a fresh queued row is untouched by the sweep', () => {
  const fresh = queued({created_at: iso(NOW - 60_000), updated_at: iso(NOW - 60_000)});
  const d = classifyUndispatchedQueued(fresh, NOW);
  assert.equal(d.action, 'none');
  assert.equal(d.reasonCode, 'WITHIN_UNDISPATCHED_BOUND');
  const plan = planQueuedSweep([fresh, queued({id: 'old'})], NOW);
  assert.deepEqual(plan.counts, {dispatch: 1, escalate: 0, none: 1});
});

test('source-waiting rows escalate by name instead of dispatching blind', () => {
  for (const code of ['SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', 'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING',
                      'SOURCE_DEFECT_EVIDENCE_REQUIRED', 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE']) {
    const d = classifyUndispatchedQueued(queued({error_code: code}), NOW);
    assert.equal(d.action, 'escalate', code);
    assert.equal(d.reasonCode, 'QUEUE_SWEEP_SOURCE_WAITING', code);
    assert.ok(d.inputNeeded.length > 0, code);
  }
});

test('inadmissible rows escalate with their named reason, never dispatch', () => {
  assert.equal(classifyUndispatchedQueued(queued({release_sha: 'a'.repeat(40)}), NOW).reasonCode,
    'QUEUE_SWEEP_RELEASE_ALREADY_RECORDED');
  assert.equal(classifyUndispatchedQueued(queued({verification: {reconciliation: {replay: false}}}), NOW).reasonCode,
    'QUEUE_SWEEP_REPLAY_FORBIDDEN');
  assert.equal(classifyUndispatchedQueued(queued({attempt_count: -1}), NOW).reasonCode,
    'QUEUE_SWEEP_ATTEMPT_COUNT_INVALID');
  assert.equal(classifyUndispatchedQueued(queued({created_at: 'not-a-date'}), NOW).reasonCode,
    'QUEUE_SWEEP_CREATED_AT_UNREADABLE');
  assert.equal(classifyUndispatchedQueued(queued({status: 'blocked'}), NOW).action, 'none');
});

/** Minimal chainable fake for the two query shapes applyQueuedSweep uses. */
function fakeDb(rows) {
  const store = new Map(rows.map((r) => [r.id, {...r}]));
  const writes = [];
  const from = () => {
    let mode = null; let patch = null; const filters = {};
    const q = {
      select: () => { mode = mode ?? 'read'; return q; },
      eq: (k, v) => { filters[k] = v; return q; },
      order: () => q, limit: () => q,
      update: (p) => { mode = 'update'; patch = p; return q; },
      maybeSingle: async () => {
        if (mode === 'update') {
          const row = store.get(filters.id);
          if (!row || row.status !== filters.status || row.ledger_revision !== filters.ledger_revision ||
              row.attempt_count !== filters.attempt_count) return {data: null, error: null};
          Object.assign(row, patch); writes.push({id: row.id, patch});
          return {data: {id: row.id}, error: null};
        }
        const row = [...store.values()].find((r) => Object.entries(filters).every(([k, v]) => r[k] === v));
        return {data: row ? {id: row.id, status: row.status} : null, error: null};
      },
      then: (resolve) => {
        const data = [...store.values()].filter((r) =>
          Object.entries(filters).every(([k, v]) => r[k] === v));
        resolve({data, error: null});
      },
    };
    return q;
  };
  return {db: {from}, store, writes};
}

test('executor: a stale row the tick claims is proven dispatched by re-read', async () => {
  const row = queued();
  const {db, store} = fakeDb([row]);
  let tickCalls = 0;
  const report = await applyQueuedSweep(db, {now: NOW, dispatch: async () => {
    tickCalls++;
    store.get(row.id).status = 'dispatched'; // the normal claim path claimed it
    return {enabled: true, inProcess: true, repairId: row.id};
  }});
  assert.equal(tickCalls, 1);
  assert.deepEqual(report.dispatchedIds, [row.id]);
  assert.deepEqual(report.escalated, []);
});

test('executor: a stale row the tick does not claim is escalated on its own record', async () => {
  const row = queued();
  const {db, store, writes} = fakeDb([row]);
  const report = await applyQueuedSweep(db, {now: NOW,
    dispatch: async () => ({enabled: true, dispatched: 0, reason: 'OWNED_MODEL_READINESS_UNVERIFIED'})});
  assert.deepEqual(report.dispatchedIds, []);
  assert.equal(report.escalated.length, 1);
  assert.equal(report.escalated[0].reasonCode, 'QUEUE_SWEEP_DISPATCH_NOT_CLAIMED');
  assert.equal(report.escalated[0].tickReason, 'OWNED_MODEL_READINESS_UNVERIFIED');
  assert.equal(writes.length, 1);
  const saved = store.get(row.id);
  assert.equal(saved.verification.queueSweep.reasonCode, 'QUEUE_SWEEP_DISPATCH_NOT_CLAIMED');
  assert.equal(saved.verification.queueSweep.tickReason, 'OWNED_MODEL_READINESS_UNVERIFIED');
  assert.equal(saved.attempt_history.at(-1).event, 'queue-sweep-escalated');
  assert.equal(saved.status, 'queued');
  // Idempotent: a second pass over the same evidence writes nothing new.
  const again = await applyQueuedSweep(db, {now: NOW,
    dispatch: async () => ({enabled: true, dispatched: 0, reason: 'OWNED_MODEL_READINESS_UNVERIFIED'})});
  assert.equal(again.escalated[0].outcome, 'already-recorded');
  assert.equal(writes.length, 1);
});

test('executor: fresh rows are never dispatched or written', async () => {
  const fresh = queued({created_at: iso(NOW - 1000), updated_at: iso(NOW - 1000)});
  const {db, writes} = fakeDb([fresh]);
  let tickCalls = 0;
  const report = await applyQueuedSweep(db, {now: NOW, dispatch: async () => { tickCalls++; return {}; }});
  assert.equal(tickCalls, 0);
  assert.equal(writes.length, 0);
  assert.deepEqual(report.counts, {dispatch: 0, escalate: 0, none: 1});
});

test('executor: source-waiting escalation is recorded without any dispatch attempt', async () => {
  const row = queued({error_code: 'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING'});
  const {db, store} = fakeDb([row]);
  let tickCalls = 0;
  const report = await applyQueuedSweep(db, {now: NOW, dispatch: async () => { tickCalls++; return {}; }});
  assert.equal(tickCalls, 0);
  assert.equal(report.escalated[0].reasonCode, 'QUEUE_SWEEP_SOURCE_WAITING');
  assert.match(store.get(row.id).verification.queueSweep.inputNeeded, /Source acceptance/);
});

test('executor: an at-capacity tick defers by name and stops spending dispatch attempts', async () => {
  const a = queued({id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'});
  const b = queued({id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'});
  const c = queued({id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'});
  const {db, store} = fakeDb([a, b, c]);
  let tickCalls = 0;
  const report = await applyQueuedSweep(db, {now: NOW, dispatch: async () => {
    tickCalls++;
    return {enabled: true, dispatched: 0, active: true, atCapacity: true, reason: 'PARIS_REPAIR_AT_CAPACITY'};
  }});
  // One tick invocation proves capacity; the pass must not burn the
  // remaining dispatch budget against a full house.
  assert.equal(tickCalls, 1);
  assert.equal(report.dispatchAttempts, 1);
  assert.deepEqual(report.dispatchedIds, []);
  assert.equal(report.capacityDeferred, 3);
  assert.deepEqual(report.escalated.map((e) => e.reasonCode), [
    'QUEUE_SWEEP_CAPACITY_DEFERRED', 'QUEUE_SWEEP_CAPACITY_DEFERRED', 'QUEUE_SWEEP_CAPACITY_DEFERRED']);
  for (const row of [a, b, c]) {
    assert.equal(store.get(row.id).verification.queueSweep.reasonCode, 'QUEUE_SWEEP_CAPACITY_DEFERRED');
    assert.equal(store.get(row.id).status, 'queued');
  }
});

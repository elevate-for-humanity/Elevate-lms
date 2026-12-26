import test from 'node:test';
import assert from 'node:assert/strict';
import {expireUnclaimedRepairDispatch} from './repair-workflow-reconciliation.mjs';

// Minimal chainable stand-in for the Supabase query builder: records the
// update patch and resolves maybeSingle() with a matched row.
function fakeDb() {
  const calls = [];
  const db = {
    from() {
      const call = {patch: null};
      calls.push(call);
      const chain = {
        update(patch) { call.patch = patch; return chain; },
        eq() { return chain; },
        is() { return chain; },
        select() { return chain; },
        async maybeSingle() { return {data: {id: 'row'}, error: null}; },
      };
      return chain;
    },
  };
  return {db, calls};
}

const base = {
  id: 'dc1106dd-5c0a-4edf-8785-7210138a0c7a', status: 'dispatched', workflow_run_id: null,
  ledger_revision: 3, attempt_count: 1,
  attempt_history: [{event: 'dispatch-claimed', attempt: 1}],
  release_sha: null, verification: null,
};
const staleAt = new Date(Date.now() - 16 * 60_000).toISOString();

test('unconfirmed dispatch of an owner-priority repair requeues with the re-drive recorded', async () => {
  const {db, calls} = fakeDb();
  const result = await expireUnclaimedRepairDispatch(db, {...base, priority: true, updated_at: staleAt});
  assert.equal(result, 'requeued');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].patch.status, 'queued');
  assert.equal(calls[0].patch.error_code, null);
  const last = calls[0].patch.attempt_history.at(-1);
  assert.equal(last.error, 'REPAIR_DISPATCH_FAILED_UNCONFIRMED');
  assert.equal(last.retryReason, 'owner-priority-redrive');
});

test('unconfirmed dispatch of a non-priority repair keeps the blocked manual-review settle', async () => {
  const {db, calls} = fakeDb();
  const result = await expireUnclaimedRepairDispatch(db, {...base, priority: false, updated_at: staleAt});
  assert.equal(result, true);
  assert.equal(calls[0].patch.status, 'blocked');
  assert.equal(calls[0].patch.error_code, 'REPAIR_DISPATCH_FAILED_UNCONFIRMED');
});

test('a dispatch still inside its claim window is never expired', async () => {
  const {db, calls} = fakeDb();
  const fresh = new Date(Date.now() - 60_000).toISOString();
  const result = await expireUnclaimedRepairDispatch(db, {...base, priority: true, updated_at: fresh});
  assert.equal(result, false);
  assert.equal(calls.length, 0);
});

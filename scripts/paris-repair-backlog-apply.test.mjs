import test from 'node:test';
import assert from 'node:assert/strict';
import {runParisRepairBacklogApply, readBlockedRepairs} from './paris-repair-backlog-apply.mjs';

const row = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  status: 'blocked', error_code: null, attempt_count: 1, attempt_history: [],
  candidate: null, release_sha: null, source_job_id: null, verification: {},
  created_at: '2026-12-05T00:00:00.000Z', updated_at: '2026-12-05T00:00:00.000Z',
  ...overrides,
});

/** supabase-js-shaped mock covering the select chain, update chain and rpc. */
function mockDb(rows, {rpcData = []} = {}) {
  const calls = {selects: [], updates: [], rpc: []};
  const db = {
    from(table) {
      return {
        select(columns) {
          const state = {filters: {}, limit: null};
          const builder = {
            eq(key, value) { state.filters[key] = value; return builder; },
            order() { return builder; },
            limit(value) { state.limit = value; return builder; },
            then(resolve, reject) {
              calls.selects.push({table, columns, filters: state.filters, limit: state.limit});
              return Promise.resolve({data: rows, error: null}).then(resolve, reject);
            },
          };
          return builder;
        },
        update(patch) {
          const filters = {};
          const builder = {
            eq(key, value) { filters[key] = value; return builder; },
            then(resolve, reject) {
              calls.updates.push({table, patch, filters});
              return Promise.resolve({data: null, error: null}).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
    async rpc(name, args) {
      calls.rpc.push({name, args});
      return {data: rpcData, error: null};
    },
  };
  return {db, calls};
}

const NOW = '2026-12-12T15:00:00.000Z';

test('readBlockedRepairs selects only blocked rows with the classifier columns', async () => {
  const {db, calls} = mockDb([row()]);
  const rows = await readBlockedRepairs(db);
  assert.equal(rows.length, 1);
  assert.equal(calls.selects.length, 1);
  assert.equal(calls.selects[0].filters.status, 'blocked');
  assert.match(calls.selects[0].columns, /attempt_history/);
  assert.match(calls.selects[0].columns, /verification/);
});

test('default run is a dry run: it plans and reads, but writes nothing and never requeues', async () => {
  const rows = [
    row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-unknown', error_code: 'SOMETHING_NEW'}),
  ];
  const {db, calls} = mockDb(rows);
  const report = await runParisRepairBacklogApply({db, now: NOW});
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.dryRun, true);
  assert.equal(report.blockedRows, 2);
  assert.equal(report.counts.requeue_eligible, 1);
  assert.equal(report.counts.manual_review, 1);
  assert.equal(report.recorded, 0);
  assert.equal(report.requeued, 0);
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.rpc.length, 0);
});

test('--apply run records dispositions and calls the requeue function once, under the recorded automatic authorization', async () => {
  const rows = [
    row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-superseded', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}),
  ];
  const {db, calls} = mockDb(rows, {rpcData: [{repair_id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}]});
  const report = await runParisRepairBacklogApply({db, apply: true, now: NOW});
  assert.equal(report.mode, 'apply');
  assert.equal(report.dryRun, false);
  assert.equal(report.recorded, 2);
  assert.equal(report.requeued, 1);
  assert.equal(report.authorization.approval, 'automatic');
  assert.equal(report.authorization.policy, 'paris-backlog-disposition-apply-v1');
  assert.equal(report.authorization.basis, 'paris-corrective-repair-auto-approval-v1');
  assert.equal(calls.updates.length, 2);
  assert.equal(calls.rpc.length, 1);
  assert.deepEqual(calls.rpc[0].args, {p_error_codes: ['PARIS_PATCH_FAILED: TIME_BUDGET']});
});

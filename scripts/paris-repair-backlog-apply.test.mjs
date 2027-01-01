import test from 'node:test';
import assert from 'node:assert/strict';
import {runParisRepairBacklogApply, readBlockedRepairs} from './paris-repair-backlog-apply.mjs';

const row = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  status: 'blocked', actor_id: 'owner', ledger_revision: 0, error_code: null, attempt_count: 1, attempt_history: [],
  candidate: null, release_sha: null, source_job_id: null, verification: {},
  created_at: '2026-12-05T00:00:00.000Z', updated_at: '2026-12-05T00:00:00.000Z',
  ...overrides,
});

/** supabase-js-shaped mock covering the select chain, update chain and rpc. */
function mockDb(rows, {cap = 100} = {}) {
  const calls = {selects: [], updates: [], rpc: []};
  const db = {
    from(table) {
      return {
        select(columns) {
          if (table !== 'paris_code_repairs') return {eq() {return this;}, maybeSingle() {
            return {data: table === 'profiles' ? {role: 'admin'} : {enabled: true, actor_id: 'owner'}};
          }};
          const state = {filters: {}, limit: null};
          const builder = {
            eq(key, value) { state.filters[key] = value; return builder; },
            order() { return builder; }, gt(key, value) { state.cursor = value; return builder; },
            limit(value) { state.limit = value; return builder; },
            then(resolve, reject) {
              calls.selects.push({table, columns, filters: state.filters, limit: state.limit});
              const rest = rows.filter(r => !state.cursor || r.id > state.cursor).sort((a,b) => a.id.localeCompare(b.id));
              return Promise.resolve({data: rest.slice(0, cap), count: rest.length, error: null}).then(resolve, reject);
            },
          };
          return builder;
        },
        update(patch) {
          const filters = {};
          const builder = {
            eq(key, value) { filters[key] = value; return builder; },
            select() { return builder; }, maybeSingle() {
              calls.updates.push({table, patch, filters});
              return {data: {id: filters.id, status: 'blocked', ledger_revision: 1}};
            },
          };
          return builder;
        },
      };
    },
    async rpc(name, args) {
      calls.rpc.push({name, args});
      throw Error('unexpected bulk RPC');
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
  // Classifier v7 (owner directive, Dec 31, 2026): the unrecognised
  // code SOMETHING_NEW plans a bounded requeue like TIME_BUDGET does —
  // the ungated fall-through replaced the manual_review park.
  assert.equal(report.counts.requeue_eligible, 2);
  assert.equal(report.counts.manual_review, 0);
  assert.equal(report.recorded, 0);
  assert.equal(report.requeued, 0);
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.rpc.length, 0);
});

test('--apply records decisions but cannot bypass the signed monitor', async () => {
  const rows = [
    row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-superseded', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}),
  ];
  const {db, calls} = mockDb(rows);
  const report = await runParisRepairBacklogApply({db, apply: true, now: NOW});
  assert.equal(report.mode, 'apply');
  assert.equal(report.dryRun, false);
  assert.equal(report.recorded, 2);
  assert.equal(report.requeued, 0);
  assert.equal(report.authorization.approval, 'automatic');
  assert.equal(report.authorization.policy, 'paris-backlog-disposition-apply-v1');
  assert.equal(report.authorization.basis, 'paris-corrective-repair-auto-approval-v1');
  assert.equal(calls.updates.length, 2);
  assert.equal(calls.rpc.length, 0);
  assert.equal(report.authorization.authorizedBy, 'owner');
});

test('keyset scan continues past a server page cap and refuses truncated results', async () => {
  const rows = Array.from({length: 7}, (_, i) => row({id: String(i+1)}));
  const {db, calls} = mockDb(rows, {cap: 2});
  assert.deepEqual(await readBlockedRepairs(db), rows);
  assert.equal(calls.selects.length, 4);
  await assert.rejects(readBlockedRepairs(db, {limit: 5}), /SCAN_LIMIT/);
  await assert.rejects(readBlockedRepairs(mockDb(rows, {cap: 0}).db), /SCAN_INCOMPLETE/);
});

test('partial failure exits nonzero after the complete JSON report reaches a pipe', async () => {
  const {spawnSync} = await import('node:child_process');
  const url = new URL('./paris-repair-backlog-apply.mjs', import.meta.url);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {emitBacklogReport} from ${JSON.stringify(url.href)};
    emitBacklogReport({
      decisions: Array.from({length: 4000}, (_, i) => ({id: i, disposition: 'manual_review'})),
      recordErrors: [{id: 'last', error: 'PARIS_BACKLOG_SNAPSHOT_CHANGED'}],
      authorization: {approval: 'automatic'}
    });
  `], {encoding: 'utf8'});
  assert.equal(child.status, 1, child.stderr);
  assert.equal(child.stderr, '');
  const report = JSON.parse(child.stdout);
  assert.equal(report.decisions.length, 4000);
  assert.equal(report.recordErrors[0].id, 'last');
  assert.equal(report.authorization.approval, 'automatic');
});


test('fatal startup failure emits structured JSON without invented counts or secret details', async () => {
  const {spawnSync} = await import('node:child_process');
  const {fileURLToPath} = await import('node:url');
  const env = {...process.env};
  delete env.SUPABASE_URL;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  delete env.NODE_TEST_CONTEXT;
  const script = fileURLToPath(new URL('./paris-repair-backlog-apply.mjs', import.meta.url));
  for (const args of [[], ['--apply']]) {
    const child = spawnSync(process.execPath, [script, ...args], {env, encoding:'utf8'});
    assert.equal(child.status, 1, child.stderr);
    assert.equal(child.stderr, '');
    assert.deepEqual(JSON.parse(child.stdout), {mode: args.length ? 'apply' : 'dry-run',
      fatalError:'PARIS_BACKLOG_EXECUTION_FAILED'});
  }
});

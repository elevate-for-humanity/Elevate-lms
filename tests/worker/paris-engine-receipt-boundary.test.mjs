import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

import {canDispatchParisRepairAttempt} from '../../lib/ai/runtime/code-repair-policy.mjs';
import {untouchedPlannerNeedsFreshGeneration} from '../../lib/devstudio/repair-checkpoint-recovery.mjs';

const source = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function prepareParisRepair(');
const end = source.indexOf('/** Independently authorize', start);
const verifyStart = source.indexOf('export const PARIS_INPROCESS_RUN_ID_FLOOR=');
const verifyEnd = source.indexOf('/** The newest in-process run', verifyStart);
const guardStart = source.indexOf('function executionGuard(');
const guardEnd = source.indexOf('async function updateOwnedRepair(', guardStart);
const compiled = stripTypeScriptTypes(
  source.slice(verifyStart, verifyEnd) + source.slice(guardStart, guardEnd) + source.slice(start, end),
)
  .replaceAll('export ', '')
  .replace("await import('@/lib/devstudio/paris-code-engineer')", '({stageParisCodeRepair: stage})');

const runId = 9_000_000_000_001;
function fixture({repair = {}, run = {}} = {}) {
  const rows = {
    paris_inprocess_runs: run && {run_id: runId, repair_id: 'repair', status: 'in_progress',
      created_at: '2026-12-13T00:01:00Z', ...run},
    profiles: {id: 'owner', role: 'admin'},
    paris_code_repairs: {
      id: 'repair', status: 'dispatched', workflow_run_id: null, ledger_revision: 1,
      dispatched_at: '2026-12-13T00:00:00Z', worker_lease_until: new Date(Date.now()+60000).toISOString(),
      actor_id: 'owner', candidate: null, attempt_count: 10, attempt_history: [],
      verification: {inProcessRunId: runId}, ...repair,
    },
  };
  const calls = [];
  const db = {from(table) {
    assert.ok(Object.hasOwn(rows, table));
    const row = rows[table];
    let patch;
    return {
      select() {return this;},
      eq(key, value) {if (row) assert.equal(row[key], value, key); return this;},
      is(key, value) {return this.eq(key, value);},
      update(values) {
        calls.push('claim');
        assert.equal(table, 'paris_code_repairs');
        assert.equal(values.transition_guard.claim, runId);
        assert.equal(values.transition_guard.revision, row.ledger_revision);
        assert.equal(values.workflow_run_id, runId);
        assert.equal(values.status, 'patching');
        patch = values;
        return this;
      },
      async single() {return this.maybeSingle();},
      async maybeSingle() {
        if (patch) rows[table] = {...row, ...patch, ledger_revision: row.ledger_revision+1};
        return {data: rows[table], error: null};
      },
    };
  }};
  const stage = async (_goal, id, actor, options) => {
    calls.push('stage');
    assert.equal(id, 'repair');
    assert.equal(actor, 'owner');
    assert.equal(options.checkpoint, undefined, 'retired checkpoint must be restaged');
    return Response.json({pending: true, turn: 7}, {status: 202});
  };
  const env = {requireAdminClient: async () => db, REPAIR_WORKFLOW: 'paris-code-repair.yml',
    canDispatchParisRepairAttempt, untouchedPlannerNeedsFreshGeneration, stage};
  const prepare = new Function(...Object.keys(env), compiled + ';return prepareParisRepair;')(...Object.values(env));
  return {prepare, calls};
}

for (const candidate of [null, {kind: 'openhands-checkpoint', checkpoint: {taskId: 'legacy-task'}}]) {
  test('pending owned planner receipt is internal for ' + (candidate?.kind ?? 'new repair'), async () => {
    const {prepare, calls} = fixture({repair: {candidate}});
    assert.deepEqual(await prepare('repair', runId), {pending: true, provider: 'internal', turn: 7});
    assert.deepEqual(calls, ['claim', 'stage']);
  });
}

for (const [name, options, expected, requestedRun = runId] of [
  ['retired workflow', {}, 'PARIS_OLD_HANDOFF_RETIRED', 123],
  ['missing run', {run: null}, 'REPAIR_WORKFLOW_AUTHORITY_REQUIRED'],
  ['another repair', {run: {repair_id: 'other'}}, 'REPAIR_WORKFLOW_AUTHORITY_REQUIRED'],
  ['inactive run', {run: {status: 'completed'}}, 'REPAIR_WORKFLOW_AUTHORITY_REQUIRED'],
  ['stale dispatch', {repair: {verification: {inProcessRunId: runId+1}}}, 'PARIS_STALE_RUN'],
  ['invalid count', {repair: {status: 'queued', attempt_count: -1}}, 'PARIS_REPAIR_ATTEMPT_COUNT_INVALID'],
  ['released repair', {repair: {status: 'queued', release_sha: 'a'.repeat(40)}}, 'PARIS_REPAIR_REPLAY_FORBIDDEN'],
  ['replay disabled', {repair: {status: 'queued', verification: {reconciliation: {replay: false}}}}, 'PARIS_REPAIR_REPLAY_FORBIDDEN'],
]) {
  test('rejects ' + name + ' before claim or staging', async () => {
    const {prepare, calls} = fixture(options);
    await assert.rejects(prepare('repair', requestedRun), {message: expected});
    assert.deepEqual(calls, []);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const source = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function prepareParisRepair(');
const end = source.indexOf('/** Independently authorize', start);
const verifyStart = source.indexOf('async function verifyParisRepairRun(');
const verifyEnd = source.indexOf('/** The newest in-process run', verifyStart);
const guardStart = source.indexOf('function executionGuard(');
const guardEnd = source.indexOf('async function updateOwnedRepair(', guardStart);
const compiled = stripTypeScriptTypes(
  source.slice(verifyStart, verifyEnd) + source.slice(guardStart, guardEnd) + source.slice(start, end),
)
  .replace('export ', '')
  .replace("await import('@/lib/devstudio/paris-code-engineer')", '({stageParisCodeRepair: stage})');

for (const candidate of [null, {kind: 'openhands-checkpoint', checkpoint: {taskId: 'legacy-task'}}]) {
  test(`pending owned planner receipt is internal for ${candidate?.kind ?? 'new repair'}`, async () => {
    const row = {id: 'repair', status:'dispatched',ledger_revision:1,dispatched_at:'2026-12-13T00:00:00Z',worker_lease_until:new Date(Date.now()+60000).toISOString(),actor_id: 'owner', candidate, attempt_history: []};
    const query = value => ({
      is(){return this;},async single(){return {data:value};},
      update(patch) {assert.equal(patch.transition_guard.claim,123);return this;}, select() {return this;}, eq() {return this;},
      async maybeSingle() {return {data: value, error: null};},
    });
    const db = {from: table => query(table === 'profiles' ? {role: 'admin'} : row)};
    let stages = 0;
    const stage = async (_goal, id, actor, options) => {
      stages++;
      assert.equal(id, 'repair');
      assert.equal(actor, 'owner');
      assert.equal(options.checkpoint, undefined, 'retired checkpoint must be restaged');
      return Response.json({pending: true, turn: 7}, {status: 202});
    };
    const run = new Function('gh', 'isParisInProcessRunId', 'requireAdminClient', 'REPAIR_WORKFLOW',
      'untouchedPlannerNeedsFreshGeneration', 'stage', 'updateOwnedRepair', compiled + ';return prepareParisRepair;')(
      async () => ({path: '.github/workflows/paris-code-repair.yml', event: 'workflow_dispatch',run_attempt:1,display_title:'PARIS repair repair',created_at:'2026-12-13T00:01:00Z', head_branch: 'main', status: 'in_progress'}),
      () => false, async () => db, 'paris-code-repair.yml', () => false, stage, async () => {});
    assert.deepEqual(await run('repair', 123), {pending: true, provider: 'internal', turn: 7});
    assert.equal(stages, 1);
  });
}

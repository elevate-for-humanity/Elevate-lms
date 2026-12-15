import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {AsyncLocalStorage} from 'node:async_hooks';

const source = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function prepareParisRepair(');
const end = source.indexOf('/** Independently authorize', start);
const compiled = stripTypeScriptTypes(source.slice(start, end))
  .replace('export ', '')
  .replace("await import('@/lib/devstudio/paris-code-engineer')", '({stageParisCodeRepair: stage})');

for (const candidate of [null, {kind: 'openhands-checkpoint', checkpoint: {taskId: 'legacy-task'}}]) {
  test(`pending owned planner receipt is internal for ${candidate?.kind ?? 'new repair'}`, async () => {
    const row = {id: 'repair', actor_id: 'owner', candidate, attempt_history: []};
    const query = value => ({
      update() {return this;}, select() {return this;}, eq() {return this;},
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
    const run = new Function('gh', 'requireAdminClient', 'REPAIR_WORKFLOW',
      'untouchedPlannerNeedsFreshGeneration', 'stage', 'updateOwnedRepair',
      'assertSingleRepairAuthority','assertParisRepairSideEffectAuthority','repairSideEffectAuthority',compiled + ';return prepareParisRepair;')(
      async () => ({path: '.github/workflows/paris-code-repair.yml', event: 'workflow_dispatch', head_branch: 'main', status: 'in_progress'}),
      async () => db, 'paris-code-repair.yml', () => false, stage, async () => {},
      async()=>null,async()=>{},new AsyncLocalStorage());
    assert.deepEqual(await run('repair', 123), {pending: true, provider: 'internal', turn: 7});
    assert.equal(stages, 1);
  });
}

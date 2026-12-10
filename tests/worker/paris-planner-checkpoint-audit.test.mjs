import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { isUnregisteredLessonProgressExecution } from '../../lib/ai/command-intent.ts';
import { plannerTaskPhase } from '../../lib/platform/orchestration/planner-task-state.ts';

function read(path) { return readFileSync(new URL('../../' + path, import.meta.url), 'utf8'); }
const planRoute = read('apps/admin/app/api/admin/dev-studio/plan/route.ts');
const evaluatorSource = read('lib/platform/orchestration/evaluator.ts');
const evaluate = new Function(stripTypeScriptTypes(evaluatorSource)
  .replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nreturn evaluateExecution;')();

test('approved async work stays running until a terminal canonical receipt', () => {
  assert.equal(plannerTaskPhase('awaiting_approval'), 'awaiting_approval');
  for (const status of ['queued', 'planning', 'running']) {
    assert.equal(plannerTaskPhase(status), 'running');
  }
  assert.equal(plannerTaskPhase('completed'), 'completed');
  for (const status of ['failed', 'blocked', 'cancelled', 'unknown', undefined]) {
    assert.equal(plannerTaskPhase(status), 'failed');
  }
  assert.match(planRoute, /const phase = plannerTaskPhase\(task\.status\);[\s\S]+if \(phase === 'running'\) \{\s+step\.status = 'running';/);
});

test('resume is scoped to owner and cannot start a replacement on a missing checkpoint', () => {
  const graph = read('lib/devstudio/studio-run.ts');
  const checkpoint = read('supabase/migrations/20261204120000_atomic_studio_checkpoint_revisions.sql');
  assert.match(planRoute, /readOwnedStudioCheckpoint\(db, planId, actorId, tenantId \?\? null\)/);
  assert.match(graph, /rpc\('load_studio_plan_checkpoint_v2', \{\s+p_user_id: ownerId, p_tenant_id: tenantId, p_plan_id: planId/);
  assert.match(checkpoint, /m.user_id=p_user_id\s+and m.tenant_id is not distinct from p_tenant_id/);
  assert.match(planRoute, /canonicalRun.checkpointVersion !== saved.snapshot.graph_revision/);
  assert.match(planRoute, /\.eq\('id', taskId\)\s+\.eq\('user_id', actorId\)/);
  assert.match(planRoute, /if \(resumePlanId && !plan\) \{[\s\S]*?No new work was started\.[\s\S]*?return;/);
  assert.match(planRoute, /plannerTaskPhase\(task\.status\) === 'failed'\s*\? 'The canonical task ended without verified execution\.'/);
});

test('write verification requires an explicit completed execution receipt', () => {
  const input = { tool:'deployments.autopilot', requiresWrite:true, toolClassification:'write',
    result:{ deploymentId:'fixture', status:'ready' } };
  for (const status of [undefined, 'unknown', 'success']) {
    assert.equal(evaluate({ ...input, executionReceipt:{ executed:true, status } }).status, 'FAIL_BLOCKING');
  }
  assert.equal(evaluate({ ...input, executionReceipt:{ executed:true, status:'accepted' } }).status, 'REQUIRES_HUMAN_REVIEW');
  assert.equal(evaluate({ ...input, executionReceipt:{ executed:true, status:'completed' } }).status, 'PASS');
});

async function resumePlan(snapshot) {
  const stripped = stripTypeScriptTypes(planRoute)
    .replace(/^import [^;]+;\n/gm, '').replace(/export /g, '');
  const calls = [];
  const stub = {
    applyRateLimit: async () => null,
    apiRequireDevStudio: async () => ({ id:'fixture-owner' }),
    hydrateProcessEnv: async () => {},
    prohibitsToolUse: () => false,
    isUnregisteredLessonProgressExecution,
    parsePlan: value => value,
    requireAdminClient: async () => ({ async rpc(name, args) { calls.push([name,args]); return { data:snapshot, error:null }; } }),
    readOwnedStudioCheckpoint: async (db, planId, ownerId, tenantId) => (await db.rpc('load_studio_plan_checkpoint_v2', {p_user_id:ownerId,p_tenant_id:tenantId,p_plan_id:planId})).data,
    getAdminUrl: () => 'https://admin.example.test',
    logger: { error(error){ throw Error(String(error)); } },
    prepareMasterStudioPlan: () => { throw Error('Must not prepare a new plan'); },
  };
  const post = new Function(...Object.keys(stub), stripped + '\nreturn POST;')(...Object.values(stub));
  const response = await post({
    nextUrl: new URL('https://admin.example.test/api/admin/dev-studio/plan'),
    json: async () => ({ planId:'fixture-stale', goal:'Publish the approved draft' }),
  });
  const responseBody = await response.text();
  assert.deepEqual(calls, [['load_studio_plan_checkpoint_v2',{ p_user_id:'fixture-owner',p_tenant_id:null,p_plan_id:'fixture-stale' }]]);
  return responseBody;
}

test('a missing checkpoint exits the actual route without creating a plan or task', async () => {
  const responseBody = await resumePlan(null);
  assert.match(responseBody, /No new work was started/);
  assert.match(responseBody, /"status":"failed"/);
});

test('a saved student-progress plan cannot resume with an unrelated completed course edit', async () => {
  const responseBody = await resumePlan({ content: JSON.stringify({
    id:'fixture-stale',
    goal:'Update lesson progress in the Bookkeeping & QuickBooks course.',
    steps:[{ command:'Edit the selected course draft', status:'done' }],
  }) });
  assert.match(responseBody, /no registered student-record action can write lesson progress/);
  assert.match(responseBody, /"status":"failed"/);
});

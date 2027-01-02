import {AsyncLocalStorage} from 'node:async_hooks';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {prepareOwnEngineRepair, parisRepairEngine, ownEngineRepairPrompt, assertOwnEngineRepairDiff, assertOwnEngineBlobReadback} from '../../lib/devstudio/paris-own-engine-repair.mjs';
import {classifyParisPhaseError} from '../../lib/devstudio/paris-phase-error.mjs';

const input = {repairId: '11111111-1111-4111-8111-111111111111', actorId: 'owner', attempt: 1, runId: 12, goal: 'Correct the confirmed layout bug.'};
const base = 'a'.repeat(40), head = 'b'.repeat(40);
const engineer = readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
const compiledEngineer = stripTypeScriptTypes(engineer).replace(/^import[\s\S]*?;\n/gm, '').replaceAll('export ', '');
const blockedPath = new Function('AsyncLocalStorage', 'REPAIR_INFERENCE_TIMEOUT_MS', 'REPAIR_MODEL_PROBE_TIMEOUT_MS', compiledEngineer + '\nreturn blockedPath;')(AsyncLocalStorage, 210000, 55000);
function file(filename, status, content = 'real committed source bytes') {
  const bytes = Buffer.from(content);
  const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  return {filename, status, sha, observed: {type: 'file', encoding: 'base64', sha, size: bytes.length, content: bytes.toString('base64')}};
}
const sourceFile = file('components/RepairablePanel.tsx', 'modified');
const testFile = file('tests/unit/panel-repair.test.ts', 'added', 'independent regression test');
const comparison = {status: 'ahead', behind_by: 0, total_commits: 2, files: [sourceFile, testFile]};

function harness(overrides = {}) {
  const h = {cp: null, task: null, dispatches: 0, refreshes: 0, now: 1000, lifecycle: {status: 'running'}, ...overrides};
  h.deps = {
    now: () => h.now, mainSha: async () => base, ensureBranch: async () => {},
    save: async (cp,expected) => {
      if((expected===null&&h.cp!==null)||(expected!==null&&h.cp?.sequence!==expected))throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
      h.cp = structuredClone(cp);
    }, findTask: async () => h.task,
    dispatch: async request => {
      h.dispatches++;
      assert.equal(h.cp.dispatchRequested, true, 'intent must be durable before external start');
      assert.equal(request.maxAttempts, 1, 'PARIS must not launch automatic replacement conversations');
      h.task = {id: 'tracked-task', user_id: input.actorId, tenant_id: null, tool_name: 'openhands.execute',
        tool_input: {repository: request.repository, branch: request.branch}, command: request.task, correlation_id: request.correlationId,
        tool_output: {start_task_id: 'provider-start'}, status: 'running', requires_approval: false, approval_status: 'not_required'};
      return {taskId: h.task.id, startTaskId: 'provider-start'};
    },
    refresh: async () => {h.refreshes++; return {task: h.task, lifecycle: h.lifecycle};},
    readCandidate: async cp => ({branch: {name: cp.branch, sha: head}, base_sha: cp.baseSha,
      release: {status: 'pending-validation', verifiedLive: false}}),
  };
  h.run = extra => prepareOwnEngineRepair({...input, checkpoint: h.cp, ...extra}, h.deps);
  return h;
}

test('OwnEngine is removed: every repair and checkpoint uses the internal engine', () => {
  assert.equal(parisRepairEngine(null), 'internal');
  assert.equal(parisRepairEngine({kind: 'openhands-checkpoint'}), 'internal');
  assert.equal(parisRepairEngine({kind: 'planner-checkpoint', checkpoint: {writes: 2}}), 'internal');
  // The legacy opt-in environment value is inert: it cannot re-enable
  // OwnEngine for a checkpoint or for a fresh repair.
  assert.equal(parisRepairEngine({kind: 'openhands-checkpoint'}, {PARIS_REPAIR_ENGINE: 'openhands'}), 'internal');
  assert.equal(parisRepairEngine(null, {PARIS_REPAIR_ENGINE: 'openhands'}), 'internal');
  assert.equal(parisRepairEngine({kind: 'planner-checkpoint'}, {PARIS_REPAIR_ENGINE: 'openhands'}), 'internal');
});
test('external task diagnostics retain the defect and log URL while removing credentials and signed query strings',()=>{
 const text=ownEngineRepairPrompt({...input,branch:'studio/repair',baseSha:base,
  goal:'Fix layout. Bearer private-fixture-token api_key=private-fixture-key "token": "private-fixture-json" https://example.test/logs?signature=private-fixture-signature'});
 assert.match(text,/Fix layout/);assert.match(text,/example.test\/logs/);assert.doesNotMatch(text,/private-fixture/);
});
test('OwnEngine failures expose only exact safe state codes and retain approval and ambiguous-start distinctions', () => {
  for (const [message, status] of [['PARIS_OWN_ENGINE_APPROVAL_REQUIRED',403], ['PARIS_OWN_ENGINE_START_UNCONFIRMED',409],
    ['PARIS_OWN_ENGINE_SOURCE_AND_NEW_TEST_REQUIRED',422], ['PARIS_OWN_ENGINE_NOT_CONFIGURED',503], ['PARIS_OWN_ENGINE_WAIT_DEADLINE',504]]) {
    assert.deepEqual(classifyParisPhaseError(Error(message)), {errorCode: message, status});
  }
  assert.deepEqual(classifyParisPhaseError(Error('OwnEngine provider detail secret-token-value')), {errorCode:'PARIS_REPAIR_PHASE_FAILED', status:502});
});
test('starts exactly one tracked task, persists before start, then polls that same task', async () => {
  const h = harness();
  assert.deepEqual(await h.run(), {pending: true, provider: 'own-engine', taskId: 'tracked-task', retryAfterSeconds: 30});
  assert.equal((await h.run()).pending, true);
  assert.equal((await h.run()).pending, true);
  assert.equal(h.dispatches, 1); assert.equal(h.refreshes, 2);
  assert.match(h.task.command, /Push only that branch/);
  assert.match(h.task.command, /Do not merge, deploy/);
});
test('legacy pending receipts record the own engine on dispatch and resume', async () => {
  const h = harness();
  // The owned engine is what actually resumes a legacy checkpoint, so new
  // receipts say so. The historical task stays distinguishable by its
  // stored tool_name and checkpoint kind — the fields workflow policy
  // actually refuses on. Receipts already stored keep their recorded
  // 'openhands' provider and stay readable through the dual-read paths.
  for (let i = 0; i < 3; i++) {
    const receipt = await h.run();
    assert.equal(receipt.pending, true);
    assert.equal(receipt.provider, 'own-engine');
    assert.equal(receipt.taskId, 'tracked-task');
  }
  assert.equal(h.dispatches, 1);
});
test('legacy checkpoint keeps its historical namespace; new receipts name the own engine', async () => {
  const h = harness();
  const receipt = await h.run();
  assert.equal(receipt.provider, 'own-engine');
  // Stored checkpoints and Git refs already carry this exact branch name;
  // it is a frozen identifier, not an engine claim, and must not drift.
  assert.equal(h.cp.branch, `studio/paris-openhands-${input.repairId}-${input.attempt}`);
  assert.equal(h.task.tool_input.branch, h.cp.branch);
});
test('a failed checkpoint save prevents provider dispatch', async () => {
  const h = harness(); h.deps.save = async () => {throw Error('checkpoint unavailable');};
  await assert.rejects(h.run(), /checkpoint unavailable/); assert.equal(h.dispatches, 0);
});
test('overlapping signed prepares cannot start two provider conversations',async()=>{
 const h=harness();const results=await Promise.allSettled([h.run(),h.run()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
 assert.equal(h.dispatches,1);
});
test('an ambiguous start without a ledger receipt is not replayed', async () => {
  const h = harness(); h.deps.dispatch = async () => {h.dispatches++; throw Error('transport lost');};
  await assert.rejects(h.run(), /transport lost/);
  await assert.rejects(h.run(), /START_UNCONFIRMED/); assert.equal(h.dispatches, 1);
});
test('a persisted canonical receipt resumes after the start response is lost', async () => {
  const h = harness(); const dispatch = h.deps.dispatch;
  h.deps.dispatch = async r => {await dispatch(r); throw Error('response lost');};
  await assert.rejects(h.run(), /response lost/);
  assert.equal((await h.run()).pending, true); assert.equal(h.dispatches, 1);
});
test('a terminal provider failure is retained without starting a replacement', async () => {
  const h = harness(); await h.run(); h.lifecycle = {status: 'failed'};
  await assert.rejects(h.run(), /EXECUTION_FAILED/); assert.equal(h.dispatches, 1);
});
test('approval gates are preserved before and after provider polling', async () => {
  const h = harness(); await h.run(); h.task.requires_approval = true; h.task.approval_status = 'pending';
  await assert.rejects(h.run(), /APPROVAL_REQUIRED/); assert.equal(h.refreshes, 0);
  h.task.requires_approval = false; h.task.approval_status = 'not_required';
  h.deps.refresh = async () => ({task: {...h.task, requires_approval: true, approval_status: 'pending'}, lifecycle: {status: 'completed'}});
  await assert.rejects(h.run(), /APPROVAL_REQUIRED/); assert.equal(h.dispatches, 1);
});
test('checkpoint owner, attempt, workflow, and immutable goal cannot be substituted', async () => {
  for (const replacement of [{actorId: 'someone-else'}, {attempt: 2}, {runId: 13}, {goal: 'Different authority'}]) {
    const h = harness(); await h.run(); await assert.rejects(h.run(replacement), /CHECKPOINT_OWNERSHIP_MISMATCH/);
    assert.equal(h.dispatches, 1); assert.equal(h.refreshes, 0);
  }
});
test('canonical task ownership and command cannot be substituted', async () => {
  for (const replacement of [{user_id: 'other'}, {command: 'other'}, {tenant_id: 'other'}, {correlation_id: 'other'}, {id: 'other'}]) {
    const h = harness(); await h.run(); Object.assign(h.task, replacement);
    await assert.rejects(h.run(), /TASK_OWNERSHIP_MISMATCH/); assert.equal(h.refreshes, 0);
  }
});
test('expired waiting stops without deleting the receipt or restarting the external job', async () => {
  const h = harness(); await h.run(); const taskId = h.cp.taskId; h.now += 91 * 60_000;
  await assert.rejects(h.run(), /WAIT_DEADLINE/); assert.equal(h.cp.taskId, taskId); assert.equal(h.dispatches, 1);
});
test('provider completion on main, another branch or repository cannot become a PARIS candidate', async () => {
  for (const replacement of [{branch: 'main'}, {branch: 'studio/other'}, {repository: 'other/repo'}]) {
    const h = harness(); await h.run(); h.lifecycle = {status: 'completed', repository: 'elevate-for-humanity/Elevate-lms', branch: h.cp.branch, ...replacement};
    await assert.rejects(h.run(), /BRANCH_MISMATCH/);
  }
});
test('completion only yields an independently read candidate awaiting validation, never live success', async () => {
  const h = harness(); await h.run(); h.lifecycle = {status: 'completed', repository: 'elevate-for-humanity/Elevate-lms', branch: h.cp.branch};
  const result = await h.run(); assert.equal(result.branch.sha, head); assert.equal(result.release.verifiedLive, false);
  assert.equal(result.release.status, 'pending-validation'); assert.equal(h.dispatches, 1);
});
test('diff gate requires a source correction and an added regression test on a descendant commit', () => {
  assert.deepEqual(assertOwnEngineRepairDiff(comparison, blockedPath), [sourceFile.filename, testFile.filename]);
  for (const replacement of [{files: []}, {files: [testFile]}, {files: [sourceFile]}, {status: 'diverged'}, {behind_by: 1}, {total_commits: 0}, {files: Array(7).fill(sourceFile)}]) {
    assert.throws(() => assertOwnEngineRepairDiff({...comparison, ...replacement}, blockedPath));
  }
});
test('application repairs and existing tests are allowed, while independent controls cannot self-modify', () => {
  for (const path of ['.env', 'config/service.pem', 'scripts/gcp/../escape.mjs', 'lib/auth/access.ts', 'lib/devstudio/paris-openhands-adapter.ts', 'lib/devstudio/paris-own-engine-repair.mjs', '.github/workflows/paris-code-repair.yml', 'AGENTS.md', 'scripts/gcp/validate-infrastructure-repair.mjs', 'package.json', 'pnpm-lock.yaml', 'apps/admin/tsconfig.json', 'apps/admin/app/api/cron/paris-code-repair/route.ts', 'lib/ai/paid-inference-gateway.ts', 'tests/unit/paris-course-integration.test.ts']) {
    assert.throws(() => assertOwnEngineRepairDiff({...comparison, files: [file(path, 'modified'), testFile]}, blockedPath), /PROTECTED_REPAIR_BOUNDARY/);
  }
  for (const path of ['lib/payments/charge.ts', 'services/studio-browser/server.mjs', 'apps/admin/app/example/page.tsx']) {
    assert.ok(assertOwnEngineRepairDiff({...comparison, files: [file(path, 'modified'), testFile]}, blockedPath).includes(path), path);
  }
  assert.ok(assertOwnEngineRepairDiff({...comparison, files: [sourceFile, {...testFile, status: 'modified'}]}, blockedPath).includes(testFile.filename));
  for (const status of ['removed', 'renamed', 'copied']) assert.throws(() => assertOwnEngineRepairDiff({...comparison, files: [{...sourceFile, status}, testFile]}, blockedPath));
});
test('exact-byte blob readback rejects wrong hashes, content and truncated bytes', () => {
  assert.equal(assertOwnEngineBlobReadback(sourceFile, sourceFile.observed).sha, sourceFile.sha);
  for (const patch of [{sha: head}, {content: Buffer.from('different bytes').toString('base64')}, {size: 0}, {encoding: 'none'}, {type: 'symlink'}]) {
    assert.throws(() => assertOwnEngineBlobReadback(sourceFile, {...sourceFile.observed, ...patch}), /BLOB_READBACK_MISMATCH/);
  }
});

test('prepare resumes a paused sandbox of the SAME tracked task and never dispatches again', async () => {
  const h = harness(); await h.run(); assert.equal(h.dispatches, 1);
  const resumed = []; h.deps.resumeSandbox = async id => {resumed.push(id);};
  h.lifecycle = {status: 'queued', sandboxStatus: 'PAUSED', sandboxId: 'sandbox-1'};
  const result = await h.run();
  assert.equal(result.pending, true); assert.deepEqual(resumed, ['sandbox-1']); assert.equal(h.dispatches, 1);
  h.lifecycle = {status: 'queued', sandboxStatus: 'STARTING', sandboxId: 'sandbox-1'};
  assert.equal((await h.run()).pending, true); assert.deepEqual(resumed, ['sandbox-1']);
});

test('a transient resume failure keeps polling the same task; a named provider refusal stops it', async () => {
  const h = harness(); await h.run();
  h.lifecycle = {status: 'queued', sandboxStatus: 'PAUSED', sandboxId: 'sandbox-1'};
  h.deps.resumeSandbox = async () => {throw Error('OwnEngine API 502: runtime unavailable');};
  assert.equal((await h.run()).pending, true); assert.equal(h.dispatches, 1);
  h.deps.resumeSandbox = async () => {throw Error('PARIS_OWN_ENGINE_SANDBOX_NOT_RESUMABLE');};
  await assert.rejects(h.run(), /PARIS_OWN_ENGINE_SANDBOX_NOT_RESUMABLE/); assert.equal(h.dispatches, 1);
});



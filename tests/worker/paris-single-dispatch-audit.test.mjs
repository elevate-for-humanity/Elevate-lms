import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const runner = read('lib/devstudio/os/task-runner.ts');
const graph = read('lib/devstudio/studio-run.ts');

function compile(source, functionName, stubs) {
  const js = stripTypeScriptTypes(source).replace(/^export /gm, '');
  return new Function(...Object.keys(stubs), js + '\nreturn ' + functionName + ';')(...Object.values(stubs));
}

function database(rows, failedTable) {
  const db = {
    async rpc(name, { p_task_id, p_run_id, p_step_id, p_expected_version, p_user_id, p_tenant_id }) {
      if (name === 'claim_studio_run_step_atomic_v2') {
        const run = (rows.studio_runs ?? []).find(r => r.id === p_run_id);
        const step = (rows.studio_run_steps ?? []).find(r => r.id === p_step_id && r.run_id === p_run_id && r.status === 'pending');
        if (!run || !step || run.user_id !== p_user_id || run.tenant_id !== p_tenant_id || run.revision !== p_expected_version) return { data: null, error: null };
        step.status = 'running';
        run.active_step_id = step.id;
        (rows.studio_run_events ??= []).push({ step_id: step.id });
        return { data: { step_id: step.id, graph_revision: ++run.revision }, error: null };
      }
      assert.equal(name, 'approve_studio_task_atomic_v1');
      const task = (rows.ai_tasks ?? []).find(r => r.id === p_task_id && r.status === 'awaiting_approval');
      const pending = (rows.ai_approvals ?? []).find(r => r.task_id === p_task_id && r.status === 'pending');
      if (!task || !pending) return { data: null, error: null };
      if (failedTable) return { data: null, error: Error('fixture write failure') };
      pending.status = 'approved';
      task.status = 'planning';
      return { data: 'planning', error: null };
    },
    from(table) {
      let mutation;
      const predicates = [];
      const q = {
        select: () => q,
        update(value) { mutation = value; return q; },
        eq(key, value) { predicates.push(row => row[key] === value); return q; },
        is(key, value) { return q.eq(key, value); },
        in(key, values) { predicates.push(row => values.includes(row[key])); return q; },
        async maybeSingle() {
          const result = await apply();
          const { data, error } = result;
          if (error) return { data: null, error };
          if (data.length > 1) return { data: null, error: Error('too many rows') };
          return { data: data[0] ?? null, error: null };
        },
        single: () => q.maybeSingle(),
        then(resolve, reject) { return apply().then(resolve, reject); },
      };
      async function apply() {
        // Mock a single atomic UPDATE; concurrent callers share row state.
        if (mutation && table === failedTable) return { data: [], error: Error('fixture write failure') };
        const matching = (rows[table] ?? []).filter(row => predicates.every(predicate => predicate(row)));
        if (mutation) for (const row of matching) Object.assign(row, mutation);
        return { data: matching.map(row => ({ ...row })), error: null };
      }
      return q;
    },
  };
  return db;
}

const approvedTask = () => ({ id:'task', status:'awaiting_approval', approval_status:'pending', attempts:0 });
const pendingReceipt = () => ({ id:'approval', task_id:'task', status:'pending' });

function approveFixture(dispatch) {
  return compile(runner.slice(runner.indexOf('export async function approveTask('),
    runner.indexOf('export async function recoverStaleAiTasks(')), 'approveTask', {
    isProviderConfirmationSnapshot: () => false,
    // The converted approveTask consults the corrective-repair automatic
    // approval policy for provider tasks; these fixtures are generic studio
    // tasks, which never reach that branch.
    evaluateCorrectiveRepairAutoApproval: () => null,
    writeDevAuditLog: async () => {},
    appendTaskLog: async () => {},
    reconcileTaskProjection: async () => {},
    runTaskExecution: dispatch,
  });
}

test('two approvals of the same task dispatch exactly once', async () => {
  let dispatched = 0;
  const task = approvedTask();
  const db = database({ ai_tasks:[task], ai_approvals:[pendingReceipt()] });
  const approve = approveFixture(async () => { dispatched++; });
  const outcomes = await Promise.allSettled([approve(db,'task','reviewer'), approve(db,'task','reviewer')]);
  assert.equal(dispatched, 1);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(String(outcomes.find(r => r.status === 'rejected').reason), /APPROVAL_NOT_PENDING/);
  assert.equal(task.status, 'planning');
  await assert.rejects(approve(db,'task','reviewer'), /APPROVAL_NOT_PENDING/);
  assert.equal(dispatched, 1);
});

test('missing or failed approval receipt and later task write never dispatch', async () => {
  let dispatched = 0;
  const approve = approveFixture(async () => { dispatched++; });
  await assert.rejects(approve(database({ ai_tasks:[approvedTask()] }), 'task','reviewer'), /APPROVAL_NOT_PENDING/);
  for (const table of ['ai_approvals', 'ai_task_steps', 'ai_tasks']) {
    const task = approvedTask();
    await assert.rejects(approve(database({ ai_tasks:[task], ai_approvals:[pendingReceipt()] }, table), 'task','reviewer'), /fixture write failure/);
    assert.equal(task.status, 'awaiting_approval');
  }
  assert.equal(dispatched, 0);
});

test('first dispatch and authorized retry each have one winner and stale attempts do not redispatch', async () => {
  const start = runner.indexOf('export async function runTaskExecution(');
  const exit = runner.indexOf("  const { data: steps }", start);
  assert.ok(exit > start);
  const source = runner.slice(start,exit) + '  noteClaimed();\n}';
  let reachedDispatch = 0;
  const run = compile(source, 'runTaskExecution', {
    getAITool: () => ({ idempotent: true }),
    runtimeAgentForDevAgent: () => 'PARIS',
    // The runner now resolves the task's bound core role through
    // paris-identity; supply it in eval scope (same harness pattern as the
    // admission-eligibility fix) with its real lookup semantics.
    parisCapabilityRole: value => typeof value === 'string'
      ? ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'].find(role => role === value.toUpperCase())
      : undefined,
    commandFromTask: () => 'fixture only',
    noteClaimed: () => { reachedDispatch++; },
  });
  const row = { id:'task', status:'planning', attempts:0, tool_name:'fixture' };
  const db = database({ ai_tasks:[row] });
  await Promise.all([run(db,'task','owner'),run(db,'task','owner')]);
  assert.equal(reachedDispatch, 1);
  assert.equal(row.attempts, 1);
  const firstWorkerToken = row.execution_token;
  assert.match(firstWorkerToken, /^[0-9a-f-]{36}$/);
  row.status = 'failed';
  await run(db,'task','owner',{actorRoles:[],expectedRetryAttempt:0});
  assert.equal(reachedDispatch, 1);
  const retry = { actorRoles:[], expectedRetryAttempt:1 };
  await Promise.all([run(db,'task','owner',retry),run(db,'task','owner',retry)]);
  assert.equal(reachedDispatch, 2);
  assert.equal(row.attempts, 2);
  assert.match(row.execution_token, /^[0-9a-f-]{36}$/);
  assert.notEqual(row.execution_token, firstWorkerToken);
});

test('the same saved plan step is claimed only once before task creation', async () => {
  const start = graph.indexOf('export async function startCanonicalStudioStep(');
  const end = graph.indexOf('async function notePlannerStepOutcome(',start);
  const startStep = compile(graph.slice(start,end), 'startCanonicalStudioStep', {});
  const rows = {
    studio_runs:[{id:'run',status:'planning',user_id:'owner',tenant_id:null,revision:0}],
    studio_run_steps:[{id:'row',run_id:'run',status:'pending'}],
  };
  const db = database(rows);
  const run = { id:'run',ownerId:'owner',tenantId:null,checkpointVersion:0,stepIds:new Map([['s1','row']]) };
  const input = { id:'s1',title:'Fixture' };
  const outcomes = await Promise.all([startStep(db,run,input),startStep(db,run,input)]);
  assert.deepEqual(outcomes.sort(), ['row', null].sort());
  assert.equal(rows.studio_run_events.length, 1);
  assert.equal(run.checkpointVersion, 1);
});

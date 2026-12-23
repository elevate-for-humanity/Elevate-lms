import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const load = path => readFile(new URL(path, import.meta.url), 'utf8');
const stripExports = source => stripTypeScriptTypes(source).replace(/^export /gm, '');
const capabilities = new Function(stripExports(await load('../../lib/ai/write-capabilities.ts')) +
  '\nreturn { authorizeAgentWrite, UNSCOPED_STUDENT_READ_TOOLS };')();
const registrySource = await load('../../lib/ai/tools/registry.ts');
const registry = new Function('authorizeAgentWrite', 'UNSCOPED_STUDENT_READ_TOOLS',
  stripExports(registrySource.slice(registrySource.indexOf('export type AIAgentId'))) +
  '\nreturn { getAITool, canAgentUseTool };')(
  capabilities.authorizeAgentWrite, capabilities.UNSCOPED_STUDENT_READ_TOOLS);
const source = await load('../../lib/ai/lizzy/engine.ts');
const engine = stripExports(source.slice(source.indexOf('export const LIZZY_AGENT_TYPE')));
const { drainLizzyQueue, executeLizzyTask, createSupabaseLizzyStore } =
  new Function('getAITool', 'canAgentUseTool', 'planAIToolFromCommand', engine +
    '\nreturn { drainLizzyQueue, executeLizzyTask, createSupabaseLizzyStore };')(
    registry.getAITool, registry.canAgentUseTool,
    (_command, context) => context.toolName ? { name: context.toolName } : null,
  );

function task(extra = {}) {
  return { id: 'task', agent_type: 'LIZZY', status: 'queued', tool_name: 'email.sendTest',
    command: 'send a test email', attempts: 0, user_id: 'actor', updated_at: '2026-01-01', ...extra };
}

function fixture(tasks) {
  const writes = [], calls = [];
  const store = {
    async fetchTasks() { return tasks.map(row => ({ ...row })); },
    async updateTask(id, patch, guard) {
      writes.push({ id, patch, guard });
      const row = tasks.find(item => item.id === id);
      if (row.status !== guard.expectedStatus || row.attempts !== guard.expectedAttempts) return false;
      if (guard.expectedToken && row.execution_token !== guard.expectedToken) return false;
      Object.assign(row, patch);
      return true;
    },
  };
  const execute = async (_command, context) => {
    calls.push(context);
    return { ok: true, executed: true, status: 'completed', tool: 'email.sendTest', message: 'Test dispatch receipt', payload: { receipt: 'fixture' } };
  };
  return { store, writes, calls, execute };
}

test('cron cannot take interactive, original, approved or synchronous Studio work', async () => {
  for (const input of [
    { tool_input: { __executionMode: 'interactive' } },
    { tool_input: { __executionMode: 'automatic' }, status: 'planning' },
    { tool_input: { __studioBoundBeforeDispatch: true } },
    { studio_run_id: 'run' }, { studio_run_step_id: 'step' },
    { requires_approval: true, approval_status: 'pending' },
    { requires_approval: true, approval_status: 'approved' },
    { approval_status: 'rejected' },
    { attempts: 3, max_attempts: 3 },
  ]) {
    const row = task(input);
    const f = fixture([row]);
    assert.equal((await executeLizzyTask(f.store, row, f)).outcome, 'not_claimed');
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.calls, []);
  }
});

test('reserved rows never consume a claim slot or starve the independent queue', async () => {
  const eligible = task({ id: 'independent' });
  const f = fixture([task({ tool_input: { __executionMode: 'interactive' } }), eligible]);
  const summary = await drainLizzyQueue(f.store, f, 1);
  assert.equal(summary.completed, 1);
  assert.equal(eligible.status, 'completed');
  assert.equal(f.writes[0].guard.expectedUpdatedAt, '2026-01-01');
  assert.match(f.writes[0].patch.execution_token, /^[a-f0-9-]{36}$/);
  assert.equal(f.writes[1].guard.expectedToken, f.writes[0].patch.execution_token);
  assert.equal(f.calls[0].idempotencyKey, 'devstudio:independent:email.sendTest');
});

test('losing the claim before settlement reports no completion, failure or approval', async () => {
  for (const status of ['completed', 'running', 'failed', 'blocked', 'approval_required']) {
    const row = task();
    const f = fixture([row]);
    const execute = async () => {
      row.execution_token = 'new-owner';
      return { ok: ['completed', 'running'].includes(status), executed: true, status,
        tool: row.tool_name, message: 'result' };
    };
    const summary = await drainLizzyQueue(f.store, { execute });
    assert.equal(summary.claimed, 1);
    assert.equal(summary.outcomes[0].outcome, 'ownership_lost');
    assert.equal(summary.completed + summary.failed + summary.blocked + summary.stillRunning + summary.awaitingApproval, 0);
    assert.equal(row.status, 'running');
  }
});

test('the Supabase adapter rejects a changed revision or an old execution token', async () => {
  const filters = [];
  const q = { update() { return q; }, select() { return q; }, eq(k, v) { filters.push([k, v]); return q; },
    is(k, v) { filters.push([k, v]); return q; }, async maybeSingle() { return { data: null }; } };
  const store = createSupabaseLizzyStore({ from: () => q });
  assert.equal(await store.updateTask('task', { status: 'running' },
    { expectedStatus: 'queued', expectedAttempts: 1, expectedUpdatedAt: '2026-01-01' }), false);
  assert.equal(await store.updateTask('task', { status: 'completed' },
    { expectedStatus: 'running', expectedAttempts: 2, expectedToken: 'token' }), false);
  assert.ok(filters.some(([k, v]) => k === 'updated_at' && v === '2026-01-01'));
  assert.ok(filters.some(([k, v]) => k === 'execution_token' && v === 'token'));
});

test('LIZZY cannot dispatch engineering work or claim a certification receipt', async () => {
  for (const requested_by of ['actor', 'different-actor', undefined]) {
    const row = task({ tool_name: 'studio.engineering.execute', requested_by });
    const f = fixture([row]);
    const summary = await drainLizzyQueue(f.store, f);
    assert.equal(summary.completed, 0);
    assert.equal(summary.blocked, 1);
    assert.equal(row.status, 'blocked');
    assert.equal(f.calls.length, 0);
    assert.match(row.error_message, /LIZZY_TOOL_NOT_PERMITTED/);
  }
});

test('LIZZY cannot generate courses under the current write-scope matrix', async () => {
  const row = task({ tool_name: 'courses.generate' });
  const f = fixture([row]);
  const result = await executeLizzyTask(f.store, row, f);
  assert.equal(result.outcome, 'blocked');
  assert.equal(f.calls.length, 0);
  assert.match(row.error_message, /LIZZY_TOOL_NOT_PERMITTED/);
});

test('a registered command cannot complete on an advisory-only response', async () => {
  const row = task();
  const f = fixture([row]);
  const execute = async () => ({ ok: true, executed: false, status: 'advisory', message: 'I suggest a plan.' });
  const summary = await drainLizzyQueue(f.store, { execute });
  assert.equal(summary.completed, 0);
  assert.equal(row.status, 'blocked');
  assert.match(row.error_message, /EXECUTION_UNVERIFIED/);
});

test('an existing repair or CourseBuilder receipt cannot be dispatched again', async () => {
  for (const extra of [{ tool_output: { repairId: 'existing' } }, { tool_output: { jobId: 'existing' } },
      { dispatch_recovery: { repair_id: 'existing' } }]) {
    const row = task(extra);
    const f = fixture([row]);
    const outcome = await executeLizzyTask(f.store, row, f);
    assert.equal(outcome.outcome, 'not_claimed');
    assert.equal(f.calls.length, 0);
  }
});

test('engineering owner mismatch still blocks before any executor dispatch', async () => {
  const row = task({ tool_name: 'studio.engineering.execute', requested_by: 'different-actor' });
  const f = fixture([row]);
  const outcome = await executeLizzyTask(f.store, row, f);
  assert.equal(outcome.outcome, 'blocked');
  assert.equal(f.calls.length, 0);
  assert.match(row.error_message, /LIZZY_TOOL_NOT_PERMITTED/);
});

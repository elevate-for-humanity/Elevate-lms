import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { ensureOriginalStudioTaskAudit } from '../../lib/devstudio/os/original-task-audit.mjs';

const task = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  user_id: 'original-owner',
  tenant_id: 'tenant',
  trace_id: 'original-trace',
  created_at: '2026-12-05T00:00:00Z',
  requires_approval: true,
  approval_status: 'pending',
};
const fixture = (failTable) => {
  const records = new Map();
  const db = { from: table => ({ async upsert(record, options) {
    assert.deepEqual(options, { onConflict: 'id', ignoreDuplicates: true });
    if (failTable === table) return { error: { message: 'private db detail' } };
    if (!records.has(record.id)) records.set(record.id, { table, record });
    return { error: null };
  } }) };
  return { db, records };
};
test('original creation and pending-approval evidence can be retried without duplication or overwrite', async () => {
  const { db, records } = fixture();
  await ensureOriginalStudioTaskAudit(db, task);
  await ensureOriginalStudioTaskAudit(db, { ...task, trace_id: 'different' });
  assert.equal(records.size, 2);
  const audit = [...records.values()].find(x => x.table === 'dev_audit_logs').record;
  assert.equal(audit.action, 'task.create');
  assert.equal(audit.actor_id, task.user_id);
  assert.equal(audit.resource_id, task.id);
  assert.equal(audit.trace_id, task.trace_id);
  assert.equal(audit.created_at, task.created_at);
});
test('an unproved original or failed audit write stops the bind path', async () => {
  const { db } = fixture('dev_audit_logs');
  await assert.rejects(ensureOriginalStudioTaskAudit(db, { ...task, user_id: null }), /AUDIT_IDENTITY_MISSING/);
  await assert.rejects(ensureOriginalStudioTaskAudit(db, task), /^Error: STUDIO_ORIGINAL_TASK_AUDIT_WRITE_FAILED$/);
  const source = await readFile(new URL('../../lib/devstudio/os/task-runner.ts', import.meta.url), 'utf8');
  assert.match(source, /await ensureOriginalStudioTaskAudit\(db, original\);[\s\S]{0,200}return original;/);
});


async function loadExecutionClaim() {
  const source = await readFile(new URL('../../lib/devstudio/os/task-runner.ts', import.meta.url), 'utf8');
  const start = source.indexOf('export async function runTaskExecution(');
  const end = source.indexOf('  const activeAttempt = attempts + 1;', start);
  assert.ok(start >= 0 && end > start, 'the production pre-claim path is present');
  return new Function('ensureOriginalStudioTaskAudit', 'getAITool',
    stripTypeScriptTypes(source.slice(start, end).replace(/^export /, '') + '}') +
      '\nreturn runTaskExecution;',
  )(ensureOriginalStudioTaskAudit, () => ({ idempotent: true }));
}

function executionFixture(task, failAudit = false) {
  const operations = [];
  const claim = {
    eq() { return claim; },
    is() { return claim; },
    select() { return claim; },
    async maybeSingle() { operations.push('claim'); return { data: null }; },
  };
  const db = {
    from(table) {
      if (table === 'dev_audit_logs') return { async upsert(record) {
        assert.equal(record.resource_id, task.id);
        assert.equal(record.actor_id, task.user_id);
        operations.push('audit');
        return { error: failAudit ? { message: 'private db detail' } : null };
      } };
      assert.equal(table, 'ai_tasks');
      return {
        select() { return { eq: () => ({ single: async () => ({ data: task }) }) }; },
        update() { operations.push('update'); return claim; },
      };
    },
  };
  return { db, operations };
}

test('resumed original and eligible retried original audit before the first claim write', async () => {
  const execute = await loadExecutionClaim();
  const bound = { ...task, status: 'planning', attempts: 0, requires_approval: false,
    approval_status: 'not_required', tool_input: { __studioBoundBeforeDispatch: true } };
  const resumed = executionFixture(bound);
  await execute(resumed.db, bound.id, 'different-caller');
  assert.deepEqual(resumed.operations, ['audit', 'update', 'claim']);

  const failed = { ...bound, status: 'failed', attempts: 1, tool_name: 'studio.engineering.execute' };
  const retry = executionFixture(failed);
  await execute(retry.db, failed.id, 'different-caller', { actorRoles: [], expectedRetryAttempt: 1 });
  assert.deepEqual(retry.operations, ['audit', 'update', 'claim']);
});

test('failed audit cannot claim and ordinary or inactive rows do not backfill original evidence', async () => {
  const execute = await loadExecutionClaim();
  const bound = { ...task, status: 'planning', attempts: 0, requires_approval: false,
    approval_status: 'not_required', tool_input: { __studioBoundBeforeDispatch: true } };
  const failed = executionFixture(bound, true);
  await assert.rejects(execute(failed.db, bound.id, 'caller'), /STUDIO_ORIGINAL_TASK_AUDIT_WRITE_FAILED/);
  assert.deepEqual(failed.operations, ['audit']);

  const ordinary = executionFixture({ ...bound, tool_input: {} });
  await execute(ordinary.db, bound.id, 'caller');
  assert.deepEqual(ordinary.operations, ['update', 'claim']);

  const terminal = executionFixture({ ...bound, status: 'completed' });
  await execute(terminal.db, bound.id, 'caller');
  assert.deepEqual(terminal.operations, []);
});

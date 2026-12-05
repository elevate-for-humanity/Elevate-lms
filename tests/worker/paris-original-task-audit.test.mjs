import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

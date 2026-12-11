// This suite is an explicit entry point in required CI.
import './studio-stale-dispatch-receipts.test.mjs';
import './lizzy-task-ownership.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const src = await readFile(new URL('../../lib/devstudio/os/task-runner.ts', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('export async function recoverStaleAiTasks')).replace(/^export /, '');
const fixture = (fails) => {
  const events = [];
  const recover = new Function('engineeringRequestKey', 'isOpenHandsManagedTask', 'reconcileStudioRunFromTask', 'appendTaskLog',
    stripTypeScriptTypes(fn) + '\nreturn recoverStaleAiTasks;'
  )(() => 'fixture-key', () => false, async () => {}, async () => {});
  let reads = 0;
  const ordinary = { id: 'ordinary', started_at: '2026-01-01', attempts: 1, execution_token: 'fixture-token' };
  const db = {
    from() {
      const q = { select() { return q; }, eq() { return q; }, lt() { return q; }, or() { return q; }, order() { return q; },
        limit: async () => ({ data: ++reads === 1 ? [{ id: 'one' }, { id: 'two' }] : [ordinary] }),
        update() { events.push('closed'); return q; }, maybeSingle: async () => ({ data: ordinary }) };
      return q;
    },
    async rpc(_name, { p_task_id }) {
      events.push(p_task_id);
      return fails && p_task_id === 'one' ? { error: new Error('private detail') } : { data: true };
    },
  };
  return { recover, events, db };
};

test('continues other expiry records and ordinary closures before surfacing failure', async () => {
  const { recover, events, db } = fixture(true);
  await assert.rejects(recover(db), error => {
    assert(error instanceof AggregateError);
    assert.match(error.message, /1 ordinary task/);
    assert.doesNotMatch(error.errors[0].message, /private detail/);
    return true;
  });
  assert.deepEqual(events, ['one', 'two', 'closed']);
});
test('records bound expiry without inflating the actual closure count', async () => {
  const { recover, events, db } = fixture(false);
  assert.equal(await recover(db), 1);
  assert.deepEqual(events, ['one', 'two', 'closed']);
});

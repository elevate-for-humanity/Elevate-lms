import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const text = path => readFile(new URL(path, import.meta.url), 'utf8');
const runner = await text('../../lib/devstudio/os/task-runner.ts');
const start = runner.indexOf('    if (!result.ok) {');
const end = runner.indexOf("    if (result.status === 'running')", start);
const negativePath = new Function('context', `return (async () => {
  const { result, hasOwnedDispatch, holdUnknownReceipt, executeStep, writeStep, recordStep, writeTask, appendTaskLog, reconcileTaskProjection } = context;
  const db = {}, taskId = 'fixture', runtime = {}, task = {}, actorId = 'fixture-user';
  ${runner.slice(start, end)}
})();`);
async function execute(dispatchDisposition, status = 'blocked') {
  const events = [];
  await negativePath({ result: { ok: false, message: 'fixture', executed: false, status, dispatchDisposition },
    hasOwnedDispatch: true, holdUnknownReceipt: async () => events.push('hold'),
    executeStep: { id: 'execute' }, recordStep: { id: 'record' },
    writeStep: async (id, row) => events.push([id, row.status]),
    writeTask: async row => events.push(['task', row.status]),
    appendTaskLog: async () => {}, reconcileTaskProjection: async () => events.push('reconcile'),
  });
  return events;
}
test('proven pre-dispatch rejection records a fenced terminal outcome', async () => {
  assert.deepEqual(await execute('rejected_before_dispatch'), [['execute','failed'],['record','skipped'],['task','failed'],'reconcile']);
});
test('ambiguous blocked and failed provider outcomes still wait for the original receipt', async () => {
  assert.deepEqual(await execute(undefined), ['hold']);
  assert.deepEqual(await execute(undefined, 'failed'), ['hold']);
});
test('the command path forwards the trusted disposition, not an HTTP status or payload assertion', async () => {
  const command = await text('../../lib/ai/runtime/command-executor.ts');
  const executor = await text('../../lib/ai/tools/executor.ts');
  assert.match(command, /dispatchDisposition: toolResult\.dispatchDisposition/);
  const marker = "dispatchDisposition: 'rejected_before_dispatch'";
  assert.equal(executor.split(marker).length - 1, 4);
  assert.ok(executor.lastIndexOf(marker) < executor.indexOf('// Health checks execute inside the Admin container.'));
});

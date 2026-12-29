import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';

function runListener(body) {
  return spawnSync(process.execPath, ['-e', `
    require('./lib/server/register-connection-guards.cjs').registerConnectionGuards();
    process.on('uncaughtException', () => {});
    process.on('uncaughtException', error => { ${body} });
    setImmediate(() => { throw Object.assign(Error('aborted'), {code:'ECONNRESET'}); });
    setTimeout(() => console.log('still serving'), 50);
  `], { encoding: 'utf8', timeout: 5000 });
}

test('a dependency rethrowing the same client reset cannot terminate the server', () => {
  const result = runListener('throw error');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /still serving/);
});

test('a new fault in a disconnect listener remains fatal', () => {
  const result = runListener("throw Error('handler failed')");
  assert.ok(result.status > 0);
  assert.match(result.stderr, /Error: handler failed/);
  assert.doesNotMatch(result.stdout, /still serving/);
});

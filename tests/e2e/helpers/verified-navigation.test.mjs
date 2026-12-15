import test from 'node:test';
import assert from 'node:assert/strict';
import { gotoWithRestartTolerance, waitForAppReady } from './verified-navigation.mjs';

function browser(outcomes) {
  let index = 0;
  const calls = [];
  const page = {
    request: {},
    async goto(url, options) {
      calls.push({ url, options });
      const outcome = outcomes[index++];
      if (outcome.error) throw outcome.error;
      return {
        status: () => outcome.status ?? 200,
        async finished() { return outcome.completionError ?? null; },
        request: () => ({ failure: () => outcome.failure ?? null }),
      };
    },
    async evaluate() {
      const outcome = outcomes[index - 1];
      if (outcome.observationError) throw outcome.observationError;
      return outcome.document ?? 'http://localhost:3002/login';
    },
    async waitForFunction(_predicate, _args, options) {
      assert.equal(options.timeout, 5_000);
      const outcome = outcomes[index - 1];
      if (outcome.readinessError) throw outcome.readinessError;
      return { async jsonValue() { return outcome.document ?? 'http://localhost:3002/login'; }, async dispose() {} };
    },
  };
  return { page, calls };
}

test('recovers the observed 200 response followed by a Chromium transport error document', async () => {
  const b = browser([{ document: 'chrome-error://chromewebdata/' }, {}]);
  let readinessChecks = 0;
  const response = await gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
    waitForReady: async (request, origin) => {
      readinessChecks++;
      assert.equal(request, b.page.request);
      assert.equal(origin, 'http://localhost:3002');
      return true;
    },
  });
  assert.equal(response.status(), 200);
  assert.equal(b.calls.length, 2);
  assert.equal(readinessChecks, 1);
  assert.ok(b.calls.every(call => call.url === 'http://localhost:3002/login'));
});

test('a response body interrupted after 200 headers is verified before filling the form', async () => {
  const b = browser([{ failure: { errorText: 'net::ERR_INCOMPLETE_CHUNKED_ENCODING' } }, {}]);
  await gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', { waitForReady: async () => true });
  assert.equal(b.calls.length, 2);
});

test('a refused connection gets one readiness-gated navigation retry, never a third', async () => {
  const b = browser([{ error: new Error('net::ERR_CONNECTION_REFUSED') }, { error: new Error('net::ERR_CONNECTION_RESET') }, {}]);
  await assert.rejects(gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
    waitForReady: async () => true,
  }), /ERR_CONNECTION_RESET/);
  assert.equal(b.calls.length, 2);
});

test('unavailable origin and remote production transport failures are not retried', async () => {
  for (const [url, ready] of [['http://localhost:3002/login', false], ['https://lms.elevateforhumanity.org/login', true]]) {
    const b = browser([{ error: new Error('net::ERR_CONNECTION_RESET') }, {}]);
    await assert.rejects(gotoWithRestartTolerance(b.page, url, { waitForReady: async () => ready }), /ERR_CONNECTION_RESET/);
    assert.equal(b.calls.length, 1);
  }
});

test('application errors, missing form content and generic timeouts never gain a retry', async () => {
  for (const status of [401, 403, 500]) {
    const b = browser([{ status }]);
    const result = await gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
      waitForReady: async () => { throw new Error('must not probe'); },
    });
    assert.equal(result.status(), status);
    assert.equal(b.calls.length, 1);
  }
  const normal = browser([{ document: 'http://localhost:3002/unauthorized' }]);
  await gotoWithRestartTolerance(normal.page, 'http://localhost:3002/login');
  assert.equal(normal.calls.length, 1, 'existing auth assertions must judge the destination');
  for (const message of ['page.goto: Timeout 45000ms exceeded', 'net::ERR_ABORTED']) {
    const failed = browser([{ error: new Error(message) }]);
    await assert.rejects(gotoWithRestartTolerance(failed.page, 'http://localhost:3002/login'), { message });
    assert.equal(failed.calls.length, 1, 'an ambiguous navigation cancellation is not a proved transport restart');
  }
});

test('readiness waits for an actual successful response and disposes probe bodies', async () => {
  const statuses = [503, 200];
  let reads = 0, disposed = 0, clock = 0;
  const request = { async get(url, options) {
    assert.equal(url, 'http://localhost:3002/login');
    assert.ok(options.timeout <= 2_000);
    const status = statuses[reads++];
    return { status: () => status, async dispose() { disposed++; } };
  } };
  assert.equal(await waitForAppReady(request, 'http://localhost:3002', {
    now: () => clock, wait: async ms => { clock += ms; },
  }), true);
  assert.equal(reads, 2);
  assert.equal(disposed, 2);
  assert.equal(await waitForAppReady({ get: async () => { throw new Error('refused'); } }, 'http://localhost:3002', {
    now: () => clock, wait: async ms => { clock += ms; },
  }), false);
  assert.ok(clock <= 15_250);
});

test('a client navigation destroying the observation context is re-observed, not replayed', async () => {
  const b = browser([{ observationError: new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation'), document: 'http://localhost:3002/learner/dashboard' }]);
  const response = await gotoWithRestartTolerance(b.page, 'http://localhost:3002/learner/dashboard', {
    waitForReady: async () => { throw new Error('must not probe or replay'); },
  });
  assert.equal(response.status(), 200);
  assert.equal(b.calls.length, 1);
});
test('the new document is still checked for a real transport error', async () => {
  const b = browser([{ observationError: new Error('Execution context was destroyed'), document: 'chrome-error://chromewebdata/' }, {}]);
  await gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {waitForReady: async () => true});
  assert.equal(b.calls.length, 2);
});
test('failed bounded observation and unrelated script errors fail closed without replay', async () => {
  const a = browser([{ observationError: new Error('Execution context was destroyed'), readinessError: new Error('observation timeout') }]);
  await assert.rejects(gotoWithRestartTolerance(a.page, 'http://localhost:3002/login'), /observation timeout/);
  assert.equal(a.calls.length, 1);
  const b = browser([{ observationError: new Error('script exception') }]);
  await assert.rejects(gotoWithRestartTolerance(b.page, 'http://localhost:3002/login'), /script exception/);
  assert.equal(b.calls.length, 1);
});

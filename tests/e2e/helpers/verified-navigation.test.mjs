import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { gotoWithRestartTolerance, requireLocalAppReady, waitForAppReady } from './verified-navigation.mjs';

function browser(outcomes) {
  let index = 0;
  const calls = [];
  const frame = {};
  const page = Object.assign(new EventEmitter(), {
    request: {},
    mainFrame: () => frame,
    async goto(url, options) {
      calls.push({ url, options });
      const outcome = outcomes[index++];
      outcome.emit?.(page, url);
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
  });
  return { page, calls };
}

function interruptedNavigation({ status = 200, method = 'GET', navigation = true, mainFrame = true,
  differentUrl = false, foreignHeaders = false, foreignFailure = false } = {}) {
  return (page, url) => {
    const request = {
      url: () => differentUrl ? `${new URL(url).origin}/another-route` : url,
      method: () => method,
      isNavigationRequest: () => navigation,
      frame: () => mainFrame ? page.mainFrame() : {},
      failure: () => ({ errorText: 'net::ERR_INCOMPLETE_CHUNKED_ENCODING' }),
    };
    const anotherRequest = { ...request };
    page.emit('request', request);
    page.emit('request', anotherRequest);
    if (status !== null) page.emit('response', { request: () => foreignHeaders ? anotherRequest : request, status: () => status });
    page.emit('requestfailed', foreignFailure ? anotherRequest : request);
  };
}

test('a goto timeout masked by the same successful GET losing its response earns one local recovery', async () => {
  const failure = new Error('page.goto: Timeout 30000ms exceeded.');
  const b = browser([{ error: failure, emit: interruptedNavigation() }, {}]);
  let probes = 0;
  const response = await gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
    timeoutMs: 30_000,
    waitForReady: async () => {
      probes++;
      for (const event of ['request', 'response', 'requestfailed']) assert.equal(b.page.listenerCount(event), 0);
      return true;
    },
  });
  assert.equal(response.status(), 200);
  assert.equal(probes, 1);
  assert.equal(b.calls.length, 2);
  assert.ok(b.calls.every(call => call.options.timeout === 30_000));
  for (const event of ['request', 'response', 'requestfailed']) assert.equal(b.page.listenerCount(event), 0);
});

test('unrelated requests and missing successful headers cannot convert a timeout into recovery', async () => {
  for (const evidence of [{ method: 'POST' }, { navigation: false }, { mainFrame: false },
    { differentUrl: true }, { foreignHeaders: true }, { foreignFailure: true }, { status: null }]) {
    const failure = new Error('page.goto: Timeout 30000ms exceeded.');
    const b = browser([{ error: failure, emit: interruptedNavigation(evidence) }]);
    await assert.rejects(gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
      waitForReady: async () => { throw new Error('unrelated evidence must not trigger recovery'); },
    }), error => error === failure);
    assert.equal(b.calls.length, 1);
    for (const event of ['request', 'response', 'requestfailed']) assert.equal(b.page.listenerCount(event), 0);
  }
});

test('an observed HTTP error stays final even when its body is interrupted or goto masks it as timeout', async () => {
  for (const status of [401, 403, 500]) {
    for (const message of ['page.goto: Timeout 30000ms exceeded.', 'net::ERR_INCOMPLETE_CHUNKED_ENCODING']) {
      const failure = new Error(message);
      const b = browser([{ error: failure, emit: interruptedNavigation({ status }) }]);
      await assert.rejects(gotoWithRestartTolerance(b.page, 'http://localhost:3002/login', {
        waitForReady: async () => { throw new Error('HTTP failures must not trigger recovery'); },
      }), error => error.message === `LOCAL_DEV_HTTP_RESPONSE_INTERRUPTED: HTTP ${status}` && error.cause === failure);
      assert.equal(b.calls.length, 1);
      for (const event of ['request', 'response', 'requestfailed']) assert.equal(b.page.listenerCount(event), 0);
    }
  }
});

test('correlated evidence never permits a third navigation or recovery on a remote origin', async () => {
  const failure = new Error('page.goto: Timeout 30000ms exceeded.');
  const outcome = { error: failure, emit: interruptedNavigation() };
  const repeated = browser([outcome, outcome, {}]);
  await assert.rejects(gotoWithRestartTolerance(repeated.page, 'http://localhost:3002/login', {
    waitForReady: async () => true,
  }), error => /LOCAL_DEV_NAVIGATION_TRANSPORT_FAILURE/.test(error.message) && error.cause === failure);
  assert.equal(repeated.calls.length, 2);
  const remote = browser([outcome]);
  await assert.rejects(gotoWithRestartTolerance(remote.page, 'https://app.elevateforhumanity.org/login', {
    waitForReady: async () => { throw new Error('remote origins must not receive recovery'); },
  }), error => error === failure);
  assert.equal(remote.calls.length, 1);
  for (const event of ['request', 'response', 'requestfailed']) {
    assert.equal(repeated.page.listenerCount(event), 0);
    assert.equal(remote.page.listenerCount(event), 0);
  }
});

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

test('local login navigation remains blocked until the selected app is ready', async () => {
  for (const origin of ['http://localhost:3002', 'http://127.0.0.1:3001', 'http://[::1]:3000']) {
    const request = {};
    let ready, navigations = 0;
    const readiness = new Promise(resolve => { ready = resolve; });
    const navigation = (async () => {
      await requireLocalAppReady(request, `${origin}/login`, async (actualRequest, actualOrigin) => {
        assert.equal(actualRequest, request);
        assert.equal(actualOrigin, origin);
        return readiness;
      });
      navigations++;
    })();
    await Promise.resolve();
    assert.equal(navigations, 0);
    ready(true);
    await navigation;
    assert.equal(navigations, 1);
  }
});

test('failed local readiness refuses navigation and never grants an authentication retry', async () => {
  let navigations = 0, probes = 0;
  await assert.rejects(async () => {
    await requireLocalAppReady({}, 'http://localhost:3002/login', async () => { probes++; return false; });
    navigations++;
  }, /LOCAL_DEV_APP_NOT_READY/);
  assert.equal(probes, 1);
  assert.equal(navigations, 0);
});

test('production and lookalike origins do not receive a local startup grace period', async () => {
  for (const url of ['https://app.elevateforhumanity.org/login', 'https://localhost.example.org/login']) {
    await requireLocalAppReady({}, url, async () => { throw new Error('must not probe a remote origin'); });
  }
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

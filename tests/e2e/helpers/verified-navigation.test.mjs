import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { gotoWithRestartTolerance, requireLocalAppReady, submitLoginWithRestartTolerance, waitForAppReady } from './verified-navigation.mjs';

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

function loginAttempt(origin = 'http://localhost:3002') {
  const frame = {};
  const f = {
    clock: 0, submits: 0, probes: 0, gets: [], waits: [], current: `${origin}/login`,
    waitFailure: new Error('net::ERR_CONNECTION_REFUSED'), clickFailure: null,
    recoveryFailure: null, recoveryStatus: 200, recoveryDocument: '', ready: true,
  };
  const request = (method, path, navigation = false) => ({
    method: () => method, url: () => `${origin}${path}`, frame: () => frame,
    isNavigationRequest: () => navigation,
    failure: () => ({ errorText: 'net::ERR_CONNECTION_REFUSED' }),
  });
  f.signIn = request('POST', '/api/auth/signin');
  f.portal = request('GET', '/api/auth/me?include=portal');
  f.destination = request('GET', '/lms/dashboard', true);
  f.signInResponse = {
    request: () => f.signIn, status: () => 200,
    json: async () => ({ success: true, user: { id: 'synthetic-student' } }),
  };
  f.portalResponse = {
    request: () => f.portal, status: () => 200,
    json: async () => ({ success: true, user: { id: 'synthetic-student' }, profile: { role: 'student' }, secondaryRoles: [] }),
  };
  f.events = [
    ['request', f.signIn], ['response', f.signInResponse],
    ['request', f.portal], ['response', f.portalResponse],
    ['request', f.destination], ['requestfailed', f.destination],
  ];
  f.page = Object.assign(new EventEmitter(), {
    request: {}, mainFrame: () => frame, url: () => f.current,
    async waitForURL(predicate, options) {
      f.waits.push(options);
      await f.onWait?.();
      if (f.gets.length === 0) {
        assert.equal(options.timeout, 15_000);
        if (f.waitFailure) throw f.waitFailure;
        f.current = f.initialDocument ?? f.destination.url();
      }
      assert.equal(predicate(new URL(f.current)), true);
    },
    async goto(url, options) {
      f.gets.push({ url, options });
      f.onGoto?.();
      if (f.recoveryFailure) throw f.recoveryFailure;
      f.current = f.recoveryDocument || url;
      return { status: () => f.recoveryStatus, finished: async () => null,
        request: () => ({ failure: () => null }) };
    },
    evaluate: async () => f.current,
  });
  f.submit = async () => {
    f.submits++;
    for (const [event, value] of f.events) f.page.emit(event, value);
    await Promise.resolve();
    if (f.clickFailure) throw f.clickFailure;
  };
  f.clean = () => {
    for (const event of ['request', 'response', 'requestfailed']) assert.equal(f.page.listenerCount(event), 0);
  };
  f.run = () => submitLoginWithRestartTolerance(f.page, `${origin}/login`, f.submit, {
    expectedDestination: url => !url.pathname.includes('/login'), now: () => f.clock,
    waitForReady: async (actualRequest, actualOrigin) => {
      f.probes++; f.clean();
      assert.equal(actualRequest, f.page.request); assert.equal(actualOrigin, origin);
      return f.ready;
    },
  });
  return f;
}

test('successful sign-in and session proof recover only the refused destination GET', async () => {
  const f = loginAttempt();
  await f.run();
  assert.equal(f.submits, 1); assert.equal(f.probes, 1);
  assert.deepEqual(f.gets, [{ url: f.destination.url(), options: { waitUntil: 'domcontentloaded', timeout: 15_000 } }]);
  assert.deepEqual(f.waits, [{ timeout: 15_000 }, { timeout: 15_000 }]);
  assert.equal(f.current, 'http://localhost:3002/lms/dashboard'); f.clean();
});

test('a navigation error thrown by the submit click cannot replay the click or POST', async () => {
  const f = loginAttempt(); f.clickFailure = new Error('net::ERR_CONNECTION_REFUSED');
  await f.run();
  assert.equal(f.submits, 1); assert.equal(f.gets.length, 1); assert.equal(f.waits.length, 1); f.clean();
});

test('headers capture request order before delayed authentication JSON finishes', async () => {
  const f = loginAttempt(); let resolveBody;
  f.portalResponse.json = () => new Promise(resolve => { resolveBody = resolve; });
  const operation = f.run();
  setImmediate(() => {
    resolveBody({ success: true, user: { id: 'synthetic-student' }, profile: null, secondaryRoles: [] });
  });
  await operation;
  assert.equal(f.submits, 1); assert.equal(f.gets.length, 1); f.clean();
});

test('an observed transport failure can explain a URL timeout or a browser error document', async () => {
  for (const mode of ['timeout', 'error-document']) {
    const f = loginAttempt();
    if (mode === 'timeout') {
      f.waitFailure.name = 'TimeoutError';
      f.waitFailure.message = 'page.waitForURL: Timeout 15000ms exceeded.';
    }
    else { f.waitFailure = null; f.initialDocument = 'chrome-error://chromewebdata/'; }
    await f.run();
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 1); f.clean();
  }
});

test('a requested page URL cannot conceal the positively failed destination document', async () => {
  const f = loginAttempt(); f.waitFailure = null; f.initialDocument = f.destination.url();
  f.page.evaluate = async () => f.gets.length ? f.current : 'chrome-error://chromewebdata/';
  await f.run();
  assert.equal(f.submits, 1); assert.equal(f.probes, 1); assert.equal(f.gets.length, 1); f.clean();
});

test('an ordinary successful login performs no recovery request or readiness probe', async () => {
  const f = loginAttempt(); f.waitFailure = null; f.events = f.events.filter(([event]) => event !== 'requestfailed');
  await f.run();
  assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
});

test('authentication HTTP, body, session identity and interrupted-response failures cannot grant recovery', async () => {
  const cases = [
    f => { f.signInResponse.status = () => 401; },
    f => { f.portalResponse.status = () => 403; },
    f => { f.portalResponse.status = () => 500; },
    f => { f.signInResponse.json = async () => ({ success: false, user: { id: 'synthetic-student' } }); },
    f => { f.signInResponse.json = async () => ({ success: 'true', user: { id: 'synthetic-student' } }); },
    f => { f.portalResponse.json = async () => ({ success: true, user: { id: 'another-user' }, profile: {}, secondaryRoles: [] }); },
    f => { f.portalResponse.json = async () => ({ success: true }); },
    f => { f.portalResponse.json = async () => { throw new Error('interrupted response'); }; },
    f => { f.events.splice(4, 0, ['requestfailed', f.portal]); },
  ];
  for (const change of cases) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), error => error === f.waitFailure);
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('missing request events, foreign identities, wrong methods or frames never authorize a replay', async () => {
  const cases = [
    f => { f.events = f.events.filter(([event, value]) => event !== 'request' || value !== f.signIn); },
    f => { f.events = f.events.filter(([event, value]) => event !== 'request' || value !== f.destination); },
    f => { f.signIn.method = () => 'GET'; },
    f => { f.portal.method = () => 'POST'; },
    f => { f.destination.method = () => 'POST'; },
    f => { f.signIn.frame = () => ({}); },
    f => { f.portal.frame = () => ({}); },
    f => { f.destination.frame = () => ({}); },
    f => { f.destination.isNavigationRequest = () => false; },
    f => { f.signInResponse.request = () => ({ ...f.signIn }); },
    f => { f.portalResponse.request = () => ({ ...f.portal }); },
    f => { f.events[f.events.length - 1] = ['requestfailed', { ...f.destination }]; },
    f => { f.portal.url = () => 'http://localhost:3002/api/auth/me'; },
    f => { f.portal.url = () => 'http://localhost:3001/api/auth/me?include=portal'; },
  ];
  for (const change of cases) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), error => error === f.waitFailure);
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('duplicate and out-of-order authentication or navigation evidence stays ambiguous', async () => {
  const cases = [
    f => { f.events.splice(1, 0, ['request', { ...f.signIn }]); },
    f => { f.events.splice(3, 0, ['request', { ...f.portal }]); },
    f => { f.events.splice(5, 0, ['request', { ...f.destination }]); },
    f => { [f.events[1], f.events[2]] = [f.events[2], f.events[1]]; },
    f => { [f.events[3], f.events[4]] = [f.events[4], f.events[3]]; },
  ];
  for (const change of cases) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), error => error === f.waitFailure);
    assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('HTTP errors and denied or foreign destination URLs remain failures despite successful authentication', async () => {
  const cases = [
    ...[401, 403, 500].map(status => f => { f.events.splice(5, 0, ['response', { request: () => f.destination, status: () => status }]); }),
    ...['http://localhost:3002/login', 'http://localhost:3002/unauthorized',
      'http://localhost:3001/lms/dashboard', 'https://localhost.example.org/lms/dashboard']
      .map(url => f => { f.destination.url = () => url; }),
  ];
  for (const change of cases) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), error => error === f.waitFailure);
    assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('unproven timeouts, unsupported failures and nontransport click errors stay final', async () => {
  for (const change of [
    f => {
      f.events = f.events.filter(([event]) => event !== 'requestfailed');
      f.waitFailure.name = 'TimeoutError'; f.waitFailure.message = 'page.waitForURL: Timeout 15000ms exceeded.';
    },
    f => { f.destination.failure = () => ({ errorText: 'net::ERR_ABORTED' }); },
    f => { f.clickFailure = new Error('strict mode violation'); },
    f => { f.waitFailure.name = 'TimeoutError'; f.waitFailure.message = 'unrelated operation timed out'; },
  ]) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), error => error === (f.clickFailure || f.waitFailure));
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('non-Error and falsey action failures cannot be mistaken for a successful submission', async () => {
  for (const failure of [undefined, null, false, 0, 'action failure']) {
    const f = loginAttempt(); f.submit = async () => { f.submits++; throw failure; };
    await f.run().then(() => assert.fail('The original action must still reject'), error => assert.equal(error, failure));
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

test('an unresolved authentication body loses authority at the original evidence deadline', async () => {
  const f = loginAttempt(); f.portalResponse.json = () => new Promise(() => {});
  f.onWait = async () => { f.clock = 15_000; };
  await assert.rejects(f.run(), error => error === f.waitFailure);
  assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
});

test('failed readiness and a second transport failure cannot create another GET or submission', async () => {
  const unready = loginAttempt(); unready.ready = false;
  await assert.rejects(unready.run(), error => error === unready.waitFailure);
  assert.equal(unready.submits, 1); assert.equal(unready.gets.length, 0); unready.clean();
  const repeated = loginAttempt(); repeated.recoveryFailure = new Error('net::ERR_CONNECTION_REFUSED');
  await assert.rejects(repeated.run(), error => error === repeated.recoveryFailure);
  assert.equal(repeated.submits, 1); assert.equal(repeated.gets.length, 1); repeated.clean();
});

test('the sole recovery GET must still pass HTTP, document and destination checks', async () => {
  const cases = [
    ...[401, 403, 500].map(status => f => { f.recoveryStatus = status; }),
    ...['chrome-error://chromewebdata/', 'http://localhost:3002/login', 'http://localhost:3002/unauthorized',
      'https://app.elevateforhumanity.org/lms/dashboard'].map(url => f => { f.recoveryDocument = url; }),
  ];
  for (const change of cases) {
    const f = loginAttempt(); change(f);
    await assert.rejects(f.run(), /LOCAL_(?:DEV_ERROR_DOCUMENT|AUTHENTICATED_NAVIGATION_)/);
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 1); assert.equal(f.probes, 1); f.clean();
  }
});

test('the recovery GET and unchanged URL assertion share a single 15-second deadline', async () => {
  const f = loginAttempt(); f.onGoto = () => { f.clock += 10_000; };
  await f.run();
  assert.deepEqual(f.waits, [{ timeout: 15_000 }, { timeout: 5_000 }]);
  const expired = loginAttempt(); expired.onGoto = () => { expired.clock += 15_000; };
  await assert.rejects(expired.run(), /RECOVERY_DEADLINE/);
  assert.deepEqual(expired.waits, [{ timeout: 15_000 }]);
  assert.equal(expired.gets.length, 1); expired.clean();
});

test('the actual recovery deadline bounds pending response, document and URL reads and consumes late rejection', async t => {
  for (const phase of ['response', 'document', 'url']) {
    const timers = [], cleared = [];
    t.mock.method(globalThis, 'setTimeout', (callback, milliseconds) => {
      const timer = { callback, milliseconds }; timers.push(timer); return timer;
    });
    t.mock.method(globalThis, 'clearTimeout', timer => { cleared.push(timer); });
    try {
      const f = loginAttempt(); let releaseRead, rejectRead;
      const pending = () => new Promise((resolve, reject) => { releaseRead = resolve; rejectRead = reject; });
      if (phase === 'response') {
        const goto = f.page.goto;
        f.page.goto = async (...args) => ({ ...await goto(...args), finished: pending });
      } else if (phase === 'document') f.page.evaluate = pending;
      else {
        const waitForURL = f.page.waitForURL;
        f.page.waitForURL = (...args) => f.gets.length ? pending() : waitForURL(...args);
      }
      const operation = f.run();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(timers.length, 1); assert.equal(timers[0].milliseconds, 15_000);
      assert.equal(typeof releaseRead, 'function');
      f.clock = 15_000; timers[0].callback();
      await assert.rejects(operation, /LOCAL_AUTHENTICATED_NAVIGATION_RECOVERY_DEADLINE/);
      assert.deepEqual(cleared, timers); assert.equal(f.submits, 1); assert.equal(f.gets.length, 1); f.clean();
      const waits = f.waits.length;
      if (phase === 'response') releaseRead(null);
      else rejectRead(new Error('late read rejection'));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(f.waits.length, waits); assert.equal(f.gets.length, 1);
    } finally { t.mock.restoreAll(); }
  }
});

test('remote and lookalike origins never gain authenticated navigation recovery', async () => {
  for (const origin of ['https://app.elevateforhumanity.org', 'https://localhost.example.org']) {
    const f = loginAttempt(origin);
    await assert.rejects(f.run(), error => error === f.waitFailure);
    assert.equal(f.submits, 1); assert.equal(f.gets.length, 0); assert.equal(f.probes, 0); f.clean();
  }
});

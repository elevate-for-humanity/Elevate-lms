import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyStoreRelease } from './verify-store-release.mjs';

const sha = 'a'.repeat(40);
const revision = `elevate-store-migration-r${sha.slice(0, 8)}-123-1`;
const timeout = () => Object.assign(new Error('private provider detail'), { name: 'TimeoutError' });
function fixture({ respond, describe: describeOverride } = {}) {
  let clock = 0;
  const requests = [], signals = [], logs = [];
  let descriptions = 0;
  const healthy = url => {
    if (url.endsWith('/store')) return new Response('storefront');
    return Response.json({ service: url.includes('www.elevateforhumanity.org') ? 'marketing' : 'store',
      commit: sha, healthy: true, ready: true, dependencies: { supabase: { ok: true } } });
  };
  const options = {
    expectedSha: sha, expectedRevision: revision, now: () => clock,
    timeoutSignal: milliseconds => { const signal = { milliseconds }; signals.push(signal); return signal; },
    log: value => logs.push(value),
    request: async (url, options) => {
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'manual');
      requests.push({ url, ...options });
      return respond ? respond({ url, options, healthy, index: requests.length, advance: ms => { clock += ms; } }) : healthy(url);
    },
    describe: async options => {
      descriptions++;
      return describeOverride ? describeOverride(options) : {
        status: { latestReadyRevisionName: revision, traffic: [{ revisionName: revision, percent: 100 }] },
      };
    },
  };
  return { options, requests, signals, logs, get descriptions() { return descriptions; } };
}

test('post-switch cold transport recovers and still proves all three samples, exact SHA and 100% traffic', async () => {
  const f = fixture({ respond: ({ index, url, healthy, advance }) => {
    if (index === 1) { advance(20_000); throw timeout(); }
    if (index === 2) advance(9_000);
    return healthy(url);
  } });
  assert.deepEqual(await verifyStoreRelease(f.options), { commit: sha, revision, trafficPercent: 100, samples: 3 });
  assert.equal(f.requests.length, 16);
  for (const path of ['/api/ping', '/api/ready', '/api/health', '/api/version']) {
    const count = f.requests.filter(item => item.url === `https://elevate-store-migration-aabnh2y32a-uc.a.run.app${path}`).length;
    assert.equal(count, path === '/api/ping' ? 4 : 3);
  }
  assert.equal(f.descriptions, 1);
  assert.notEqual(f.requests[0].signal, f.requests[1].signal);
  assert.equal(f.logs.filter(item => item.event === 'store_release_read_retry').length, 1);
  assert.doesNotMatch(JSON.stringify(f.logs), /private provider detail/);
});

test('persistent pre-header timeouts stop after three GETs without repeating any release operation', async () => {
  const f = fixture({ respond: ({ advance }) => { advance(20_000); throw timeout(); } });
  await assert.rejects(verifyStoreRelease(f.options), { name: 'TimeoutError' });
  assert.equal(f.requests.length, 3);
  assert.equal(f.descriptions, 0);
});

test('known fetch transport cause gets one fresh bounded GET', async () => {
  const f = fixture({ respond: ({ index, url, healthy }) => {
    if (index === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    return healthy(url);
  } });
  await verifyStoreRelease(f.options);
  assert.equal(f.requests.length, 16);
});

for (const status of [301, 401, 403, 500, 503]) {
  test(`HTTP ${status} is a final failed gate, without a retry`, async () => {
    const f = fixture({ respond: () => new Response('unavailable', { status }) });
    await assert.rejects(verifyStoreRelease(f.options), /HTTP 200/);
    assert.equal(f.requests.length, 1);
  });
}

for (const defect of ['wrong SHA', 'wrong service', 'malformed JSON', 'body timeout', 'programming error']) {
  test(`${defect} cannot be hidden by transport retry`, async () => {
    const f = fixture({ respond: () => {
      if (defect === 'malformed JSON') return new Response('{');
      if (defect === 'body timeout') return { status: 200, json: async () => { throw timeout(); } };
      if (defect === 'programming error') throw new TypeError('wrong argument');
      return Response.json({ service: defect === 'wrong service' ? 'admin' : 'store',
        commit: defect === 'wrong SHA' ? 'b'.repeat(40) : sha });
    } });
    await assert.rejects(verifyStoreRelease(f.options));
    assert.equal(f.requests.length, 1);
  });
}

for (const defect of ['not ready', 'unhealthy', 'database unavailable']) {
  test(`${defect} fails on its first semantic response`, async () => {
    const f = fixture({ respond: ({ url, healthy }) => {
      if (url.endsWith(defect === 'not ready' ? '/api/ready' : '/api/health')) return Response.json({
        service: 'store', commit: sha, ready: false, healthy: defect !== 'unhealthy',
        dependencies: { supabase: { ok: defect !== 'database unavailable' } },
      });
      return healthy(url);
    } });
    await assert.rejects(verifyStoreRelease(f.options));
    assert.equal(f.requests.length, defect === 'not ready' ? 2 : 3);
  });
}

for (const defect of ['wrong revision', 'split traffic']) {
  test(`${defect} cannot certify the Store deployment`, async () => {
    const f = fixture({ describe: () => ({ status: {
      latestReadyRevisionName: defect === 'wrong revision' ? 'different-revision' : revision,
      traffic: [{ revisionName: revision, percent: defect === 'split traffic' ? 50 : 100 }],
    } }) });
    await assert.rejects(verifyStoreRelease(f.options));
    assert.equal(f.descriptions, 1);
    assert.equal(f.requests.length, 13);
  });
}

for (const defect of ['storefront', 'marketing', 'public Store']) {
  test(`${defect} remains a mandatory post-activation check`, async () => {
    const f = fixture({ respond: ({ url, healthy }) => {
      if (defect === 'storefront' && url.endsWith('/store')) return new Response('', { status: 503 });
      if (defect === 'marketing' && url.includes('www.elevateforhumanity.org')) return Response.json({ service: 'marketing', healthy: false });
      if (defect === 'public Store' && url.includes('store.elevateforhumanity.org')) return Response.json({ service: 'store', commit: 'b'.repeat(40) });
      return healthy(url);
    } });
    await assert.rejects(verifyStoreRelease(f.options));
    assert.equal(f.requests.length, defect === 'storefront' ? 13 : defect === 'marketing' ? 14 : 15);
  });
}

test('the absolute read deadline cannot restart with a new sample or endpoint', async () => {
  const f = fixture({ respond: ({ index, url, healthy, advance }) => {
    advance(20_000);
    if (index % 2 === 1) throw timeout();
    return healthy(url);
  } });
  await assert.rejects(verifyStoreRelease(f.options), /bounded read deadline/);
  assert.equal(f.requests.length, 12);
  assert.equal(f.descriptions, 0);
});

test('invalid release identity fails before any network or provider read', async () => {
  for (const input of [{ expectedSha: '' }, { expectedSha: 'main' }, { expectedRevision: '' }]) {
    const f = fixture();
    await assert.rejects(verifyStoreRelease({ ...f.options, ...input }));
    assert.equal(f.requests.length, 0);
    assert.equal(f.descriptions, 0);
  }
});

test('a provider read receives only the time remaining in the shared deadline', async () => {
  let observedBudget;
  const f = fixture({ respond: ({ index, advance, url, healthy }) => {
    if (index === 13) advance(230_000);
    return healthy(url);
  }, describe: options => {
    observedBudget = options.timeoutMs;
    return { status: { latestReadyRevisionName: revision, traffic: [{ revisionName: revision, percent: 100 }] } };
  } });
  await verifyStoreRelease(f.options);
  assert.equal(observedBudget, 10_000);
  assert.ok(f.signals.slice(13).every(signal => signal.milliseconds <= 10_000));
});

test('semantic failure evidence names the exact phase, sample, path and check without exposing a body', async () => {
  const f = fixture({ respond: () => Response.json({ service: 'store', commit: 'b'.repeat(40), private: 'never log this' }) });
  await assert.rejects(verifyStoreRelease(f.options));
  assert.deepEqual(f.logs.at(-1), { event: 'store_release_verification_failed', phase: 'store_health',
    sample: 1, path: '/api/ping', attempt: 1, status: 200, check: 'commit', error: 'AssertionError' });
  assert.doesNotMatch(JSON.stringify(f.logs), /never log this/);
});

test('terminal transport evidence reports the bounded attempt without a private provider message', async () => {
  const f = fixture({ respond: () => { throw timeout(); } });
  await assert.rejects(verifyStoreRelease(f.options));
  assert.deepEqual(f.logs.at(-1), { event: 'store_release_verification_failed', phase: 'store_health',
    sample: 1, path: '/api/ping', attempt: 3, status: undefined, check: 'response_headers', error: 'TimeoutError' });
  assert.doesNotMatch(JSON.stringify(f.logs), /private provider detail/);
});

test('the existing five-minute workflow gate invokes the verifier with its exact candidate revision', () => {
  const source = readFileSync(new URL('../../.github/workflows/deploy-google-store-runtime.yml', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf('      - name: Verify Store identity'), source.indexOf('      - name: Collect exact failed Store revision'));
  assert.match(block, /timeout-minutes: 5/);
  assert.match(block, /EXPECTED_REVISION: \$\{\{ steps\.deploy\.outputs\.revision \}\}/);
  assert.match(block, /node scripts\/gcp\/verify-store-release\.mjs/);
  assert.doesNotMatch(block, /continue-on-error|update-traffic|gcloud run services update/);
});

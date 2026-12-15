import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const storeBase = 'https://elevate-store-migration-aabnh2y32a-uc.a.run.app';
const healthPaths = ['/api/ping', '/api/ready', '/api/health', '/api/version'];
const transportCodes = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
]);
const isTransportFailure = error => ['TimeoutError', 'AbortError'].includes(error?.name) ||
  (error?.name === 'TypeError' && transportCodes.has(error.cause?.code));

function describeStore({ timeoutMs }) {
  return JSON.parse(execFileSync('gcloud', [
    'run', 'services', 'describe', 'elevate-store-migration',
    '--project=elegant-racer-299721', '--region=us-central1', '--format=json',
  ], { encoding: 'utf8', timeout: timeoutMs }));
}

// This verifier only reads the already activated service. A cold instance may
// exceed one transport deadline after traffic moves. Retry only GET failures
// before response headers; HTTP, body, identity and health failures stay final.
// All reads share one deadline below the workflow's existing five-minute cap.
export async function verifyStoreRelease({
  expectedSha, expectedRevision, request = fetch, describe = describeStore,
  now = () => performance.now(), log = value => console.log(JSON.stringify(value)),
  timeoutSignal = milliseconds => AbortSignal.timeout(milliseconds),
} = {}) {
  let context = { phase: 'release_identity', check: 'commit' };
  try {
    assert.match(expectedSha ?? '', /^[a-f0-9]{40}$/, 'Expected Store commit is missing or invalid');
    context.check = 'revision';
    assert.match(expectedRevision ?? '', /^elevate-store-migration-[a-z0-9-]+$/, 'Expected Store candidate revision is missing or invalid');
    const deadline = now() + 240_000;
    const remaining = () => {
      const milliseconds = Math.floor(deadline - now());
      if (milliseconds <= 0) context.check = 'deadline';
      assert.ok(milliseconds > 0, 'Store verification exceeded its bounded read deadline');
      return milliseconds;
    };
    async function get(url, attemptTimeout = 20_000) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        context = { ...context, path: new URL(url).pathname, attempt, status: undefined, check: 'response_headers' };
        const signal = timeoutSignal(Math.min(attemptTimeout, remaining()));
        try {
          const response = await request(url, {
            method: 'GET', redirect: 'manual', headers: { 'Cache-Control': 'no-cache' }, signal,
          });
          context.status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
            ? response.status : undefined;
          return response;
        } catch (error) {
          if (attempt === 3 || !isTransportFailure(error)) throw error;
          remaining();
          log({ event: 'store_release_read_retry', path: new URL(url).pathname, attempt,
            error: ['TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'transport_failure' });
        }
      }
    }

    for (let sample = 0; sample < 3; sample++) {
      for (const path of healthPaths) {
        context = { phase: 'store_health', sample: sample + 1 };
        const response = await get(storeBase + path);
        context.check = 'http_status';
        assert.equal(response.status, 200, `Store ${path} did not return HTTP 200`);
        context.check = 'json_body';
        const body = await response.json();
        log({ path, status: response.status, service: body?.service,
          commit: body?.commit || body?.commitSha, healthy: body?.healthy, ready: body?.ready });
        context.check = 'service';
        assert.equal(body?.service, 'store');
        context.check = 'commit';
        assert.equal(body.commit || body.commitSha, expectedSha);
        if (path === '/api/health') {
          context.check = 'health_and_database';
          assert.ok(body.healthy && body.dependencies?.supabase?.ok);
        }
        if (path === '/api/ready') { context.check = 'ready'; assert.ok(body.ready); }
      }
    }
    context = { phase: 'storefront' };
    const page = await get(storeBase + '/store', 30_000);
    context.check = 'http_status';
    assert.equal(page.status, 200);
    context = { phase: 'traffic', check: 'provider_read' };
    const service = await describe({ timeoutMs: Math.min(20_000, remaining()) });
    remaining();
    const latest = service.status?.latestReadyRevisionName;
    context.check = 'revision';
    assert.equal(latest, expectedRevision);
    context.check = 'traffic_percent';
    assert.equal((service.status.traffic || []).filter(item => item.revisionName === latest)
      .reduce((total, item) => total + Number(item.percent || 0), 0), 100);
    log({ revision: latest, traffic: service.status.traffic, storefrontStatus: page.status });

    context = { phase: 'marketing_health' };
    const marketing = await get('https://www.elevateforhumanity.org/api/health');
    context.check = 'http_status';
    assert.equal(marketing.status, 200);
    context.check = 'json_body';
    const health = await marketing.json();
    context.check = 'service';
    assert.equal(health?.service, 'marketing');
    context.check = 'healthy';
    assert.ok(health.healthy);
    context = { phase: 'public_store_health' };
    const publicStore = await get('https://store.elevateforhumanity.org/api/health', 30_000);
    context.check = 'http_status';
    assert.equal(publicStore.status, 200);
    context.check = 'json_body';
    const publicBody = await publicStore.json();
    log({ publicStoreStatus: publicStore.status, service: publicBody?.service, commit: publicBody?.commit });
    context.check = 'service';
    assert.equal(publicBody?.service, 'store');
    context.check = 'commit';
    assert.equal(publicBody.commit, expectedSha);
    remaining();
    return { commit: expectedSha, revision: latest, trafficPercent: 100, samples: 3 };
  } catch (error) {
    // Fixed phase/check names and locally generated path/sample/attempt/status
    // identify the failed gate without logging bodies or provider messages.
    log({ event: 'store_release_verification_failed', ...context,
      error: ['AssertionError', 'TimeoutError', 'AbortError', 'SyntaxError', 'TypeError'].includes(error?.name)
        ? error.name : 'verification_failed' });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyStoreRelease({ expectedSha: process.env.GITHUB_SHA, expectedRevision: process.env.EXPECTED_REVISION })
    .catch(() => { process.exitCode = 1; });
}

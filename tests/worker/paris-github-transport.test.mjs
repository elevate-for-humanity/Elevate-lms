import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {githubApiFetch, GITHUB_TRANSPORT_ERROR_CODE} from '../../lib/devstudio/github-api-transport.mjs';
import {describeParisPhaseFailure} from '../../lib/devstudio/paris-phase-error.mjs';

const REF_URL = 'https://api.github.com/repos/elevate-for-humanity/Elevate-lms/git/ref/heads/main';
const noSleep = async () => {};
function timeoutError() {
  const error = new Error('The operation was aborted due to timeout');
  error.name = 'TimeoutError';
  return error;
}
function fetchFailedError() {
  return new TypeError('fetch failed');
}
function jsonResponse(status, payload = {}) {
  return new Response(JSON.stringify(payload), {status, headers: {'Content-Type': 'application/json'}});
}

test('a GitHub GET that stalls past the timeout recovers on retry', async () => {
  let calls = 0;
  const delays = [];
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw timeoutError();
    return jsonResponse(200, {object: {sha: 'a'.repeat(40)}});
  };
  const response = await githubApiFetch(REF_URL, {method: 'GET'}, {
    fetchImpl, sleep: async ms => { delays.push(ms); },
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(delays, [1000]);
});

test('a GitHub GET failing every attempt throws the attributed transport code, never unattributed', async () => {
  let calls = 0;
  const delays = [];
  const fetchImpl = async () => { calls += 1; throw fetchFailedError(); };
  const failure = await githubApiFetch(REF_URL, {method: 'GET'}, {
    fetchImpl, sleep: async ms => { delays.push(ms); },
  }).then(() => null, error => error);
  assert.ok(failure instanceof Error, 'the GET must fail after its attempts are exhausted');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1000, 2000]);
  assert.equal(failure.code, GITHUB_TRANSPORT_ERROR_CODE);
  assert.match(failure.message, /^PARIS_GITHUB_TRANSPORT_FAILURE: GET \/repos\/elevate-for-humanity\/Elevate-lms\/git\/ref\/heads\/main$/);
  assert.ok(!failure.message.includes('UNATTRIBUTED'));
  // The phase classifier names this dependency at 503 instead of the
  // unattributed upstream bucket the bare timeout used to land in.
  const described = describeParisPhaseFailure(failure);
  assert.equal(described.errorCode, 'PARIS_GITHUB_TRANSPORT_FAILURE');
  assert.equal(described.status, 503);
});

test('a GitHub write is never replayed: one failed attempt, attributed once', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw timeoutError(); };
  const failure = await githubApiFetch(
    'https://api.github.com/repos/elevate-for-humanity/Elevate-lms/git/refs',
    {method: 'POST', body: '{}'}, {fetchImpl, sleep: noSleep},
  ).then(() => null, error => error);
  assert.ok(failure instanceof Error);
  assert.equal(calls, 1, 'a POST must be attempted exactly once');
  assert.equal(failure.code, GITHUB_TRANSPORT_ERROR_CODE);
  assert.match(failure.message, /^PARIS_GITHUB_TRANSPORT_FAILURE: POST \/repos\/elevate-for-humanity\/Elevate-lms\/git\/refs$/);
});

test('a retryable GitHub status is retried, and a persistent one keeps the existing HTTP attribution', async () => {
  let calls = 0;
  const recovering = async () => { calls += 1; return jsonResponse(calls === 1 ? 503 : 200, {}); };
  const response = await githubApiFetch(REF_URL, {method: 'GET'}, {fetchImpl: recovering, sleep: noSleep});
  assert.equal(response.status, 200);
  assert.equal(calls, 2);

  let persistentCalls = 0;
  const persistent = async () => { persistentCalls += 1; return jsonResponse(503, {message: 'service unavailable'}); };
  const finalResponse = await githubApiFetch(REF_URL, {method: 'GET'}, {fetchImpl: persistent, sleep: noSleep});
  assert.equal(persistentCalls, 3);
  // The final response is returned, so githubJson raises its long-standing
  // "GitHub API 503 for <path>" error and the PARIS_GITHUB_HTTP_503
  // attribution is preserved exactly; the transport code is only for
  // transport-level exhaustion.
  assert.equal(finalResponse.status, 503);
});

test('a non-transport failure propagates unchanged instead of being relabeled', async () => {
  const boom = new Error('unexpected parser explosion');
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw boom; };
  const failure = await githubApiFetch(REF_URL, {method: 'GET'}, {fetchImpl, sleep: noSleep})
    .then(() => null, error => error);
  assert.equal(failure, boom);
  assert.equal(calls, 1);
});

// The turn loop in paris-code-engineer saves its checkpoint in a finally;
// before this fix a GitHub stall inside that save threw out of the finally
// and discarded the turn the planner had already completed. This exercises
// the same shape against the transport: the save's branch-ref read stalls
// once, recovers, and the completed turn result survives.
test('a checkpoint save in a finally survives a transient GitHub stall and preserves the completed turn', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw timeoutError();
    return jsonResponse(200, {object: {sha: 'b'.repeat(40)}});
  };
  let savedCheckpoint = null;
  const runPlannerTurn = async () => {
    let turnOutput = null;
    try {
      turnOutput = 'completed planner turn';
    } finally {
      const response = await githubApiFetch(REF_URL, {method: 'GET'}, {fetchImpl, sleep: noSleep});
      const ref = await response.json();
      savedCheckpoint = {headSha: ref.object.sha, turn: turnOutput};
    }
    return turnOutput;
  };
  assert.equal(await runPlannerTurn(), 'completed planner turn');
  assert.equal(savedCheckpoint.headSha, 'b'.repeat(40));
  assert.equal(savedCheckpoint.turn, 'completed planner turn');
  assert.equal(calls, 2);
});

test('paris-code-engineer routes githubJson through the retrying transport', async () => {
  const source = await readFile(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
  assert.match(source, /from '\.\/github-api-transport\.mjs'/);
  assert.match(source, /await githubApiFetch\(`\$\{GH_API\}\/repos\/\$\{REPOSITORY\}\$\{path\}`/);
  assert.ok(!source.includes('signal: init.signal ?? AbortSignal.timeout(30_000)'),
    'githubJson must not keep its single-attempt 30s signal now that the transport owns per-attempt timeouts');
});


test('body transport failure is retried only for reads', async () => {
  for (const method of ['GET', 'POST']) {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (calls === 1) return new Response(new ReadableStream({
        start(controller) { controller.error(new TypeError('terminated')); }
      }));
      return jsonResponse(200, {ok:true});
    };
    const work = githubApiFetch(REF_URL, {method}, {fetchImpl, sleep:noSleep, bufferBody:true});
    if (method === 'GET') assert.deepEqual(await (await work).json(), {ok:true});
    else await assert.rejects(work, {code:GITHUB_TRANSPORT_ERROR_CODE});
    assert.equal(calls, method === 'GET' ? 2 : 1);
  }
});

test('retry cannot spend time past the shared request deadline', async () => {
  let clock = 0, calls = 0;
  const fetchImpl = async () => { calls++; clock = 950; throw timeoutError(); };
  await assert.rejects(githubApiFetch(REF_URL, {}, {
    fetchImpl, now:()=>clock, deadlineMs:1000, sleep:async()=>assert.fail('no time for backoff')
  }), {code:GITHUB_TRANSPORT_ERROR_CODE});
  assert.equal(calls,1);
});

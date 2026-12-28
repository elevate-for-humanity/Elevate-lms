import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { directRelease } from './release-director.mjs';

const tip = 'd'.repeat(40);
const newerTip = 'e'.repeat(40);
const green = 'c'.repeat(40);
const older = 'a'.repeat(40);
const storeNewer = 'f'.repeat(40);
const env = { GH_TOKEN: 'scoped-director-token', GOOGLE_RELEASE_HOLD: 'false' };
const now = new Date('2026-12-27T20:30:00Z').getTime();
const minutesAgo = m => new Date(now - m * 60000).toISOString();
const repo = 'elevate-for-humanity/Elevate-lms';

const ciRun = (id, sha, conclusion, extra = {}) => ({
  id, head_sha: sha, event: 'push', name: 'CI', path: '.github/workflows/ci.yml',
  head_branch: 'main', head_repository: { full_name: repo },
  status: 'completed', conclusion, run_attempt: 1, ...extra,
});
const gateJobs = [{ name: 'CI Required Gate', status: 'completed', conclusion: 'success' }];

// Default world: main is [tip, green, older]; the tip's CI failed, green's
// CI completed fully green (Required Gate included), production serves
// `older` everywhere, no claim exists and no controller is active.
function directorSetup({
  live = {}, commits = [tip, green, older], ciBySha = null, jobsByRun = {},
  claim = null, runsById = {}, controllerRuns = [], compare = {}, rerunStatus = 201,
} = {}) {
  const liveMap = { marketing: older, admin: older, lms: older, store: older, ...live };
  const ciMap = ciBySha ?? {
    [tip]: [ciRun(500, tip, 'failure')],
    [green]: [ciRun(501, green, 'success')],
    [older]: [ciRun(499, older, 'success')],
  };
  const jobsMap = { 501: gateJobs, 499: gateJobs, ...jobsByRun };
  const calls = [];
  const cancelled = [];
  const refired = [];
  const request = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    if (parsed.hostname === 'www.elevateforhumanity.org' || parsed.hostname === 'admin.elevateforhumanity.org') {
      return Response.json({ service: 'x', commitSha: parsed.hostname.startsWith('admin') ? liveMap.admin : liveMap.marketing });
    }
    if (parsed.hostname === 'app.elevateforhumanity.org') return Response.json({ service: 'lms', commitSha: liveMap.lms });
    if (parsed.hostname === 'store.elevateforhumanity.org') return Response.json({ service: 'store', ready: true, commit: liveMap.store });
    assert.equal(init.headers.Authorization, 'Bearer ' + env.GH_TOKEN);
    const path = parsed.pathname;
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: commits[0] } });
    if (path.endsWith('/commits')) return Response.json(commits.map(sha => ({ sha })));
    if (path.includes('/git/ref/tags/efh-approved-release-claim-')) {
      if (!claim) return new Response('{}', { status: 404 });
      return Response.json({ object: { sha: '9'.repeat(40), type: 'tag' } });
    }
    if (path.includes('/git/tags/')) return Response.json({ message: claim });
    if (path.includes('/compare/')) {
      const base = path.split('/compare/')[1].split('...')[0];
      return Response.json({ status: compare[base] ?? 'ahead' });
    }
    if (path.includes('/actions/workflows/ci.yml/runs')) {
      const sha = parsed.searchParams.get('head_sha');
      return Response.json({ workflow_runs: ciMap[sha] ?? [] });
    }
    if (path.includes('/actions/workflows/release-approved-google-web.yml/runs')) {
      return Response.json({ workflow_runs: controllerRuns });
    }
    const runJobs = path.match(/\/actions\/runs\/(\d+)\/jobs$/);
    if (runJobs) return Response.json({ jobs: jobsMap[Number(runJobs[1])] ?? [] });
    const runRead = path.match(/\/actions\/runs\/(\d+)$/);
    if (runRead) return Response.json(runsById[Number(runRead[1])]);
    const cancel = path.match(/\/actions\/runs\/(\d+)\/cancel$/);
    if (cancel && init.method === 'POST') {
      cancelled.push(Number(cancel[1]));
      return new Response(null, { status: 202 });
    }
    const rerun = path.match(/\/actions\/runs\/(\d+)\/rerun$/);
    if (rerun && init.method === 'POST') {
      if (rerunStatus === 201) refired.push(Number(rerun[1]));
      return new Response(null, { status: rerunStatus });
    }
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    throw Error(`Unexpected director request: ${url}`);
  };
  return { calls, cancelled, refired, request };
}
const dispatchPosts = calls => calls.filter(c => c.method === 'POST' && c.url.endsWith('/dispatches'));

test('director workflow is wired to completion events, a ten-minute backstop and manual dispatch', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/auto-release-director.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_run:\n\s+workflows: \[CI, "Release approved Google web repairs"\]/);
  assert.match(workflow, /cron: '\*\/10 \* \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /run: node scripts\/gcp\/release-director\.mjs --direct/);
  assert.match(workflow, /with: \{ ref: main, persist-credentials: false \}/);
});

test('a set release hold stops the director before any API call', async () => {
  const s = directorSetup();
  const result = await directRelease({ env: { ...env, GOOGLE_RELEASE_HOLD: 'true' }, request: s.request, now });
  assert.equal(result.status, 'held');
  assert.equal(s.calls.length, 0);
});

test('production at the tip on every service is a verified no-op', async () => {
  const s = directorSetup({ live: { marketing: tip, admin: tip, lms: tip, store: tip } });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'current');
  assert.equal(result.commit, tip);
  assert.equal(result.deploymentVerified, true);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a green-CI commit behind the tip is admitted and dispatched, not the untested tip', async () => {
  const s = directorSetup();
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.equal(result.tip, tip);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body), [{ ref: 'main', inputs: { requested_sha: green } }]);
  assert.deepEqual(result.ci, { runId: 501, status: 'completed', conclusion: 'success' });
  const reads = s.calls.filter(c => c.method === 'GET' && c.url.includes('/actions/workflows/release-approved-google-web.yml/runs'));
  assert.equal(reads.length, 1);
  assert.match(reads[0].url, /[?&]event=workflow_dispatch&/);
});

test('the tip advancing mid-cycle does not re-pin an admitted release', async () => {
  // Pass 2: main advanced to newerTip, the candidate's claim names an
  // in-progress controller, and production is still behind. The director
  // stands down for the SAME pinned candidate.
  const s = directorSetup({
    commits: [newerTip, tip, green, older],
    ciBySha: {
      [newerTip]: [],
      [tip]: [ciRun(500, tip, 'failure')],
      [green]: [ciRun(501, green, 'success')],
    },
    claim: 'elevate-approved-release:v2:601:1',
    runsById: { 601: { id: 601, status: 'in_progress', conclusion: null, updated_at: minutesAgo(4) } },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'release_active');
  assert.equal(result.commit, green);
  assert.equal(result.controllerRunId, 601);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('no completed green CI anywhere means nothing is dispatched', async () => {
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(500, tip, 'failure')],
      [green]: [ciRun(501, green, 'cancelled')],
      [older]: [],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'no_completed_green_candidate');
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a SHA whose newest CI failed is never admitted, even over an older success', async () => {
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(502, tip, 'failure'), ciRun(498, tip, 'success')],
      [green]: [ciRun(501, green, 'success')],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
});

test('forward-only: a service already serving a newer revision blocks the older candidate', async () => {
  const s = directorSetup({
    live: { store: storeNewer },
    compare: { [storeNewer]: 'behind' },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'live_ahead_of_candidate');
  assert.equal(result.app, 'store');
  assert.equal(result.liveSha, storeNewer);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('production fully on the candidate is current even while the tip runs ahead', async () => {
  const s = directorSetup({ live: { marketing: green, admin: green, lms: green, store: green } });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'current');
  assert.equal(result.commit, green);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('one lagging service is enough to dispatch the candidate', async () => {
  const s = directorSetup({ live: { marketing: green, admin: green, lms: green, store: older } });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.equal(dispatchPosts(s.calls).length, 1);
});

test('a burned candidate (its owning release failed) is named, never re-fired', async () => {
  const s = directorSetup({
    claim: 'elevate-approved-release:v2:601:1',
    runsById: { 601: { id: 601, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(50) } },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'candidate_failed');
  assert.equal(result.controllerRunId, 601);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a completed candidate release with lagging versions is not re-fired either', async () => {
  const s = directorSetup({
    claim: 'elevate-approved-release:v2:601:1',
    runsById: { 601: { id: 601, status: 'completed', conclusion: 'success', updated_at: minutesAgo(50) } },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'deployed_unverified');
  assert.deepEqual(result.lagging, ['marketing', 'admin', 'lms', 'store']);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a controller busy with another candidate defers to its completion event', async () => {
  const s = directorSetup({
    controllerRuns: [{ id: 12, event: 'workflow_dispatch', head_sha: tip, status: 'queued', conclusion: null, updated_at: minutesAgo(1) }],
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.equal(result.controllerRunId, 12);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a controller that has stopped updating is named stalled, never deferred to forever', async () => {
  const s = directorSetup({
    controllerRuns: [{ id: 18, event: 'workflow_dispatch', head_sha: tip, status: 'in_progress', conclusion: null, updated_at: minutesAgo(150) }],
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_stalled');
  assert.equal(result.controllerRunId, 18);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a failed controller inside the settle window is not re-fired in a hot loop', async () => {
  const s = directorSetup({
    controllerRuns: [{ id: 13, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(5) }],
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'refire_backoff');
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a failed controller past the settle window lets the candidate dispatch', async () => {
  const s = directorSetup({
    controllerRuns: [{ id: 13, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(45) }],
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.equal(dispatchPosts(s.calls).length, 1);
});

const pendingController = (id, sha, ageMin) => ({
  id, event: 'workflow_dispatch', head_sha: sha, status: 'pending', conclusion: null,
  created_at: minutesAgo(ageMin), updated_at: minutesAgo(ageMin),
});
const queuedPredecessor = (id, sha, ageMin) => ({
  id, event: 'workflow_dispatch', head_sha: sha, status: 'queued', conclusion: null,
  created_at: minutesAgo(ageMin), updated_at: minutesAgo(30),
});

test('a pending zero-jobs controller behind a fully-live predecessor with a queued tail is unblocked by cancelling the predecessor', async () => {
  const s = directorSetup({
    controllerRuns: [pendingController(702, green, 95), queuedPredecessor(701, older, 200)],
    jobsByRun: {
      702: [],
      701: [
        { name: 'deploy', status: 'completed', conclusion: 'success' },
        { name: 'acceptance tail', status: 'queued', conclusion: null },
      ],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_unblocked');
  assert.equal(result.controllerRunId, 702);
  assert.equal(result.cancelledRunId, 701);
  assert.equal(result.cancelledSha, older);
  assert.deepEqual(s.cancelled, [701]);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a pending controller younger than the bound is busy, never healed', async () => {
  const s = directorSetup({
    controllerRuns: [pendingController(702, green, 10), queuedPredecessor(701, older, 200)],
    jobsByRun: { 702: [], 701: [{ name: 'acceptance tail', status: 'queued', conclusion: null }] },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.equal(result.controllerRunId, 702);
  assert.deepEqual(s.cancelled, []);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a predecessor still executing a job is never cancelled', async () => {
  const s = directorSetup({
    controllerRuns: [pendingController(702, green, 95), queuedPredecessor(701, older, 200)],
    jobsByRun: {
      702: [],
      701: [{ name: 'deploy', status: 'in_progress', conclusion: null }],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.deepEqual(s.cancelled, []);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a predecessor whose pin is not fully live is never cancelled', async () => {
  const s = directorSetup({
    live: { store: green },
    controllerRuns: [pendingController(702, green, 95), queuedPredecessor(701, older, 200)],
    jobsByRun: { 702: [], 701: [{ name: 'acceptance tail', status: 'queued', conclusion: null }] },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.deepEqual(s.cancelled, []);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('an orphaned pending controller with no predecessor is re-materialized by a fresh dispatch', async () => {
  const s = directorSetup({
    controllerRuns: [pendingController(702, green, 95)],
    jobsByRun: { 702: [] },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.deepEqual(s.cancelled, []);
  assert.equal(dispatchPosts(s.calls).length, 1);
});

test('the heal fires even when no green candidate exists in the walk window', async () => {
  // The parked controller was lawfully admitted when dispatched; a
  // landing burst has since pushed its pin outside the candidate walk
  // and no newer commit has a completed green CI. Unblocking the train
  // is mechanics, not admission, so the heal must not wait for a
  // candidate to exist.
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(500, tip, 'failure')],
      [green]: [ciRun(501, green, 'cancelled')],
      [older]: [],
    },
    controllerRuns: [pendingController(702, green, 95), queuedPredecessor(701, older, 200)],
    jobsByRun: {
      702: [],
      701: [{ name: 'acceptance tail', status: 'queued', conclusion: null }],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_unblocked');
  assert.equal(result.commit, green);
  assert.equal(result.cancelledRunId, 701);
  assert.deepEqual(s.cancelled, [701]);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('the pending-controller heal also fires when the pending run owns the candidate claim', async () => {
  const s = directorSetup({
    claim: 'elevate-approved-release:v2:702:1',
    runsById: { 702: { id: 702, status: 'pending', conclusion: null, created_at: minutesAgo(95), updated_at: minutesAgo(95) } },
    controllerRuns: [queuedPredecessor(701, older, 200)],
    jobsByRun: {
      702: [],
      701: [{ name: 'acceptance tail', status: 'queued', conclusion: null }],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_unblocked');
  assert.equal(result.controllerRunId, 702);
  assert.equal(result.cancelledRunId, 701);
  assert.deepEqual(s.cancelled, [701]);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a cancelled tip CI is re-fired in place, ahead of any older green candidate', async () => {
  // Owner ruling (Dec 27, restated Dec 28): anything cancelled is
  // automatically rerun. The tip's only CI was cancelled in queue, so
  // no verdict exists for the newest code; the heal re-fires that exact
  // run (preserving the SHA) instead of treating the cancellation as a
  // state, even though an older green candidate could be dispatched.
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(500, tip, 'cancelled')],
      [green]: [ciRun(501, green, 'success')],
      [older]: [ciRun(499, older, 'success')],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'cancelled_ci_refired');
  assert.equal(result.commit, tip);
  assert.equal(result.cancelledCiRunId, 500);
  assert.deepEqual(s.refired, [500]);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a cancelled tip CI is re-fired even when no green candidate exists anywhere', async () => {
  // The Dec 28 replenish strand: every recent tip's CI cancelled in
  // queue, production parked on an old build. The heal must not wait
  // for a candidate that cannot come into existence without it.
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(500, tip, 'cancelled')],
      [green]: [ciRun(501, green, 'cancelled')],
      [older]: [],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'cancelled_ci_refired');
  assert.equal(result.cancelledCiRunId, 500);
  assert.deepEqual(s.refired, [500]);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a tip CI with an attempt already in flight is never re-fired', async () => {
  // The pruner retired the first attempt unstarted; the re-run is
  // already queued. inspectExactMainCI reports the in-flight attempt,
  // so the heal stands down and the older green candidate dispatches.
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(500, tip, 'cancelled'), ciRun(502, tip, null, { status: 'queued', conclusion: null, run_attempt: 2 })],
      [green]: [ciRun(501, green, 'success')],
      [older]: [ciRun(499, older, 'success')],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.deepEqual(s.refired, []);
});

test('a failed tip CI is a verdict and is never re-fired', async () => {
  const s = directorSetup();
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.deepEqual(s.refired, []);
});

test('a refused CI re-run falls through to candidate selection unchanged', async () => {
  const s = directorSetup({
    rerunStatus: 422,
    ciBySha: {
      [tip]: [ciRun(500, tip, 'cancelled')],
      [green]: [ciRun(501, green, 'success')],
      [older]: [ciRun(499, older, 'success')],
    },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.deepEqual(s.refired, []);
  assert.equal(dispatchPosts(s.calls).length, 1);
});

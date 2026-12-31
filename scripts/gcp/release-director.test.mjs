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
  // Hardening (Dec 30, 2026): the self-test step is advisory — it can
  // never abort the directing step; its outcome is handed to the
  // director, which registers a failure as a named quarantine red.
  assert.match(workflow, /- id: selftest\n\s+continue-on-error: true\n\s+run: node --test scripts\/gcp\/release-director\.test\.mjs/);
  assert.match(workflow, /DIRECTOR_SELF_TEST_OUTCOME: \$\{\{ steps\.selftest\.outcome \}\}/);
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

test('forward-only, per surface: a service serving a newer revision is held for the pin while the others promote (Dec 30, 2026 ruling)', async () => {
  // Supersedes the pre-ruling behavior, where one ahead service blocked
  // the whole dispatch. The store holds at its newer revision, named in
  // the admission; marketing, admin and lms still promote on the pin.
  const s = directorSetup({
    live: { store: storeNewer },
    compare: { [storeNewer]: 'behind' },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, green);
  assert.deepEqual(result.heldSurfaces, [{ surface: 'store', reason: 'live_ahead_of_candidate', liveSha: storeNewer }]);
  assert.deepEqual(result.promotedSurfaces, ['marketing', 'admin', 'lms']);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body),
    [{ ref: 'main', inputs: { requested_sha: green, held_surfaces: 'store' } }]);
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

// ---------------------------------------------------------------------------
// Per-surface admission (owner ruling, Dec 30, 2026): a candidate no
// longer needs a fully green build. Green surfaces promote; a surface
// red in its own checks is held at its current build and registered in
// the quarantine; a red ADVISORY shared check is quarantined and holds
// nothing; a red BLOCKING shared check (security/privacy/functional —
// owner scrutiny, Dec 30, 2026) holds every surface.
const ciJob = (name, conclusion = 'success') => ({ name, status: 'completed', conclusion });
const fullJobList = (overrides = {}) => [
  ciJob('CI Preflight', overrides.preflight ?? 'success'),
  ciJob('TypeScript — marketing', overrides.marketing ?? 'success'),
  ciJob('TypeScript — admin', overrides.admin ?? 'success'),
  ciJob('TypeScript — lms', overrides.lms ?? 'success'),
  ciJob('Lint', overrides.lint ?? 'success'),
  ciJob('Functional Tests & Repo Hygiene', overrides.functional ?? 'success'),
  ciJob('Canonical Enrollment Database'),
  ciJob('Website edit transactions'),
  ciJob('Schema Contract Gate'),
  ciJob('CI Required Gate', overrides.gate ?? 'success'),
];

test('per-surface: one app red at the tip — the green surfaces promote, the red app is held and quarantined', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(600, tip, 'failure')] },
    jobsByRun: { 600: fullJobList({ admin: 'failure', gate: 'failure' }) },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, tip);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body),
    [{ ref: 'main', inputs: { requested_sha: tip, held_surfaces: 'admin' } }]);
  assert.deepEqual(result.promotedSurfaces, ['marketing', 'lms', 'store']);
  assert.deepEqual(result.heldSurfaces, [{ surface: 'admin', reason: 'ci_red', failedJobs: ['TypeScript — admin'] }]);
  assert.equal(result.surfaces.admin.state, 'red');
  assert.equal(result.surfaces.marketing.state, 'green');
  assert.equal(result.surfaces.lms.state, 'green');
  assert.equal(result.surfaces.store.state, 'green');
  assert.deepEqual(result.ci, { runId: 600, status: 'completed', conclusion: 'failure', surfaceAdmission: true });
  assert.equal(result.quarantine.length, 1);
  assert.equal(result.quarantine[0].job, 'TypeScript — admin');
  assert.deepEqual(result.quarantine[0].surfacesHeld, ['admin']);
  assert.equal(result.quarantine[0].introducedBy, null);
});

test('per-surface: a red advisory shared check quarantines and holds nothing — every surface promotes, no held input', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(601, tip, 'failure')] },
    jobsByRun: { 601: fullJobList({ lint: 'failure', gate: 'failure' }) },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, tip);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body),
    [{ ref: 'main', inputs: { requested_sha: tip } }]);
  assert.deepEqual(result.heldSurfaces, []);
  assert.deepEqual(result.promotedSurfaces, ['marketing', 'admin', 'lms', 'store']);
  for (const surface of ['marketing', 'admin', 'lms', 'store']) {
    assert.equal(result.surfaces[surface].state, 'quarantined');
  }
  assert.equal(result.quarantine.length, 1);
  assert.equal(result.quarantine[0].job, 'Lint');
  assert.deepEqual(result.quarantine[0].surfacesHeld, []);
});

test('per-surface: a red security gate (CI Preflight) holds EVERY surface — nothing promotes, repair directed', async () => {
  // Owner scrutiny, Dec 30, 2026: per-surface admission must never let
  // a failed security check be bypassed. CI Preflight carries the
  // dependency security audit and the release security gate
  // contracts; with it red, the build is accepted, nothing deploys,
  // and the red is registered holding all four surfaces.
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(604, tip, 'failure')] },
    jobsByRun: { 604: fullJobList({ preflight: 'failure', gate: 'failure' }) },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'accepted_no_green_surfaces');
  assert.equal(result.commit, tip);
  assert.equal(dispatchPosts(s.calls).length, 0);
  assert.deepEqual(result.promotedSurfaces, []);
  const heldBySurface = Object.fromEntries(result.heldSurfaces.map(hold => [hold.surface, hold.reason]));
  assert.deepEqual(heldBySurface, { marketing: 'blocking_shared_red', admin: 'blocking_shared_red', lms: 'blocking_shared_red', store: 'blocking_shared_red' });
  for (const surface of ['marketing', 'admin', 'lms', 'store']) {
    assert.equal(result.surfaces[surface].state, 'blocked');
  }
  const entry = result.quarantine.find(e => e.job === 'CI Preflight');
  assert.ok(entry);
  assert.deepEqual([...entry.surfacesHeld].sort(), ['admin', 'lms', 'marketing', 'store']);
  const repair = result.repairs.find(r => r.entryId === entry.id);
  assert.ok(repair);
  assert.equal(repair.queue, 'PARIS');
});

test('per-surface: all three app checks red (tonight\'s CHW shape) — only the store promotes', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(602, tip, 'failure')] },
    jobsByRun: { 602: fullJobList({ marketing: 'failure', admin: 'failure', lms: 'failure', gate: 'failure' }) },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, tip);
  const posts = dispatchPosts(s.calls);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body.inputs.requested_sha, tip);
  assert.deepEqual(posts[0].body.inputs.held_surfaces.split(',').sort(), ['admin', 'lms', 'marketing']);
  assert.deepEqual(result.promotedSurfaces, ['store']);
  assert.equal(result.quarantine.length, 3);
  assert.deepEqual(result.quarantine.map(entry => entry.job).sort(),
    ['TypeScript — admin', 'TypeScript — lms', 'TypeScript — marketing']);
});

test('per-surface: every surface red or unevidenced — the build is still accepted, nothing deploys, repairs are directed', async () => {
  const s = directorSetup({
    commits: [tip],
    ciBySha: { [tip]: [ciRun(603, tip, 'failure')] },
    jobsByRun: { 603: fullJobList({ marketing: 'failure', admin: 'failure', lms: 'failure', lint: 'skipped', gate: 'failure' }) },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'accepted_no_green_surfaces');
  assert.equal(result.commit, tip);
  assert.equal(dispatchPosts(s.calls).length, 0);
  const heldBySurface = Object.fromEntries(result.heldSurfaces.map(hold => [hold.surface, hold.reason]));
  assert.deepEqual(heldBySurface, { marketing: 'ci_red', admin: 'ci_red', lms: 'ci_red', store: 'unevidenced' });
  assert.ok(result.quarantine.length >= 3);
  // The director directs a repair for every red: a PARIS directive
  // carrying the red item as its subject (job, commit, surfaces held).
  assert.equal(result.repairs.length, result.quarantine.length);
  for (const repair of result.repairs) {
    assert.equal(repair.queue, 'PARIS');
    assert.ok(['directed', 'already_directed'].includes(repair.state));
    assert.equal(repair.subject.commit, tip);
    assert.equal(repair.subject.provedByRun, 603);
    assert.ok(repair.subject.job.length > 0);
  }
  assert.deepEqual(result.repairs.map(r => r.subject.job).sort(),
    ['TypeScript — admin', 'TypeScript — lms', 'TypeScript — marketing']);
});

test('build-level acceptance: a fully red newest build is the candidate — an older green build is never substituted', async () => {
  // Owner restatement, Dec 30, 2026: acceptance is at the BUILD level.
  // The newest judged build is accepted as-is; its reds are directed
  // into repair and its surfaces hold. Rolling the train back to the
  // older green build would reject the newer build wholesale.
  const s = directorSetup({
    ciBySha: {
      [tip]: [ciRun(604, tip, 'failure')],
      [green]: [ciRun(501, green, 'success')],
    },
    jobsByRun: { 604: fullJobList({ marketing: 'failure', admin: 'failure', lms: 'failure', gate: 'failure' }), 501: gateJobs },
  });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, tip);
  assert.deepEqual(result.promotedSurfaces, ['store']);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body),
    [{ ref: 'main', inputs: { requested_sha: tip, held_surfaces: 'marketing,admin,lms' } }]);
  assert.equal(result.repairs.length, 3);
});

test('per-surface: a red with no repair already in motion gets a fresh directed repair', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(605, tip, 'failure')] },
    jobsByRun: { 605: fullJobList({}).map(job => job.name === 'CI Preflight' ? { ...job, conclusion: 'failure' } : job.name === 'CI Required Gate' ? { ...job, conclusion: 'failure' } : job) },
  });
  // Hermetic registry: whether a repair counts as already directed is
  // judged against the register the caller supplies, never against
  // whatever the live register happens to hold when the test runs (a
  // live director pass registering a CI Preflight red must not be able
  // to fail this test — that registry-dependence failed the director's
  // own test step in production on Dec 31, 2026).
  const result = await directRelease({ env, request: s.request, now, quarantine: [] });
  // CI Preflight is a BLOCKING shared check (owner scrutiny, Dec 30,
  // 2026): with it red, nothing promotes — the build is accepted, all
  // surfaces hold, and the fresh repair is directed holding all four.
  assert.equal(result.status, 'accepted_no_green_surfaces');
  assert.equal(dispatchPosts(s.calls).length, 0);
  const preflight = result.repairs.find(repair => repair.subject.job === 'CI Preflight');
  assert.ok(preflight);
  assert.equal(preflight.state, 'directed');
  assert.equal(preflight.queue, 'PARIS');
  assert.deepEqual([...preflight.surfacesHeld].sort(), ['admin', 'lms', 'marketing', 'store']);
});

test('the release controller carries the held_surfaces input and guards each app job with it', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /held_surfaces:/);
  assert.match(workflow, /held_surfaces: \$\{\{ steps\.gate\.outputs\.held_surfaces \}\}/);
  for (const surface of ['marketing', 'admin', 'lms', 'store']) {
    assert.ok(workflow.includes(`',${surface},'`), `controller guards the ${surface} job on held_surfaces`);
  }
});

// ---------------------------------------------------------------------------
// Register retirement (owner order, Dec 30, 2026: red tests must not
// sit — something automatically audits and fixes them once other code
// is deployed). A standing entry retires exactly when the newest
// judged run proves its job green; the register write that carries
// the retirement is the same single write that registers fresh reds.
const standingEntry = {
  id: 'schema-contract-gate-schema-contract-gate',
  area: 'Schema Contract Gate — Schema Contract Gate',
  job: 'Schema Contract Gate',
  failureSignature: 'Schema Contract Gate',
  since: '2026-12-31T04:21:29.539Z',
  provedRedBy: { runId: 700, sha: older },
  introducedBy: null,
  surfacesHeld: [],
  investigation: { name: 'Release quarantine — per-surface admission (owner ruling, Dec 30, 2026)', ref: 'gate-train/promotion-policy-fix-20261230.md' },
  fix: { state: 'in-motion', detail: 'Registered under per-surface admission.', lastMovementAt: '2026-12-31T04:21:29.539Z' },
  maxAgeHoursWithoutMovement: 24,
};
function withRegister(request, initialEntries) {
  let registry = { version: 1, entries: initialEntries };
  const wrapped = async (url, init = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/contents/scripts/gcp/release-quarantine.json')) {
      if ((init.method ?? 'GET') === 'PUT') {
        const body = JSON.parse(init.body);
        registry = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
        return Response.json({ commit: { sha: 'b'.repeat(40) } });
      }
      return Response.json({ sha: 'register-sha', content: Buffer.from(JSON.stringify(registry)).toString('base64') });
    }
    return request(url, init);
  };
  return { request: wrapped, entries: () => registry.entries };
}

test('register retirement: an entry whose job the judged run proves green is retired in the same write that registers fresh reds', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(600, tip, 'failure')] },
    jobsByRun: { 600: fullJobList({ admin: 'failure', gate: 'failure' }) },
  });
  const reg = withRegister(s.request, [standingEntry]);
  const result = await directRelease({ env, request: reg.request, now, quarantine: [standingEntry] });
  assert.equal(result.status, 'dispatched');
  assert.deepEqual(result.quarantineRetired, [{ id: standingEntry.id, job: 'Schema Contract Gate' }]);
  assert.equal(result.quarantinePersisted, true);
  const ids = reg.entries().map(entry => entry.id);
  assert.equal(ids.includes(standingEntry.id), false);
  assert.ok(ids.some(id => id.startsWith('typescript-admin-')));
});

test('register retirement: an entry whose job is still red in the judged run keeps standing', async () => {
  const lintEntry = {
    ...standingEntry,
    id: 'lint-lint',
    area: 'Lint — Lint',
    job: 'Lint',
    failureSignature: 'Lint',
  };
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(601, tip, 'failure')] },
    jobsByRun: { 601: fullJobList({ lint: 'failure', gate: 'failure' }) },
  });
  const reg = withRegister(s.request, [lintEntry]);
  const result = await directRelease({ env, request: reg.request, now, quarantine: [lintEntry] });
  assert.equal(result.status, 'dispatched');
  assert.deepEqual(result.quarantineRetired, []);
  assert.ok(reg.entries().some(entry => entry.id === lintEntry.id));
});

test('register retirement: a fully green judged build retires every entry it proves green', async () => {
  const s = directorSetup({
    ciBySha: { [tip]: [ciRun(606, tip, 'success')] },
    jobsByRun: { 606: fullJobList({}) },
  });
  const reg = withRegister(s.request, [standingEntry]);
  const result = await directRelease({ env, request: reg.request, now, quarantine: [standingEntry] });
  assert.equal(result.status, 'dispatched');
  assert.deepEqual(result.quarantineRetired, [{ id: standingEntry.id, job: 'Schema Contract Gate' }]);
  assert.equal(reg.entries().some(entry => entry.id === standingEntry.id), false);
});

// ---------------------------------------------------------------------------
// Director self-test hardening (owner ruling, Dec 30, 2026): a single
// failing check in the director's own test step must not silently
// abort the directing pass. The failure is registered as a named red
// in the release quarantine with a PARIS repair directed for it, and
// the pass still evaluates and directs what it safely can.
const selfTestStanding = {
  id: 'auto-release-director-self-test-scripts-gcp-release-director-test-mjs',
  area: 'Auto Release Director — self-test — scripts/gcp/release-director.test.mjs',
  job: 'Auto Release Director — self-test',
  failureSignature: 'scripts/gcp/release-director.test.mjs',
  since: '2026-12-30T00:00:00.000Z',
  provedRedBy: { runId: 777000, sha: older },
  introducedBy: null,
  surfacesHeld: [],
  investigation: { name: 'Release quarantine — director self-test hardening (owner ruling, Dec 30, 2026)', ref: 'gate-train/promotion-policy-fix-20261230.md' },
  fix: { state: 'in-motion', detail: 'standing fixture', lastMovementAt: '2026-12-30T00:00:00.000Z' },
};

test('hardening: a failed director self-test is registered as a named red and directed — the pass still directs', async () => {
  const s = directorSetup({});
  const reg = withRegister(s.request, []);
  const result = await directRelease({
    env: { ...env, DIRECTOR_SELF_TEST_OUTCOME: 'failure', GITHUB_RUN_ID: '777001' },
    request: reg.request, now,
  });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.selfTest.outcome, 'failure');
  assert.equal(result.selfTest.state, 'directed');
  assert.equal(result.selfTest.persisted, true);
  const directive = result.repairs.find(repair => repair.subject.job === 'Auto Release Director — self-test');
  assert.ok(directive);
  assert.equal(directive.queue, 'PARIS');
  assert.equal(directive.state, 'directed');
  assert.deepEqual(directive.surfacesHeld, []);
  const registered = reg.entries().filter(entry => entry.job === 'Auto Release Director — self-test');
  assert.equal(registered.length, 1);
  assert.equal(registered[0].failureSignature, 'scripts/gcp/release-director.test.mjs');
  assert.equal(registered[0].provedRedBy.runId, 777001);
  assert.equal(registered[0].fix.state, 'in-motion');
});

test('hardening: a self-test red already standing in the register is already_directed — never duplicated, never blocking', async () => {
  const s = directorSetup({});
  const reg = withRegister(s.request, [selfTestStanding]);
  const result = await directRelease({
    env: { ...env, DIRECTOR_SELF_TEST_OUTCOME: 'failure', GITHUB_RUN_ID: '777002' },
    request: reg.request, now, quarantine: [selfTestStanding],
  });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.selfTest.state, 'already_directed');
  const directive = result.repairs.find(repair => repair.subject.job === 'Auto Release Director — self-test');
  assert.ok(directive);
  assert.equal(directive.state, 'already_directed');
  assert.equal(reg.entries().filter(entry => entry.job === 'Auto Release Director — self-test').length, 1);
});

test('hardening: a passing self-test leaves no self-test red and changes nothing', async () => {
  const s = directorSetup({});
  const reg = withRegister(s.request, []);
  const result = await directRelease({
    env: { ...env, DIRECTOR_SELF_TEST_OUTCOME: 'success', GITHUB_RUN_ID: '777003' },
    request: reg.request, now,
  });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.selfTest, undefined);
  assert.equal(reg.entries().some(entry => entry.job === 'Auto Release Director — self-test'), false);
});

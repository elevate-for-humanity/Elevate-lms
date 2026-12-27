import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, parseLockMessage, runWatchdog } from './release-train-watchdog.mjs';

const NOW = Date.parse('2026-12-26T22:00:00Z');
const TIP = 'a'.repeat(40);
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const run = (over = {}) => ({
  id: 1, status: 'completed', conclusion: 'success',
  head_sha: TIP, created_at: ago(30), updated_at: ago(5), ...over,
});
const world = (over = {}) => ({
  tip: TIP, lock: null, lockOwnerRun: null,
  releases: [], jobsByRun: new Map(), now: NOW, ...over,
});

test('parses the release lock tag message', () => {
  assert.deepEqual(
    parseLockMessage(`elevate-production-release-lock:v1:${TIP}:52008802951:1`),
    { sha: TIP, runId: 52008802951, runAttempt: 1 },
  );
  assert.equal(parseLockMessage('something else'), null);
});

test('STALE_LOCK: terminal lock reclamation belongs to canonical admission', () => {
  const actions = decide(world({
    lock: { sha: TIP, runId: 7, runAttempt: 1 },
    lockOwnerRun: run({ id: 7, conclusion: 'cancelled' }),
    releases: [run({ id: 9 })],
  }));
  assert.deepEqual(actions.map((a) => a.type), ['observe']);
  assert.equal(actions[0].reason, 'STALE_LOCK_CANONICAL_ADMISSION');
});

test('a lock owned by a live run is never touched', () => {
  const actions = decide(world({
    lock: { sha: TIP, runId: 7, runAttempt: 1 },
    lockOwnerRun: run({ id: 7, status: 'in_progress', conclusion: null }),
    releases: [run({ id: 7, status: 'in_progress', conclusion: null })],
  }));
  assert.equal(actions.some((a) => a.type === 'free-stale-lock'), false);
  assert.equal(actions.some((a) => a.type === 'refire-release'), false);
});

test('the Dec 26 frozen shape: cancellation requested without redispatch', () => {
  const frozen = run({
    id: 52008802951, status: 'queued', conclusion: null,
    created_at: ago(120), updated_at: ago(75),
  });
  const jobs = new Map([[52008802951, [
    { name: 'marketing / Deploy and verify Marketing on Google', status: 'completed', conclusion: 'cancelled', started_at: ago(100) },
    { name: 'marketing / Confirm Marketing release jobs completed', status: 'completed', conclusion: 'failure', started_at: ago(75) },
    { name: 'release-lock-release', status: 'queued', conclusion: null, started_at: null },
  ]]]);
  const actions = decide(world({ releases: [frozen], jobsByRun: jobs }));
  assert.deepEqual(actions.map(a => a.type), ['cancel-run']);
});

test('a cancelled newest release for the tip re-fires once, inside the cooldown only once', () => {
  const cancelled = run({ id: 5, conclusion: 'cancelled', created_at: ago(90) });
  const actions = decide(world({ releases: [cancelled] }));
  assert.equal(actions.filter((a) => a.type === 'refire-release').length, 1);
});

test('FROZEN_LOCK_OWNER: a never-terminal idle owner is cancelled only', () => {
  const corpse = run({
    id: 52008802951, status: 'queued', conclusion: null,
    created_at: ago(180), updated_at: ago(120),
  });
  const jobs = new Map([[52008802951, [
    { name: 'marketing / Deploy and verify Marketing on Google', status: 'completed', conclusion: 'cancelled', started_at: ago(150) },
    { name: 'release-lock-release', status: 'queued', conclusion: null, started_at: null },
  ]]]);
  const actions = decide(world({
    lock: { sha: 'b'.repeat(40), runId: 52008802951, runAttempt: 1 },
    lockOwnerRun: corpse,
    releases: [corpse],
    jobsByRun: jobs,
  }));
  assert.deepEqual(actions.map((a) => a.type), ['cancel-run']);
  assert.ok(actions.every((a) => a.reason === 'FROZEN_LOCK_OWNER'));
});

test('a young in-progress lock owner with a queued job is left alone', () => {
  const live = run({ id: 42, status: 'in_progress', conclusion: null, created_at: ago(20) });
  const jobs = new Map([[42, [
    { name: 'release-lock-release', status: 'queued', conclusion: null, started_at: null },
  ]]]);
  const actions = decide(world({
    lock: { sha: TIP, runId: 42, runAttempt: 1 },
    lockOwnerRun: live,
    releases: [live],
    jobsByRun: jobs,
  }));
  assert.deepEqual(actions, []);
});

test('a healthy in-progress release draws no action', () => {
  const live = run({ id: 6, status: 'in_progress', conclusion: null, created_at: ago(10) });
  const jobs = new Map([[6, [
    { name: 'admin / Build and upload Admin image', status: 'in_progress', conclusion: null, started_at: ago(4) },
  ]]]);
  const actions = decide(world({ releases: [live], jobsByRun: jobs }));
  assert.deepEqual(actions, []);
});

test('a successful release draws no action even with a stray failed confirm job', () => {
  const ok = run({ id: 8, conclusion: 'success' });
  const jobs = new Map([[8, [
    { name: 'marketing / Confirm Marketing release jobs completed', status: 'completed', conclusion: 'failure', started_at: ago(20) },
  ]]]);
  const actions = decide(world({ releases: [ok], jobsByRun: jobs }));
  assert.equal(actions.some((a) => a.type === 'refire-release'), false);
});

test('unreadable lock owner is not treated as terminal', () => {
  const actions = decide(world({ lock: { sha: TIP, runId: 7, runAttempt: 1 },
    releases: [run({ id: 9, conclusion: 'failure' })] }));
  assert.deepEqual(actions.map(a => a.reason), ['LOCK_OWNER_UNVERIFIED']);
});

test('old controller with an active job is not cancelled', () => {
  const live = run({ id: 7, status: 'in_progress', conclusion: null,
    created_at: ago(150), updated_at: ago(90) });
  const jobs = new Map([[7, [{ status: 'queued' }, { status: 'in_progress' }]]]);
  assert.deepEqual(decide(world({ lock: { sha: TIP, runId: 7, runAttempt: 1 },
    lockOwnerRun: live, releases: [live], jobsByRun: jobs })), []);
});

const failedController = run({ id: 17, conclusion: 'failure', created_at: ago(90) });
function fakeGithub({ releases = [failedController], current = TIP } = {}) {
  const mutations = [];
  const github = async (_token, method, path, body) => {
    if (method !== 'GET') { mutations.push({ method, path, body }); return {}; }
    if (path.endsWith('/commits/main')) return { sha: current };
    if (path.includes('/git/ref/tags/')) return null;
    if (path.includes('/actions/workflows/') && path.includes('/runs?')) return { workflow_runs: releases };
    if (path.includes('/jobs?')) return { jobs: [] };
    throw Error('Unexpected fake API request: ' + path);
  };
  return { github, mutations };
}

test('same-SHA immutable claim prevents replacement controller dispatch', async () => {
  const { github, mutations } = fakeGithub();
  await runWatchdog({ token: 'test', repo: 'example/repo', now: NOW, github,
    readClaim: async () => ({ runId: 17 }),
    verifyCI: async () => { throw Error('must not check CI for claimed replacement'); } });
  assert.deepEqual(mutations, []);
});

test('unclaimed failed controller is not redispatched before exact-SHA CI', async () => {
  const { github, mutations } = fakeGithub();
  await runWatchdog({ token: 'test', repo: 'example/repo', now: NOW, github,
    readClaim: async () => null, verifyCI: async () => ({ status: 'pending' }) });
  assert.deepEqual(mutations, []);
});

test('unclaimed terminal controller can refire after exact CI and ownership checks', async () => {
  const { github, mutations } = fakeGithub();
  await runWatchdog({ token: 'test', repo: 'example/repo', now: NOW, github,
    readClaim: async () => null, verifyCI: async () => ({ status: 'verified', sha: TIP }) });
  assert.equal(mutations.length, 1);
  assert.equal(mutations[0].method, 'POST');
  assert.equal(mutations[0].body.inputs.requested_sha, TIP);
});

test('a competing active controller prevents replacement', async () => {
  const { github, mutations } = fakeGithub({ releases: [failedController,
    run({ id: 18, head_sha: 'b'.repeat(40), status: 'in_progress', conclusion: null })] });
  await runWatchdog({ token: 'test', repo: 'example/repo', now: NOW, github,
    readClaim: async () => null, verifyCI: async () => ({ status: 'verified', sha: TIP }) });
  assert.deepEqual(mutations, []);
});

test('Dec 27 regression: a progressing lock owner with a cancelled job is NEVER cancelled', () => {
  // Release 52150598793 at the 19:13:28Z watchdog scan: 60 minutes old,
  // one acceptance job cancelled (19:07:25Z), one Confirm job failed
  // (19:10:53Z) — but the Admin deploy had completed at 19:12:17Z, an
  // acceptance job completed at 19:13:06Z, and the Store image build
  // was in flight. The old trigger read age + cancelled job as a
  // corpse and cancelled the run mid-flight, amputating the Store leg.
  const owner = run({
    id: 52150598793, status: 'in_progress', conclusion: null,
    created_at: ago(60), updated_at: ago(0.4),
  });
  const jobs = new Map([[52150598793, [
    { name: 'marketing-acceptance / Public HVAC playback (iphone-webkit)', status: 'completed', conclusion: 'cancelled', started_at: ago(21), completed_at: ago(6) },
    { name: 'lms / Confirm LMS release jobs completed', status: 'completed', conclusion: 'failure', started_at: ago(3), completed_at: ago(2.6) },
    { name: 'admin / acceptance / Full portal authenticated persistence', status: 'completed', conclusion: 'failure', started_at: ago(1), completed_at: ago(0.4) },
    { name: 'store / Build and upload Store image', status: 'in_progress', conclusion: null, started_at: ago(17), completed_at: null },
    { name: 'release-lock-release', status: 'queued', conclusion: null, started_at: null, completed_at: null },
  ]]]);
  const actions = decide(world({
    lock: { sha: TIP, runId: 52150598793, runAttempt: 1 },
    lockOwnerRun: owner,
    releases: [owner],
    jobsByRun: jobs,
  }));
  assert.deepEqual(actions, []);
});

test('a failed Confirm on a still-deploying run draws no action until the run goes silent', () => {
  const live = run({
    id: 77, status: 'in_progress', conclusion: null,
    created_at: ago(90), updated_at: ago(2),
  });
  const liveJobs = new Map([[77, [
    { name: 'lms / Confirm LMS release jobs completed', status: 'completed', conclusion: 'failure', started_at: ago(4), completed_at: ago(2) },
    { name: 'store / Build and upload Store image', status: 'in_progress', conclusion: null, started_at: ago(10), completed_at: null },
  ]]]);
  assert.deepEqual(decide(world({ releases: [live], jobsByRun: liveJobs })), []);

  const silent = run({
    id: 77, status: 'in_progress', conclusion: null,
    created_at: ago(90), updated_at: ago(75),
  });
  const silentJobs = new Map([[77, [
    { name: 'lms / Confirm LMS release jobs completed', status: 'completed', conclusion: 'failure', started_at: ago(80), completed_at: ago(75) },
    { name: 'store / Build and upload Store image', status: 'completed', conclusion: 'cancelled', started_at: ago(85), completed_at: ago(76) },
  ]]]);
  const actions = decide(world({ releases: [silent], jobsByRun: silentJobs }));
  assert.deepEqual(actions.map(a => a.type), ['cancel-run']);
});


test('recent job completion prevents cancellation despite a stale run timestamp', () => {
  const owner = run({ id: 7, status: 'queued', conclusion: null, created_at: ago(150), updated_at: ago(90) });
  const jobs = new Map([[7, [{ status: 'completed', conclusion: 'cancelled', completed_at: ago(2) }, { status: 'queued' }]]]);
  assert.deepEqual(decide(world({ lock: { sha: TIP, runId: 7, runAttempt: 1 }, lockOwnerRun: owner, releases: [owner], jobsByRun: jobs })), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, parseLockMessage } from './release-train-watchdog.mjs';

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

test('STALE_LOCK: a lock whose owner run is terminal is freed', () => {
  const actions = decide(world({
    lock: { sha: TIP, runId: 7, runAttempt: 1 },
    lockOwnerRun: run({ id: 7, conclusion: 'cancelled' }),
    releases: [run({ id: 9 })],
  }));
  assert.deepEqual(actions.map((a) => a.type), ['free-stale-lock']);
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

test('the Dec 26 frozen shape: cancelled deploy job + queued lock job on a never-terminal run re-fires', () => {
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
  assert.equal(actions.some((a) => a.type === 'refire-release' && a.reason === 'CONFIRM_WITHOUT_DEPLOY'), true);
});

test('a cancelled newest release for the tip re-fires once, inside the cooldown only once', () => {
  const cancelled = run({ id: 5, conclusion: 'cancelled', created_at: ago(90) });
  const actions = decide(world({ releases: [cancelled] }));
  assert.equal(actions.filter((a) => a.type === 'refire-release').length, 1);
});

test('FROZEN_LOCK_OWNER: a never-terminal lock owner with a cancelled job is cancelled, freed and re-fired', () => {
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
  assert.deepEqual(actions.map((a) => a.type), ['cancel-run', 'free-stale-lock', 'refire-release']);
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

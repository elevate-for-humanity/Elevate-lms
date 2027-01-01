import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, QUEUE_STALE_MS, EXCLUDED_WORKFLOW_PATHS } from './runner-queue-watchdog.mjs';

const NOW = Date.parse('2026-12-29T20:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const run = (over = {}) => ({
  id: 1, status: 'queued', path: '.github/workflows/paris-code-repair.yml',
  created_at: ago(180), ...over,
});
const world = (over = {}) => ({ runs: [], jobsByRun: new Map(), now: NOW, ...over });

test('the Dec 29 shape: a 3-hour queued run with only a queued job is cancelled', () => {
  const actions = decide(world({
    runs: [run({ id: 52568548089 })],
    jobsByRun: new Map([[52568548089, [{ status: 'queued' }]]]),
  }));
  assert.deepEqual(actions.map((a) => a.type), ['cancel-stale-queued']);
  assert.equal(actions[0].reason, 'STALE_QUEUED');
});

test('a young queued run is only observed', () => {
  const actions = decide(world({
    runs: [run({ created_at: ago(10) })],
    jobsByRun: new Map([[1, [{ status: 'queued' }]]]),
  }));
  assert.deepEqual(actions.map((a) => a.reason), ['QUEUE_YOUNG']);
});

test('a run with a job in progress is never cancelled, however old', () => {
  const actions = decide(world({
    runs: [run()],
    jobsByRun: new Map([[1, [{ status: 'queued' }, { status: 'in_progress' }]]]),
  }));
  assert.deepEqual(actions.map((a) => a.reason), ['JOB_IN_PROGRESS']);
});

test('the release controller and this watchdog are excluded by construction', () => {
  for (const path of EXCLUDED_WORKFLOW_PATHS) {
    const actions = decide(world({
      runs: [run({ path })],
      jobsByRun: new Map([[1, [{ status: 'queued' }]]]),
    }));
    assert.deepEqual(actions.map((a) => a.reason), ['EXCLUDED_WORKFLOW']);
  }
});

test('no job evidence means no action (fail closed)', () => {
  const actions = decide(world({ runs: [run()], jobsByRun: new Map() }));
  assert.deepEqual(actions.map((a) => a.reason), ['JOBS_UNREAD']);
});

test('non-queued runs are ignored and the stale bound is one hour', () => {
  assert.equal(QUEUE_STALE_MS, 60 * 60_000);
  const actions = decide(world({
    runs: [run({ status: 'in_progress' })],
    jobsByRun: new Map([[1, [{ status: 'in_progress' }]]]),
  }));
  assert.deepEqual(actions, []);
});

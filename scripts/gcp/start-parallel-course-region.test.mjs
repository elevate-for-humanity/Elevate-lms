import { deepEqual, equal, match } from 'node:assert/strict';
import test from 'node:test';
import { selectParallelClaims, standardWorkerQueueFilter } from './start-parallel-course-region.mjs';

const startedAt = Date.parse('2026-12-02T21:34:28Z');
const now = startedAt + 5_000;
const time = (offset) => new Date(startedAt + offset).toISOString();
const claim = (id, owner) => ({
  id, lease_owner: owner, status: 'running', heartbeat_at: time(1000), lease_expires_at: time(60000),
});

test('admission reads only due, explicitly unpaused standard work outside active Autopilot pools', () => {
  const filter = standardWorkerQueueFilter(new Date(startedAt));
  match(filter.select, /ultimate_course_builds!inner\(courses!inner\(status\),active_pool:ultimate_autopilot_pools\(\)\)/);
  equal(filter.available_at, `lte.${time(0)}`);
  equal(filter['payload->autopilot'], 'is.null');
  equal(filter['ultimate_course_builds.profile->>ownerPaused'], 'eq.false');
  equal(filter['ultimate_course_builds.courses.status'], 'neq.archived');
  equal(filter['ultimate_course_builds.status'], 'not.in.(archived,published,cancelled,canceled)');
  equal(filter.external_execution_id, 'is.null');
  equal(filter['ultimate_course_builds.active_pool.state'], 'eq.active');
  equal(filter['ultimate_course_builds.active_pool'], 'is.null');
});

test('accepts distinct active leases owned by this regional execution regardless of queue order', () => {
  const rows = [claim('later-queue-row', 'regional-current-two'), claim('another-row', 'regional-current-one')];
  deepEqual(selectParallelClaims(rows, 'regional-current', startedAt, now), ['later-queue-row', 'another-row']);
});

test('rejects unrelated, stale, expired, completed and duplicate claims', () => {
  const first = claim('first', 'regional-current-one');
  const rows = [
    claim('unrelated', 'regional-previous-one'),
    claim('prefix-collision', 'regional-currently-one'),
    { ...claim('stale', 'regional-current-two'), heartbeat_at: time(-1) },
    { ...claim('expired', 'regional-current-two'), lease_expires_at: time(5000) },
    { ...claim('completed', 'regional-current-two'), status: 'completed' },
    first, claim('duplicate-worker', 'regional-current-one'), claim('first', 'regional-current-two'),
  ];
  deepEqual(selectParallelClaims(rows, 'regional-current', startedAt, now), ['first']);
});

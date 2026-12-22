import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPAIR_PHASE_MAX_ATTEMPTS,
  canReclaimStaleLease,
  classifyRepairPhaseFailure,
  deadLetterValues,
  leaseIsStale,
  leaseValues,
  repairPhaseIdempotencyKey,
  requeueValues,
  resumeCheckpoint,
  shouldDeadLetter,
  uncertainWriteAlreadyRecorded,
} from '../../lib/ai/runtime/repair-phase-queue.mjs';

test('502/503/504 gateway failures are resumable on the same repair id', () => {
  for (const status of [502, 503, 504]) {
    assert.equal(classifyRepairPhaseFailure({ status }).resumable, true);
    assert.equal(classifyRepairPhaseFailure(Error(`HTTP ${status}`)).resumable, true);
  }
  assert.equal(classifyRepairPhaseFailure({ status: 401 }).resumable, false);
  assert.equal(classifyRepairPhaseFailure(Error('PARIS_GITHUB_HTTP_401')).resumable, false);
});

test('resume continues from the last saved checkpoint', () => {
  const repair = {
    candidate: {
      checkpoint: {
        nextTurn: 7,
        headSha: 'a'.repeat(40),
        changedFiles: ['lib/example.ts'],
        commits: ['b'.repeat(40)],
      },
    },
  };
  assert.deepEqual(resumeCheckpoint(repair), {
    nextTurn: 7,
    headSha: 'a'.repeat(40),
    changedFiles: ['lib/example.ts'],
    commits: ['b'.repeat(40)],
  });
  assert.equal(resumeCheckpoint({ candidate: null }), null);
});

test('an uncertain write already recorded in the checkpoint is not repeated', () => {
  const repair = {
    candidate: {
      checkpoint: {
        changedFiles: ['lib/example.ts'],
        commits: ['c'.repeat(40)],
      },
    },
  };
  assert.equal(uncertainWriteAlreadyRecorded(repair, 'lib/example.ts'), true);
  assert.equal(uncertainWriteAlreadyRecorded(repair, { commitSha: 'c'.repeat(40) }), true);
  assert.equal(uncertainWriteAlreadyRecorded(repair, 'lib/other.ts'), false);
  assert.equal(uncertainWriteAlreadyRecorded({ candidate: null }, 'lib/example.ts'), false);
});

test('a stale lease is reclaimable and a live lease is not', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const stale = { status: 'leased', lease_expires_at: '2026-12-20T11:59:00Z', attempt_count: 1, max_attempts: 5 };
  const live = { ...stale, lease_expires_at: '2026-12-20T12:01:00Z' };
  assert.equal(leaseIsStale(stale, now), true);
  assert.equal(canReclaimStaleLease(stale, now), true);
  assert.equal(leaseIsStale(live, now), false);
  assert.equal(canReclaimStaleLease(live, now), false);
  const leased = leaseValues({ lease_count: 2 }, 'worker-1', now, 60_000);
  assert.equal(leased.status, 'leased');
  assert.equal(leased.lease_owner, 'worker-1');
  assert.equal(leased.lease_count, 3);
  assert.equal(leased.lease_expires_at, '2026-12-20T12:01:00.000Z');
});

test('an exhausted repair lands in dead letter', () => {
  const exhausted = { attempt_count: REPAIR_PHASE_MAX_ATTEMPTS, max_attempts: REPAIR_PHASE_MAX_ATTEMPTS };
  assert.equal(shouldDeadLetter(exhausted), true);
  assert.equal(shouldDeadLetter({ attempt_count: 1, max_attempts: 5 }), false);
  const values = deadLetterValues(exhausted, Error('HTTP 502'), Date.parse('2026-12-20T12:00:00Z'));
  assert.equal(values.status, 'dead_letter');
  assert.equal(values.dead_lettered_at, '2026-12-20T12:00:00.000Z');
  assert.equal(values.lease_owner, null);
  assert.match(values.last_error, /HTTP 502/);
});

test('idempotency keys are stable per repair, phase and run', () => {
  assert.equal(
    repairPhaseIdempotencyKey('repair-1', 'prepare', 7),
    'paris-repair:repair-1:prepare:7',
  );
  assert.equal(
    repairPhaseIdempotencyKey('repair-1', 'prepare', 7),
    repairPhaseIdempotencyKey('repair-1', 'prepare', 7),
  );
  assert.notEqual(
    repairPhaseIdempotencyKey('repair-1', 'prepare', 7),
    repairPhaseIdempotencyKey('repair-1', 'prepare', 8),
  );
  assert.throws(() => repairPhaseIdempotencyKey('repair-1', 'unknown', 7), /REPAIR_PHASE_INVALID/);
});

test('a resumable failure requeues without clearing the checkpoint', () => {
  const values = requeueValues({ checkpoint: { nextTurn: 4 } }, Error('HTTP 503'), Date.parse('2026-12-20T12:00:00Z'));
  assert.equal(values.status, 'queued');
  assert.equal(values.lease_owner, null);
  assert.equal(values.last_error, 'HTTP 503');
  assert.equal(values.checkpoint, undefined);
});

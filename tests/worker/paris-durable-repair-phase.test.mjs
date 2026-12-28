import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPAIR_PHASE_MAX_ATTEMPTS,
  canReclaimStaleLease,
  classifyRepairPhaseFailure,
  deadLetterValues,
  leaseIsStale,
  leaseValues,
  repairClaimableByRun,
  repairDispatchRefusal,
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

test('branch and App permission failures retain their actionable codes', () => {
  for (const code of ['GITHUB_APP_403_BRANCH', 'GITHUB_APP_WRITE_PERMISSIONS_REQUIRED', 'GITHUB_APP_WORKFLOWS_PERMISSION_REQUIRED']) {
    for (const prefix of ['', 'PARIS_PATCH_FAILED: ']) {
      const result = classifyRepairPhaseFailure(Error(`${prefix}${code}: write authorization refused`));
      assert.equal(result.errorCode, code);
      assert.equal(result.resumable, false);
    }
  }
});

test('active-set unique violations classify by name, never as a raw SQLSTATE (bounded parallelism)', () => {
  // The Dec 24, 2026 proof dispatch died on exactly this shape and the
  // workflow received the bare code '23505' at HTTP 502.
  assert.deepEqual(
    classifyRepairPhaseFailure({code: '23505', message: 'duplicate key value violates unique constraint "paris_code_repairs_one_active_per_source"'}),
    {resumable: false, status: 409, errorCode: 'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED'});
  // The retired global index is still named during a mixed rollout.
  assert.deepEqual(
    classifyRepairPhaseFailure({code: '23505', message: 'duplicate key value violates unique constraint "paris_code_repairs_one_active"'}),
    {resumable: false, status: 409, errorCode: 'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED'});
  // An unrelated unique violation is NOT reclassified: it keeps the
  // pre-existing passthrough so other constraints are diagnosed as-is.
  assert.equal(
    classifyRepairPhaseFailure({code: '23505', message: 'duplicate key value violates unique constraint "paris_code_repairs_pkey"'}).errorCode,
    '23505');
});

test('at capacity is a resumable waiting state under its named code', () => {
  assert.deepEqual(classifyRepairPhaseFailure(Error('PARIS_REPAIR_AT_CAPACITY')),
    {resumable: true, status: 503, errorCode: 'PARIS_REPAIR_AT_CAPACITY'});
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

test('a known machinery failure keeps its own code instead of the generic bucket', () => {
  // The incident: a phase job driven after its workflow run ended failed
  // with REPAIR_WORKFLOW_AUTHORITY_REQUIRED in last_error while its
  // recorded error_code was the generic PARIS_REPAIR_PHASE_FAILED, so the
  // next dispatch could only report the generic code.
  const failure = classifyRepairPhaseFailure(Error('REPAIR_WORKFLOW_AUTHORITY_REQUIRED'));
  assert.equal(failure.errorCode, 'REPAIR_WORKFLOW_AUTHORITY_REQUIRED');
  assert.equal(failure.resumable, false);
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION')).errorCode,
    'PARIS_PLANNER_REPEATED_INSPECTION',
  );
  assert.equal(
    classifyRepairPhaseFailure({ message: 'PARIS_STALE_EXECUTION', code: 'P0001' }).errorCode,
    'PARIS_STALE_EXECUTION',
  );
  assert.equal(
    classifyRepairPhaseFailure(Error('REPAIR_ALREADY_CLAIMED')).errorCode,
    'REPAIR_ALREADY_CLAIMED',
  );
});

test('free text and unknown codes still fall into the generic bucket', () => {
  assert.equal(
    classifyRepairPhaseFailure(Error('some private provider detail')).errorCode,
    'PARIS_REPAIR_PHASE_FAILED',
  );
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_SOMETHING_UNLISTED')).errorCode,
    'PARIS_REPAIR_PHASE_FAILED',
  );
  // A carried database code keeps the pre-existing passthrough.
  assert.equal(classifyRepairPhaseFailure({ code: '23505', message: 'duplicate key' }).errorCode, '23505');
});

test('dispatch refusal names a blocked row and its recorded reason', () => {
  const blocked = { status: 'blocked', workflow_run_id: null, error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED' };
  assert.deepEqual(repairDispatchRefusal(blocked, 'prepare', 51681851186), {
    errorCode: 'PARIS_REPAIR_NOT_DISPATCHABLE',
    repairStatus: 'blocked',
    repairErrorCode: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED',
  });
  assert.equal(repairClaimableByRun(blocked, 'prepare', 51681851186), false);
});

test('dispatch refusal follows the handlers claim predicates', () => {
  // prepare: a dispatched, unbound row is claimable by any fresh run.
  assert.equal(repairDispatchRefusal({ status: 'dispatched', workflow_run_id: null, error_code: null }, 'prepare', 7), null);
  // prepare: a patching row is claimable only by the run bound to it.
  assert.equal(repairDispatchRefusal({ status: 'patching', workflow_run_id: 7, error_code: null }, 'prepare', 7), null);
  assert.equal(
    repairDispatchRefusal({ status: 'patching', workflow_run_id: 8, error_code: null }, 'prepare', 7)?.errorCode,
    'PARIS_REPAIR_NOT_DISPATCHABLE',
  );
  // publish: only a validating row bound to this run.
  assert.equal(repairDispatchRefusal({ status: 'validating', workflow_run_id: 7, error_code: null }, 'publish', 7), null);
  assert.equal(
    repairDispatchRefusal({ status: 'validating', workflow_run_id: 7, error_code: null }, 'prepare', 7)?.repairStatus,
    'validating',
  );
  // prepare: a queued row is admissible — prepareParisRepair admits it
  // through the monitor's guarded dispatch transition, so no refusal.
  // (Run 51683679479's repair sat queued and died on PARIS_LEASE_REQUIRED
  // before this path existed.)
  assert.equal(
    repairDispatchRefusal({ status: 'queued', workflow_run_id: null, error_code: null }, 'prepare', 7),
    null,
  );
  assert.equal(repairClaimableByRun({ status: 'queued', workflow_run_id: null }, 'prepare', 7), true);
  // publish never admits a queued row.
  assert.equal(
    repairDispatchRefusal({ status: 'queued', workflow_run_id: null, error_code: null }, 'publish', 7)?.repairStatus,
    'queued',
  );
});

test('dispatch refusal is bounded: unknown states and free text never pass', () => {
  assert.deepEqual(repairDispatchRefusal(null, 'prepare', 7), {
    errorCode: 'PARIS_REPAIR_NOT_DISPATCHABLE',
    repairStatus: null,
    repairErrorCode: null,
  });
  assert.deepEqual(
    repairDispatchRefusal({ status: 'blocked', workflow_run_id: null, error_code: 'free text with spaces' }, 'prepare', 7),
    { errorCode: 'PARIS_REPAIR_NOT_DISPATCHABLE', repairStatus: 'blocked', repairErrorCode: null },
  );
});

test('continuation and transport failures keep their codes on the phase job', () => {
  const closed = classifyRepairPhaseFailure(Error('PARIS_INFERENCE_CONTINUATION_CLOSED'));
  assert.equal(closed.errorCode, 'PARIS_INFERENCE_CONTINUATION_CLOSED');
  assert.equal(closed.resumable, false);
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY')).errorCode,
    'OWNED_MODEL_NOT_READY',
  );
  const notFound = classifyRepairPhaseFailure(Error('PARIS_GITHUB_HTTP_404'));
  assert.equal(notFound.errorCode, 'PARIS_GITHUB_HTTP_404');
  assert.equal(notFound.resumable, false);
  const unavailable = classifyRepairPhaseFailure(Error('PARIS_GITHUB_HTTP_503'));
  assert.equal(unavailable.errorCode, 'PARIS_GITHUB_HTTP_503');
  assert.equal(unavailable.resumable, true);
});

test('lease and admission refusals keep their codes on the phase job', () => {
  // The exact failure recorded on run 51683679479's phase job: the row
  // lease refusal must surface as itself, not the generic bucket.
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_LEASE_REQUIRED')).errorCode,
    'PARIS_LEASE_REQUIRED',
  );
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED')).errorCode,
    'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED',
  );
  assert.equal(
    classifyRepairPhaseFailure(Error('PARIS_REPAIR_REPLAY_FORBIDDEN')).errorCode,
    'PARIS_REPAIR_REPLAY_FORBIDDEN',
  );
});

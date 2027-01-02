import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchOrder, classifyBlockedRepair, planBlockedRepairDispositions, applyBlockedRepairDispositions,
  patchFailureDetail, BACKLOG_REQUEUE_RETRY_REASON, REQUEUE_FIXED_RETRY_REASON,
  automaticBacklogDispositionAuthorization, isBacklogDispositionApplyAuthorization,
  BACKLOG_DISPOSITION_APPLY_POLICY, backlogDispositionRecord, parisRepairAutoAdvanceGate,
  archiveCandidateSettle} from './repair-backlog-disposition.mjs';

const row = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  actor_id: 'owner', status: 'blocked', error_code: null, attempt_count: 1, attempt_history: [],
  candidate: null, release_sha: null, source_job_id: null, verification: {},
  ledger_revision: 0, updated_at: '2026-12-05T00:00:00.000Z',
  ...overrides,
});
const zeroWrite = {kind: 'planner-checkpoint', checkpoint: {
  writes: 0, commits: [], changedFiles: [], headSha: 'b'.repeat(40), baseSha: 'b'.repeat(40), complete: false}};

test('error-code normalisation covers both recorded spellings', () => {
  assert.equal(patchFailureDetail('PARIS_PATCH_FAILED: TIME_BUDGET'), 'TIME_BUDGET');
  assert.equal(patchFailureDetail('PARIS_PATCH_FAILED/TIME_BUDGET'), 'TIME_BUDGET');
  assert.equal(patchFailureDetail('PARIS_PATCH_FAILED/no verifiable change'), 'no verifiable change');
  assert.equal(patchFailureDetail('SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'), null);
  assert.equal(patchFailureDetail(null), null);
});

test('repeated inspection belongs to dedicated recovery; a consumed recovery re-enters as a fresh generation', () => {
  const error_code = 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION';
  const decision = classifyBlockedRepair(row({error_code}));
  assert.equal(decision.disposition, 'manual_review');
  assert.equal(decision.reasonCode, 'PATCH_FAILURE_REPEATED_INSPECTION');
  const attempt_history = [{error: error_code, retryReason: 'planner-inspection-fix'}];
  const again = classifyBlockedRepair(row({error_code, attempt_history}));
  assert.equal(again.disposition, 'requeue_eligible');
  assert.equal(again.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

const superseded = (overrides = {}) => row({
  error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED',
  goal: `Diagnose and correct failed production release 42 at exact main commit ${'a'.repeat(40)}. Workflow: .github/workflows/ci.yml.`,
  verification: {queuedWorkflowEvidence: {
    sourceRunId: 42, currentRunId: 57, currentMainSha: 'b'.repeat(40),
    state: 'superseded-current-success', currentConclusion: 'success', verified: false, ...overrides,
  }},
});

test('archive candidate settle carries the successor evidence and fires only on complete evidence', () => {
  const settle = archiveCandidateSettle(superseded());
  assert.equal(settle.errorCode, 'SOURCE_SUPERSEDED_ARCHIVE_CANDIDATE');
  assert.deepEqual(settle.evidence, {sourceRunId: 42, successorRunId: 57, successorSha: 'b'.repeat(40), checkedMainSha: 'b'.repeat(40)});
  assert.equal(archiveCandidateSettle(superseded({state: 'superseded-current-failure', currentConclusion: 'failure'})), null);
  assert.equal(archiveCandidateSettle(superseded({state: 'superseded-no-current-execution'})), null);
  assert.equal(archiveCandidateSettle({status: 'queued', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}), null);
});

test('archive review requires a distinct successful replacement and preserves its identity', () => {
  const d = classifyBlockedRepair(superseded());
  assert.equal(d.disposition, 'archive_candidate');
  assert.match(d.reason, /archive guard/);
  const recorded = backlogDispositionRecord(superseded(), '2026-12-13');
  assert.equal(recorded.successorRunId, 57);
  const changed = superseded({currentRunId: 58});
  changed.verification.backlogDisposition = recorded;
  assert.equal(planBlockedRepairDispositions([changed]).decisions[0].action, 'apply');
});

test('a missing, failed, unrelated or contradictory successor stays under review', () => {
  for (const override of [
    {state: 'superseded-no-current-execution'}, {state: 'superseded-current-failure'},
    {currentConclusion: 'failure'}, {currentRunId: 42}, {currentRunId: null},
    {sourceRunId: 43}, {currentMainSha: 'invalid'}, {verified: true},
  ]) {
    assert.equal(classifyBlockedRepair(superseded(override)).disposition, 'manual_review');
  }
});

test('manual review records the failed run or the checked revision and refreshes on change', () => {
  for (const [evidence, change, reason] of [
    [{state: 'superseded-current-failure', currentConclusion: 'failure'},
      {currentRunId: 58}, 'SOURCE_SUCCESSOR_FAILED'],
    [{state: 'superseded-no-current-execution', currentRunId: undefined, currentConclusion: undefined},
      {currentMainSha: 'c'.repeat(40)}, 'SOURCE_SUCCESSOR_MISSING'],
  ]) {
    const original = superseded(evidence);
    const record = backlogDispositionRecord(original, '2026-12-14');
    assert.equal(record.disposition, 'manual_review');
    assert.equal(record.reasonCode, reason);
    assert.equal(record.sourceRunId, 42);
    assert.equal(record.checkedMainSha, 'b'.repeat(40));
    assert.equal(record.successorRunId, original.verification.queuedWorkflowEvidence.currentRunId);
    original.verification.backlogDisposition = record;
    assert.equal(planBlockedRepairDispositions([original]).decisions[0].action, 'none');
    Object.assign(original.verification.queuedWorkflowEvidence, change);
    assert.equal(planBlockedRepairDispositions([original]).decisions[0].action, 'apply');
  }
});

test('a contradictory failure or absence cannot become a manual review receipt', () => {
  for (const evidence of [
    {state: 'superseded-current-failure'},
    {state: 'superseded-current-failure', currentConclusion: 'failure', sourceRunId: 43},
    {state: 'superseded-no-current-execution'},
  ]) {
    assert.equal(classifyBlockedRepair(superseded(evidence)).reasonCode, 'SOURCE_SUCCESSOR_RECEIPT_REQUIRED');
  }
});

test('specific blockers require review without consuming a new attempt', () => {
  for (const error_code of ['PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED',
    'ORIGINAL_RELEASE_OWNER_UNVERIFIED', 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE']) {
    const decision = classifyBlockedRepair(row({error_code}));
    assert.equal(decision.disposition, 'manual_review');
    assert.notEqual(decision.family, 'unknown');
  }
});

test('TIME_BUDGET -> requeue-eligible under the current fixed planner', () => {
  const d = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_TIME_BUDGET_PRE_FIX_PLANNER');
});

test('no verifiable change -> requeue-eligible (slash spelling from the live report)', () => {
  const d = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED/no verifiable change'}));
  assert.equal(d.disposition, 'requeue_eligible');
});

test('PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE -> requeue-eligible under its own reason code, reason suffix included', () => {
  const bare = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE'}));
  assert.equal(bare.disposition, 'requeue_eligible');
  assert.equal(bare.reasonCode, 'PATCH_FAILURE_PLANNER_COMPLETED_WITHOUT_CHANGE');
  // The recorded error carries the planner's stated reason after the
  // code; it classifies as the same failure, not an unknown detail.
  const withReason = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: Inspected the source again: no change is needed.'}));
  assert.equal(withReason.disposition, 'requeue_eligible');
  assert.equal(withReason.reasonCode, 'PATCH_FAILURE_PLANNER_COMPLETED_WITHOUT_CHANGE');
  // A near-miss code is not this family: it lands in the unknown-detail
  // fall-through, which since classifier v7 (Dec 31, 2026) requeues
  // once instead of parking in manual review.
  const nearMiss = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE_EXTRA'}));
  assert.equal(nearMiss.disposition, 'requeue_eligible');
  assert.equal(nearMiss.reasonCode, 'PATCH_FAILURE_UNKNOWN_DETAIL');
});

test('PLANNING_DEADLINE -> requeue only for zero-write / no candidate; writes make it a write-off', () => {
  assert.equal(classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PLANNING_DEADLINE', candidate: zeroWrite})).disposition, 'requeue_eligible');
  assert.equal(classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PLANNING_DEADLINE'})).disposition, 'requeue_eligible');
  const written = {kind: 'planner-checkpoint', checkpoint: {...zeroWrite.checkpoint, writes: 2, changedFiles: ['lib/x.mjs']}};
  const d = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PLANNING_DEADLINE', candidate: written}));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_PLANNING_DEADLINE_WITH_WRITES');
});

test('LOG_READ_404 -> write-off: the diagnostic evidence itself is gone', () => {
  const d = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: LOG_READ_404'}));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_LOG_EVIDENCE_GONE');
});

test('PATCH_OR_VALIDATION_FAILED -> requeue with candidate evidence, fresh generation without it', () => {
  const withCandidate = row({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate: {branch: {sha: 'a'.repeat(40)}}});
  assert.equal(classifyBlockedRepair(withCandidate).disposition, 'requeue_eligible');
  const bare = classifyBlockedRepair(row({error_code: 'PATCH_OR_VALIDATION_FAILED'}));
  assert.equal(bare.disposition, 'requeue_eligible');
  assert.equal(bare.reasonCode, 'VALIDATION_FAILURE_FRESH_GENERATION');
  // The no-evidence write-off survives only for a claim-inadmissible
  // row (here a malformed attempt count), never for a missing
  // candidate alone.
  const inadmissible = classifyBlockedRepair(row({error_code: 'PATCH_OR_VALIDATION_FAILED', attempt_count: -1, attempt_history: []}));
  assert.equal(inadmissible.disposition, 'write_off');
  assert.equal(inadmissible.reasonCode, 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE');
});

test('patch-family guards demote to write-off with named reasons', () => {
  const released = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', release_sha: 'c'.repeat(40)}));
  assert.equal(released.disposition, 'write_off');
  assert.equal(released.reasonCode, 'PATCH_FAILURE_WITH_RELEASE_SHA');
  const replayOff = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', verification: {reconciliation: {replay: false}}}));
  assert.equal(replayOff.reasonCode, 'PATCH_FAILURE_REPLAY_DISABLED');
  // Attempt counts no longer cap dispatch (owner directive, Dec 26,
  // 2026, in canDispatchParisRepairAttempt): the budget write-off now
  // trips only on a MALFORMED count. The previous case here expected
  // the write-off at attempt_count 2, which contradicted that
  // directive and failed against the module as landed.
  const exhausted = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', attempt_count: -1, attempt_history: []}));
  assert.equal(exhausted.reasonCode, 'PATCH_FAILURE_ATTEMPT_BUDGET_EXHAUSTED');
  const again = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
    attempt_history: [{error: 'PARIS_PATCH_FAILED: TIME_BUDGET', retryReason: BACKLOG_REQUEUE_RETRY_REASON}]}));
  assert.equal(again.disposition, 'requeue_eligible');
  assert.equal(again.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

test('the DB requeue function stamp (operator-fixed-error-code) also counts as a consumed recovery', () => {
  // public.requeue_fixed_paris_repairs (migration 20261112190000) appends
  // {error, at, retryReason: 'operator-fixed-error-code'} when it moves a
  // blocked row back to queued. A row it requeued that blocks again with
  // the same error_code has spent its one requeue, exactly as a row this
  // routine requeued (BACKLOG_REQUEUE_RETRY_REASON) has.
  const stamped = {error: 'PARIS_PATCH_FAILED: TIME_BUDGET', at: '2026-12-05T00:00:00.000Z',
    retryReason: REQUEUE_FIXED_RETRY_REASON};
  const again = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
    attempt_history: [stamped]}));
  assert.equal(again.disposition, 'requeue_eligible');
  assert.equal(again.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
  const validation = classifyBlockedRepair(row({error_code: 'PATCH_OR_VALIDATION_FAILED',
    candidate: {branch: {sha: 'a'.repeat(40)}},
    attempt_history: [{...stamped, error: 'PATCH_OR_VALIDATION_FAILED'}]}));
  assert.equal(validation.reasonCode, 'VALIDATION_FAILURE_REQUEUED_FRESH_GENERATION');
  // The guard stays keyed to the same failure: an operator requeue stamp
  // recorded against a DIFFERENT error_code is not this row's requeue.
  const other = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
    attempt_history: [{...stamped, error: 'PARIS_PATCH_FAILED: LOG_READ_404'}]}));
  assert.equal(other.disposition, 'requeue_eligible');
});

test('DEPENDENCY_EVIDENCE (15-class) -> write-off; re-derivation is via source rescan as a NEW repair', () => {
  const d = classifyBlockedRepair(row({error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job-1'}));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.evidenceRederivable, 'via_source_rescan_only__new_repair_not_this_row');
});

test('EVIDENCE_INVALID (2-class) -> write-off; evidence is regenerated only as a new canonical row', () => {
  const d = classifyBlockedRepair(row({error_code: 'SOURCE_WORKFLOW_EVIDENCE_INVALID'}));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.evidenceRederivable, 'via_canonical_goal_regeneration__new_repair_not_this_row');
});

test('DISPATCH_UNCONFIRMED (1-class) -> manual review, never automatic', () => {
  const d = classifyBlockedRepair(row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}));
  assert.equal(d.disposition, 'manual_review');
});

test('unknown or missing error codes requeue once, then write off; non-blocked rows are out of scope (v7 ungated fall-through)', () => {
  // Owner directive, Dec 31, 2026: an unrecognised code is the
  // machinery's own output and is never parked in manual review. One
  // bounded requeue under the current machinery; a second identical
  // failure after that recorded requeue is a write-off.
  const fresh = classifyBlockedRepair(row({error_code: 'SOMETHING_NEW'}));
  assert.equal(fresh.disposition, 'requeue_eligible');
  assert.equal(fresh.reasonCode, 'UNRECOGNISED_ERROR_CODE_REQUEUE');
  assert.equal(classifyBlockedRepair(row({error_code: null})).disposition, 'requeue_eligible');
  const exhausted = classifyBlockedRepair(row({error_code: 'SOMETHING_NEW',
    attempt_history: [{error: 'SOMETHING_NEW', retryReason: 'blocked-redrive', at: '2026-12-31T07:00:00.000Z'}]}));
  assert.equal(exhausted.disposition, 'write_off');
  assert.equal(exhausted.reasonCode, 'UNRECOGNISED_ERROR_CODE_RECOVERY_EXHAUSTED');
  assert.equal(classifyBlockedRepair(row({status: 'verified'})).disposition, 'not_blocked');
});

test('legacy supersession codes without receipts stay under review in the 84-row backlog', () => {
  const rows = [];
  const add = (n, overrides) => { for (let i = 0; i < n; i++) rows.push(row({id: `r-${rows.length}`, ...overrides})); };
  add(33, {error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'});
  add(23, {error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'});
  add(15, {error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job'});
  add(4, {error_code: 'PARIS_PATCH_FAILED/no verifiable change'});
  add(3, {error_code: 'PATCH_OR_VALIDATION_FAILED', candidate: {branch: {sha: 'a'.repeat(40)}}});
  add(2, {error_code: 'PARIS_PATCH_FAILED: PLANNING_DEADLINE', candidate: zeroWrite});
  add(2, {error_code: 'SOURCE_WORKFLOW_EVIDENCE_INVALID'});
  add(1, {error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'});
  add(1, {error_code: 'PARIS_PATCH_FAILED: LOG_READ_404'});
  assert.equal(rows.length, 84);
  const {counts} = planBlockedRepairDispositions(rows, '2026-12-07T00:00:00.000Z');
  assert.deepEqual(counts, {archive_candidate: 0, requeue_eligible: 32, write_off: 18, manual_review: 34, not_blocked: 0});
});

test('historical dispositions never access the database or queue work, even with a write flag', async () => {
  const input = [row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}), row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'})];
  const original = structuredClone(input);
  const db = {from() { throw Error('unexpected historical write'); }};
  for (const options of [undefined, {dryRun: false}, {dryRun: true}]) {
    const report = await applyBlockedRepairDispositions(db, input, options);
    assert.equal(report.counts.requeue_eligible, 1);
    assert.equal(report.counts.manual_review, 1);
    assert.equal(report.applied, 0);
    assert.equal(report.requeued, 0);
    assert.equal(report.dryRun, true);
    assert.deepEqual(input, original);
  }
});

function mockDb({waiting = () => [], active = false, stale = false, updateError = null, role = 'admin', enabled = true} = {}) {
  const calls = {updates: []};
  const db = {
    from(table) {
      const filters = {};
      let patch;
      return {
        select() { return this; },
        in() { return this; },
        order() { return this; },
        gt() { return this; },
        limit() { if (filters.status === 'queued') return {data: waiting()};
          // Bounded parallelism (Dec 24, 2026): `active` now means a
          // FULL house at the default cap — the validated inventory
          // read behind the capacity count needs fully shaped rows.
          if (!active) return {data: [], count: 0};
          return {data: [1, 2, 3].map(i => ({id: `99999999-9999-4999-8999-${String(i).padStart(12, '0')}`,
            status: 'patching', updated_at: '2026-12-12T14:00:00.000Z'})), count: 3}; },
        eq(key, value) { filters[key] = value; return this; },
        update(value) { patch = value; return this; },
        maybeSingle() {
          if (table === 'paris_autopilot_policy') return {data: {enabled, actor_id: 'owner'}};
          if (table === 'profiles') return {data: {role}};
          calls.updates.push({table, patch, filters});
          return {data: (typeof stale === 'function' ? stale(filters.id) : stale) ? null : {id: filters.id, status: patch.status ?? 'blocked',
            ledger_revision: filters.ledger_revision + 1}, error: updateError};
        },
      };
    },
    rpc() { throw Error('A bulk requeue must never be called'); },
  };
  return {db, calls};
}

const NOW = '2026-12-12T15:00:00.000Z';
const auth = () => automaticBacklogDispositionAuthorization({actor: 'owner', now: NOW});
const options = {authorization: auth(), now: NOW, verifyCheckpoint: async c => c.headSha === 'b'.repeat(40)};
const retry = (overrides = {}) => row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
  candidate: {...zeroWrite, checkpoint: {...zeroWrite.checkpoint, branch: 'studio/test'}}, ...overrides});

test('the automatic authorization record has the exact shape the apply path validates', () => {
  const record = auth();
  assert.equal(record.policy, BACKLOG_DISPOSITION_APPLY_POLICY);
  assert.equal(record.approval, 'automatic');
  assert.equal(isBacklogDispositionApplyAuthorization(record), true);
  assert.equal(isBacklogDispositionApplyAuthorization(null), false);
  assert.equal(isBacklogDispositionApplyAuthorization({dryRun: false}), false);
  assert.equal(isBacklogDispositionApplyAuthorization({...record, policy: 'something-else'}), false);
  assert.equal(isBacklogDispositionApplyAuthorization({...record, authorized: false}), false);
  assert.equal(isBacklogDispositionApplyAuthorization({...record, authorizedAt: 'not-a-date'}), false);
});

test('unauthorized apply stays dry-run and never touches the database, whatever flags are passed', async () => {
  const rows = [row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'})];
  const db = {
    from() { throw Error('unexpected database access'); },
    async rpc() { throw Error('unexpected database access'); },
  };
  const badAuthorizations = [
    undefined, null, {dryRun: false}, {authorized: true},
    {...auth(), policy: 'paris-backlog-disposition-v0'},
    {...auth(), approval: 'manual'},
  ];
  for (const authorization of badAuthorizations) {
    const report = await applyBlockedRepairDispositions(db, rows, {authorization, now: NOW});
    assert.equal(report.dryRun, true);
    assert.equal(report.applied, 0);
    assert.equal(report.recorded, 0);
    assert.equal(report.requeued, 0);
    assert.equal(report.authorization, null);
  }
});

test('a shared code cannot revive other rows and recording preserves reconciliation', async () => {
  const rows = [retry({id: 'ok', ledger_revision: 9, verification: {reconciliation: {state: 'kept'}}}),
    retry({id: 'exhausted', attempt_count: 3}), retry({id: 'no', verification: {reconciliation: {replay: false}}}),
    retry({id: 'released', release_sha: 'c'.repeat(40)}), retry({id: 'unknown', error_code: 'PARIS_PATCH_FAILED: NEW'}),
    retry({id: 'superseded', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'})];
  const {db, calls} = mockDb();
  const report = await applyBlockedRepairDispositions(db, rows, options);
  assert.equal(report.recorded, rows.length);
  assert.equal(report.requeued, 1);
  assert.deepEqual(report.requeuedIds, ['ok']);
  assert.deepEqual(report.recordErrors, []);
  const queued = calls.updates.filter(u => u.patch.status === 'queued');
  assert.equal(queued.length, 1);
  const {filters, patch} = queued[0];
  assert.deepEqual(filters, {id: 'ok', actor_id: 'owner', ledger_revision: 9, status: 'blocked', attempt_count: 1});
  assert.equal(patch.verification.reconciliation.state, 'kept');
  assert.equal(patch.verification.backlogDisposition.authorization.authorizedBy, 'owner');
  assert.equal(patch.attempt_history[0].retryReason, BACKLOG_REQUEUE_RETRY_REASON);
  assert.equal(patch.attempt_history[0].error, rows[0].error_code);
  assert.equal('attempt_count' in patch, false);
  assert.equal('candidate' in patch, false);
  assert.equal(classifyBlockedRepair({...rows[0], attempt_history: patch.attempt_history}).disposition, 'requeue_eligible');
});

test('a skipped or failed write cannot count as a recorded decision or a queued retry', async () => {
  for (const failure of [{stale: true}, {updateError: {message: 'write refused'}}]) {
    const {db} = mockDb(failure);
    const result = await applyBlockedRepairDispositions(db, [retry()], options);
    assert.equal(result.recordErrors.length, 1);
    assert.equal(result.requeued, 0);
    assert.equal(result.recorded, 0);
  }
});

test('active work, missing or changed refs, validation patches and absent checkpoint proof stay out of the queue', async () => {
  const active = await applyBlockedRepairDispositions(mockDb({active: true}).db, [retry()], options);
  assert.equal(active.requeueError, 'PARIS_REPAIR_IN_PROGRESS');
  assert.equal(active.requeued, 0);
  const changed = await applyBlockedRepairDispositions(mockDb().db, [retry()], {...options, verifyCheckpoint: async () => false});
  assert.equal(changed.requeued, 0);
  for (const repair of [retry({candidate: null}), retry({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate: {branch: {sha: 'a'.repeat(40)}}})]) {
    assert.equal((await applyBlockedRepairDispositions(mockDb().db, [repair], options)).requeued, 0);
  }
});

test('a recorded decision is idempotent and only a verified monitor can finish a deferred retry', async () => {
  const repair = retry();
  repair.verification.backlogDisposition = backlogDispositionRecord(repair, NOW);
  const {db, calls} = mockDb();
  const recorded = await applyBlockedRepairDispositions(db, [repair], {authorization: auth(), now: NOW});
  assert.equal(recorded.recorded, 0);
  assert.equal(calls.updates.length, 0);
  const result = await applyBlockedRepairDispositions(db, [repair], options);
  assert.equal(result.recorded, 0);
  assert.equal(result.requeued, 1);
  assert.equal(calls.updates.length, 1);
});

test('policy, current admin role, receipt basis and per-row actor are independently checked', async () => {
  assert.equal(isBacklogDispositionApplyAuthorization({...auth(), basis: ''}), false);
  await assert.rejects(applyBlockedRepairDispositions(mockDb({enabled: false}).db, [retry()], options), /POLICY_DISABLED/);
  await assert.rejects(applyBlockedRepairDispositions(mockDb({role: 'student'}).db, [retry()], options), /AUTHORITY_REQUIRED/);
  await assert.rejects(applyBlockedRepairDispositions(mockDb().db, [retry()], {...options,
    authorization: {...auth(), authorizedBy: 'other'}}), /OWNER_MISMATCH/);
  const {db, calls} = mockDb();
  const result = await applyBlockedRepairDispositions(db, [retry({actor_id: 'other'}), retry({ledger_revision: undefined})], options);
  assert.equal(result.recordErrors.length, 2);
  assert.equal(calls.updates.length, 0);
});
test('validation retries respect explicit no-replay, prior retry and full candidate SHA', () => {
  const candidate = {branch: {sha: 'a'.repeat(40)}};
  const base = row({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate});
  assert.equal(classifyBlockedRepair({...base, verification: {reconciliation: {replay: false}}}).reasonCode, 'VALIDATION_FAILURE_REPLAY_DISABLED');
  assert.equal(classifyBlockedRepair({...base, attempt_history: [{error: base.error_code, retryReason: BACKLOG_REQUEUE_RETRY_REASON}]}).reasonCode, 'VALIDATION_FAILURE_REQUEUED_FRESH_GENERATION');
  assert.equal(classifyBlockedRepair({...base, candidate: {branch: {sha: 'not-a-commit'}}}).reasonCode, 'VALIDATION_FAILURE_FRESH_GENERATION');
  assert.equal(classifyBlockedRepair(base).disposition, 'requeue_eligible');
});

// ---------------------------------------------------------------------------
// Dec 12 2026 extensions E1–E6 (row-level triage of the live 98-row
// backlog; shapes below mirror the exported production rows, anonymised
// only in their ids).

test('E2: PARIS_WORKFLOW_LOG_READ_HTTP_404 -> write-off (the settled LOG_READ rule, re-spelled token)', () => {
  // Live row 0653ab75: attempt 1, zero-write checkpoint, empty history.
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_WORKFLOW_LOG_READ_HTTP_404',
    candidate: zeroWrite,
  }));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_LOG_EVIDENCE_GONE');
});

test('E3: a prior same-error recovery retry (any stamp) is a consumed recovery, not a death sentence', () => {
  // Live row 1e2ff83c: attempt 2, identical error already retried under
  // zero-write-planner-v2 and rebased, then blocked again identically.
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION',
    attempt_count: 2,
    attempt_history: [
      {at: '2026-12-09T20:10:34.58+00:00', error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION',
        retryReason: 'zero-write-planner-v2', checkpointHeadSha: 'a'.repeat(40)},
      {at: '2026-12-09T23:15:07.850Z', event: 'prior-workflow-association-retired', runId: 48387048733, attempt: 1},
    ],
    candidate: zeroWrite,
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

test('E3: the requeue function stamp and the disposition stamp are recognised by the same guard', () => {
  for (const retryReason of ['operator-fixed-error-code', BACKLOG_REQUEUE_RETRY_REASON]) {
    const d = classifyBlockedRepair(row({
      error_code: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET',
      attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET', retryReason}],
    }));
    assert.equal(d.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION', retryReason);
    assert.equal(d.disposition, 'requeue_eligible', retryReason);
  }
});

test('E3: history entries without a retryReason, or with a different error, do not demote', () => {
  const noStamp = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET',
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET', at: '2026-12-01T00:00:00.000Z'}],
  }));
  assert.equal(noStamp.disposition, 'requeue_eligible');
  assert.equal(noStamp.reasonCode, 'PATCH_FAILURE_TIME_BUDGET_PRE_FIX_PLANNER');
  const otherError = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET',
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION', retryReason: 'zero-write-planner-v2'}],
  }));
  assert.equal(otherError.disposition, 'requeue_eligible');
  assert.equal(otherError.reasonCode, 'PATCH_FAILURE_TIME_BUDGET_PRE_FIX_PLANNER');
});

test('E5: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE -> preserve an exhausted checkpoint and never queue a fourth attempt', () => {
  // Live row a7e8d23d: attempt 3, source_job_id null; history is a
  // planning-deadline block (recovered) and a strategy-exhausted block
  // (retried); the outage interrupted the current attempt with work
  // preserved in the checkpoint (1 commit, 1 changed file).
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',
    attempt_count: 3, source_job_id: null,
    attempt_history: [
      {at: '2026-12-04T13:57:45.114+00:00', error: 'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED',
        retryReason: 'zero-write-planner-v2', checkpointHeadSha: 'a'.repeat(40)},
      {at: '2026-12-06T08:19:40.870Z', error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED',
        retryReason: 'strategy-exhausted-targeting-v3'},
    ],
    candidate: {kind: 'planner-checkpoint', checkpoint: {
      writes: 1, commits: ['c'.repeat(40)], changedFiles: ['lib/video/process-video-job.ts'],
      headSha: 'c'.repeat(40), baseSha: 'b'.repeat(40), complete: false}},
  }));
  assert.equal(d.disposition, 'manual_review');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_INFERENCE_OUTAGE_CHECKPOINT_REVIEW');
  assert.match(d.reason, /checkpoint/);
});

test('E5: the already-recovered guard still outranks the infrastructure rule', () => {
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',
    attempt_count: 3, source_job_id: null,
    attempt_history: [
      {error: 'PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE', retryReason: 'zero-write-planner-v2'},
    ],
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

test('E1: the message-string no-verifiable-change family -> requeue with its own reason code', () => {
  // Live rows bbaf531e et al.: attempt 1, zero-write checkpoint, empty history.
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.',
    candidate: zeroWrite,
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_WITHOUT_VERIFIABLE_CHANGE_PRE_FIX_PLANNER');
});

test('E4: PARIS_PLANNER_BARRED_EDIT_REPEAT -> requeue under the current planner, ledger carried forward', () => {
  // Live row 8d87db1e: attempt 1, empty history, zero-write checkpoint
  // whose barredEdits ledger records the barred replace.
  const candidate = {kind: 'planner-checkpoint', checkpoint: {
    ...zeroWrite.checkpoint,
    barredEdits: {entries: [{key: 'replace:["lib/video/media-quality-gate.ts"]', path: 'lib/video/media-quality-gate.ts', lines: []}], repeats: 1}}};
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT',
    candidate, source_job_id: '6c7cedda-1e15-49c7-bfb7-b2ac747c2349',
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_BARRED_EDIT_REPEAT_CURRENT_PLANNER');
  assert.match(d.reason, /barredEdits ledger carried forward/);
});

test('E4: a second identical barred-edit block re-enters as a fresh generation via the E3 guard', () => {
  const d = classifyBlockedRepair(row({
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT',
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT', retryReason: 'zero-write-planner-v2'}],
    candidate: zeroWrite,
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
});

test('E6: a raw AbortError message stored as error_code normalises to the transient timeout family', () => {
  // Live row 17440651: attempt 1, zero-write checkpoint, empty history.
  const d = classifyBlockedRepair(row({
    error_code: 'The operation was aborted due to timeout',
    candidate: zeroWrite, source_job_id: '783982f9-78fe-4375-82bd-85c6d154cbcf',
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_REPAIR_TIMEOUT_TRANSIENT');
  // The natively namespaced spelling classifies identically.
  const native = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT', candidate: zeroWrite}));
  assert.equal(native.disposition, 'requeue_eligible');
  assert.equal(native.reasonCode, 'PATCH_FAILURE_REPAIR_TIMEOUT_TRANSIENT');
});

test('E6: unrecognised raw strings take the ungated requeue, never a manual-review park (v7)', () => {
  // E6's normalisation still applies first (raw transport strings are
  // normalised where a namespaced equivalent exists); whatever remains
  // unrecognised lands in the v7 fall-through: requeue once on its
  // merits instead of the pre-v7 fail-closed manual review.
  assert.equal(classifyBlockedRepair(row({error_code: 'The operation was aborted due to a permissions problem'})).disposition, 'requeue_eligible');
  assert.equal(classifyBlockedRepair(row({error_code: 'AbortError'})).disposition, 'requeue_eligible');
  assert.equal(classifyBlockedRepair(row({error_code: 'timeout'})).disposition, 'requeue_eligible');
  assert.equal(classifyBlockedRepair(row({error_code: 'The operation was aborted due to a permissions problem'})).reasonCode, 'UNRECOGNISED_ERROR_CODE_REQUEUE');
});

test('E1-E6: the six live extension rows plan to the expected dispositions together', () => {
  const rows = [
    row({id: 'e2', error_code: 'PARIS_PATCH_FAILED: PARIS_WORKFLOW_LOG_READ_HTTP_404', candidate: zeroWrite}),
    row({id: 'e3', error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION', attempt_count: 2,
      attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION', retryReason: 'zero-write-planner-v2'}],
      candidate: zeroWrite}),
    row({id: 'e5', error_code: 'PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE', attempt_count: 3, source_job_id: null,
      attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED', retryReason: 'zero-write-planner-v2'}]}),
    row({id: 'e1', error_code: 'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.', candidate: zeroWrite}),
    row({id: 'e4', error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT', candidate: zeroWrite}),
    row({id: 'e6', error_code: 'The operation was aborted due to timeout', candidate: zeroWrite}),
  ];
  const {counts} = planBlockedRepairDispositions(rows, '2026-12-12T00:00:00.000Z');
  assert.deepEqual(counts, {archive_candidate: 0, requeue_eligible: 4, write_off: 1, manual_review: 1, not_blocked: 0});
});

test('raw, wrapped and canonical timeout failures share one failure key; a consumed recovery re-enters fresh', () => {
  const raw = 'The operation was aborted due to timeout';
  const codes = [raw, 'PARIS_PATCH_FAILED: ' + raw, 'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT'];
  for (const error_code of codes) {
    const repair = row({error_code, candidate: zeroWrite});
    assert.equal(classifyBlockedRepair(repair).reasonCode, 'PATCH_FAILURE_REPAIR_TIMEOUT_TRANSIENT');
    for (const error of codes) {
      assert.equal(classifyBlockedRepair({...repair, attempt_history: [{error, retryReason: 'operator-fixed-error-code'}]}).reasonCode,
        'PATCH_FAILURE_REQUEUED_FRESH_GENERATION');
    }
  }
});

test('never replay existing patches or malformed checkpoints; unfamiliar failure details requeue once (v7)', () => {
  // Committed or malformed checkpoint work is still never replayed:
  // the caller's checkpoint-review demotion preserves it for review.
  for (const candidate of [{branch: {sha: 'a'.repeat(40)}},
    {kind: 'planner-checkpoint', checkpoint: {...zeroWrite.checkpoint, writes: 1}},
    {kind: 'planner-checkpoint', checkpoint: {...zeroWrite.checkpoint, complete: true}},
    {kind: 'planner-checkpoint', checkpoint: {...zeroWrite.checkpoint, baseSha: '', headSha: ''}}]) {
    assert.equal(classifyBlockedRepair(row({candidate, error_code: 'The operation was aborted due to timeout'})).disposition, 'manual_review');
  }
  // Unfamiliar details with nothing committed take the v7 ungated
  // requeue (bounded by the already-requeued write-off at the family
  // head); the provider-outage detail keeps its named preflight review.
  for (const detail of ['UNKNOWN', 'NOT_TIME_BUDGET', 'PARIS_REPAIR_TIMEOUT_EXTRA']) {
    assert.equal(classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: ' + detail})).disposition, 'requeue_eligible');
  }
  assert.equal(classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'})).disposition, 'manual_review');
});

test('generic backlog cannot borrow a historical credential receipt for an unrelated third attempt', async () => {
  const history = [{retryReason: 'verified-github-app-recovery', error: 'GITHUB_APP_403_BRANCH'}];
  for (const [source_job_id, attempt_history, expected] of [[null, history, 0], ['course', history, 0], [null, [], 0]]) {
    const repair = retry({attempt_count: 2, source_job_id, attempt_history});
    const {db, calls} = mockDb();
    const report = await applyBlockedRepairDispositions(db, [repair], options);
    assert.equal(report.requeued, expected);
    assert.equal(calls.updates.some(u => u.patch.status === 'queued'), false);
    assert.equal(calls.updates.some(u => 'attempt_history' in u.patch), false);
  }
});

test('one monitor invocation can stage only one repair despite a shared failure code', async () => {
  const {db, calls} = mockDb();
  const report = await applyBlockedRepairDispositions(db, [retry({id: 'a'}), retry({id: 'b'})], options);
  assert.deepEqual(report.requeuedIds, ['a']);
  assert.equal(calls.updates[1].patch.status, undefined);
});


test('stale CAS and invalid snapshots leave other rows eligible; uncertain writes stop the batch', async () => {
  const rows = [retry({id:'invalid', ledger_revision:undefined}), retry({id:'stale'}), retry({id:'eligible'})];
  const {db, calls} = mockDb({stale: id => id === 'stale'});
  const result = await applyBlockedRepairDispositions(db, rows, options);
  assert.deepEqual(result.recordErrors.map(e => e.outcome), ['invalid','stale']);
  assert.deepEqual(result.requeuedIds, ['eligible']);
  assert.equal(calls.updates.length, 2);
  const uncertain = mockDb({updateError:{message:'transport failed'}});
  const stopped = await applyBlockedRepairDispositions(uncertain.db, rows.slice(1), options);
  assert.deepEqual(stopped.recordErrors, [{id:'stale',error:'PARIS_BACKLOG_WRITE_UNCERTAIN',outcome:'uncertain'}]);
  assert.equal(uncertain.calls.updates.length, 1);
  assert.equal(stopped.requeued, 0);
});

test('a new incident during branch verification keeps its place ahead of the backlog', async () => {
  const arrivals = [];
  const {db, calls} = mockDb({waiting: () => arrivals});
  const report = await applyBlockedRepairDispositions(db, [retry()], {...options, verifyCheckpoint: async () => {
    arrivals.push({id: 'new'});
    return true;
  }});
  assert.equal(report.queueOccupied, true);
  assert.equal(report.requeued, 0);
  assert.equal(calls.updates.some(u => u.patch.status === 'queued'), false);
  assert.equal(calls.updates.some(u => 'attempt_history' in u.patch), false);
});

test('dispatch gives concurrently queued work priority while preserving order and historical receipts', () => {
  const recovery = {retryReason: BACKLOG_REQUEUE_RETRY_REASON};
  const queue = [{id: 'older', attempt_history: [recovery]}, {id: 'normal'},
    {id: 'retry', attempt_history: [recovery]}, {id: 'new', attempt_history: [recovery, {event: 'later'}]}];
  assert.deepEqual(dispatchOrder(queue).map(r => r.id), ['normal','new','older','retry']);
  assert.equal(queue[0].id, 'older');
});

test('owner-designated priority rows are selected ahead of older queued rows', () => {
  const recovery = {retryReason: BACKLOG_REQUEUE_RETRY_REASON};
  // Rows arrive in created_at order (oldest first), as the tick's queue
  // scan fetches them. The priority row is the NEWEST row present and
  // must still be picked first; FIFO holds inside the priority group,
  // and a priority row also outranks a recovered row.
  const queue = [
    {id: 'oldest'},
    {id: 'recovered', attempt_history: [recovery]},
    {id: 'priority-recovered', priority: true, attempt_history: [recovery]},
    {id: 'middle'},
    {id: 'priority-newest', priority: true},
    {id: 'not-priority', priority: false},
  ];
  assert.deepEqual(dispatchOrder(queue).map(r => r.id),
    ['priority-recovered', 'priority-newest', 'oldest', 'middle', 'not-priority', 'recovered']);
  assert.equal(queue[0].id, 'oldest');
});

test('unpicked aging: a never-dispatched row past the threshold is promoted ahead of regular FIFO', () => {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const agedAt = '2027-01-01T09:00:00.000Z'; // 3h old, never touched
  const youngAt = '2027-01-01T11:30:00.000Z'; // 30m old, never touched
  const queue = [
    {id: 'young', attempt_count: 0, created_at: youngAt},
    {id: 'aged', attempt_count: 0, created_at: agedAt},
    {id: 'priority-young', priority: true, attempt_count: 0, created_at: youngAt},
    {id: 'touched-old', attempt_count: 1, created_at: agedAt},
    {id: 'dispatched-old', attempt_count: 0, dispatched_at: agedAt, created_at: agedAt},
  ];
  // Priority first; the aged unpicked row next; then regular FIFO in
  // arrival order (young before touched-old before dispatched-old).
  // A row with attempts, or one already dispatched once, never
  // age-promotes — it is not unpicked.
  assert.deepEqual(dispatchOrder(queue, now).map(r => r.id),
    ['priority-young', 'aged', 'young', 'touched-old', 'dispatched-old']);
});

test('unpicked aging: rows without a readable created_at keep their plain FIFO place', () => {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const queue = [
    {id: 'no-date', attempt_count: 0},
    {id: 'bad-date', attempt_count: 0, created_at: 'not-a-date'},
    {id: 'aged', attempt_count: 0, created_at: '2027-01-01T08:00:00.000Z'},
  ];
  assert.deepEqual(dispatchOrder(queue, now).map(r => r.id), ['aged', 'no-date', 'bad-date']);
});

test('auto-advance gate: the gated ownership observation never moves automatically (d94c4c8d)', () => {
  // The exact Dec 24, 2026 row shape: evidence-only release-ownership
  // observation resting blocked under the unconfirmed-dispatch code.
  const gated = row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED',
    verification: {unclaimedReleaseObservation: {runId: 49058274996, runAttempt: 1, verified: false}}});
  const gate = parisRepairAutoAdvanceGate(gated);
  assert.equal(gate.gate, 'release-owner-observation');
  assert.equal(gate.disposition, 'manual_review');
  assert.equal(gate.reasonCode, 'RELEASE_OWNERSHIP_REVIEW');
  assert.match(gate.reason, /not executable work/);
  // The observation marker gates the row whatever error it rests under.
  assert.equal(parisRepairAutoAdvanceGate(row({error_code: 'PARIS_PATCH_FAILED: boom',
    verification: {unclaimedReleaseObservation: {runId: 1, verified: false}}})).gate, 'release-owner-observation');
});

test('auto-advance gate: manual_review and archive_candidate rows are gated; free rows are not', () => {
  // Unconfirmed dispatch without the observation marker: still a human
  // decision by design (an upstream dispatch may have been accepted).
  const unconfirmed = parisRepairAutoAdvanceGate(row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}));
  assert.equal(unconfirmed.gate, 'manual-review');
  assert.equal(unconfirmed.disposition, 'manual_review');
  assert.equal(unconfirmed.reasonCode, 'DISPATCH_UNCONFIRMED_MANUAL_REVIEW');
  // A verified superseded row with a successful successor on record is
  // an archive candidate: it stays in the ledger, never re-executes.
  const sha = 'a'.repeat(40);
  const archived = parisRepairAutoAdvanceGate(row({
    error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED',
    goal: `Diagnose and correct failed production release 42 at exact main commit ${sha}. Workflow: .github/workflows/release-approved-google-web.yml. Attempt: 1.`,
    verification: {queuedWorkflowEvidence: {sourceRunId: 42, verified: false, currentMainSha: 'b'.repeat(40),
      state: 'superseded-current-success', currentConclusion: 'success', currentRunId: 43}}}));
  assert.equal(archived.gate, 'archive-candidate');
  assert.equal(archived.disposition, 'archive_candidate');
  // Rows the ordinary paths own are not gated: a requeue-eligible patch
  // failure, a write-off, and any non-blocked row. (Since classifier
  // v7, Dec 31, 2026, an UNRECOGNISED patch-failure detail is
  // requeue_eligible under the ungated fall-through — 'PARIS_PATCH_FAILED:
  // boom' is NOT gated; the gate parks only the named manual_review
  // families and archive candidates.)
  assert.equal(parisRepairAutoAdvanceGate(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'})), null);
  assert.equal(parisRepairAutoAdvanceGate(row({error_code: 'PARIS_PATCH_FAILED: PARIS_WORKFLOW_LOG_READ_HTTP_404'})), null);
  assert.equal(parisRepairAutoAdvanceGate(row({error_code: 'PARIS_PATCH_FAILED: boom'})), null);
  assert.equal(parisRepairAutoAdvanceGate(row({status: 'queued', error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'})), null);
  assert.equal(parisRepairAutoAdvanceGate(null), null);
});

test('auto-advance gate: an owner-designated priority row resting under the dispatch-unconfirmed code is NOT gated (dc1106dd)', () => {
  // The owner's designation on the row is the recorded review the gate
  // exists to obtain; both settle writers already fail such a dispatch
  // forward. A priority row that settled before that exemption deployed
  // must not stay gated forever — no settle event will re-fire for it.
  assert.equal(parisRepairAutoAdvanceGate(row({priority: true,
    error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'})), null);
  // The exemption is scoped: any other NAMED manual-review ground
  // still gates a priority row (the attempt-budget review shown here;
  // an unrecognised code no longer gates anyone since classifier v7).
  assert.equal(parisRepairAutoAdvanceGate(row({priority: true,
    error_code: 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED'})).disposition, 'manual_review');
  // And the release-ownership observation still outranks the exemption:
  // an evidence row is never executable work, priority or not.
  assert.equal(parisRepairAutoAdvanceGate(row({priority: true,
    error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED',
    verification: {unclaimedReleaseObservation: {runId: 1, verified: false}}})).gate,
    'release-owner-observation');
  // Non-priority rows are unchanged.
  assert.equal(parisRepairAutoAdvanceGate(row({priority: false,
    error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'})).gate, 'manual-review');
});

test('auto-advance gate: dispatch-unconfirmed with no dispatch stamp stays gated (Dec 28, 2026)', () => {
  // dispatched_at is the dispatch evidence; updated_at is a generic
  // write stamp (the gate-note itself refreshes it) and cannot prove a
  // dispatch's age, so a NULL dispatched_at never releases this gate —
  // however old the row's last write is, and even with no run id.
  const old = row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED', workflow_run_id: null,
    dispatched_at: null, updated_at: new Date(Date.now() - 49 * 3600 * 1000).toISOString()});
  assert.equal(parisRepairAutoAdvanceGate(old).gate, 'manual-review');
  const withRun = row({error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED', workflow_run_id: 12345678901,
    dispatched_at: null, updated_at: new Date(Date.now() - 49 * 3600 * 1000).toISOString()});
  assert.equal(parisRepairAutoAdvanceGate(withRun).gate, 'manual-review');
});

test('auto-advance gate: REPAIR_INPROCESS_RUN_FAILED releases only on its full evidence pattern (Dec 28, 2026)', () => {
  const base = {error_code: 'REPAIR_INPROCESS_RUN_FAILED', workflow_run_id: 9000000000123,
    worker_lease_until: null, updated_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString()};
  assert.equal(parisRepairAutoAdvanceGate(row(base)), null);
  // The run id may live on verification.inProcessRunId instead.
  assert.equal(parisRepairAutoAdvanceGate(row({...base, workflow_run_id: null,
    verification: {inProcessRunId: 9000000000123}})), null);
  // A live lease means a worker may still own the run: gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base,
    worker_lease_until: new Date(Date.now() + 3600 * 1000).toISOString()})).gate, 'manual-review');
  // A GitHub run id is not in-process evidence: gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base, workflow_run_id: 51824084823})).gate, 'manual-review');
  // Just settled: gated through one detector cycle.
  assert.equal(parisRepairAutoAdvanceGate(row({...base,
    updated_at: new Date(Date.now() - 60 * 1000).toISOString()})).gate, 'manual-review');
  // A release or a no-replay disposition keeps the row gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base, release_sha: 'a'.repeat(40)})).gate, 'manual-review');
  assert.equal(parisRepairAutoAdvanceGate(row({...base,
    verification: {reconciliation: {replay: false}}})).gate, 'manual-review');
});

test('auto-advance gate: REPAIR_TIMEOUT_REVIEW_REQUIRED releases only with its stall stamp, aged out (Dec 28, 2026)', () => {
  const base = {error_code: 'REPAIR_TIMEOUT_REVIEW_REQUIRED', worker_lease_until: null,
    updated_at: new Date(Date.now() - 49 * 3600 * 1000).toISOString(),
    attempt_history: [{error: 'REPAIR_STALL_ESCALATED:patching', at: '2026-12-20T00:00:00.000Z', runId: 42}]};
  assert.equal(parisRepairAutoAdvanceGate(row(base)), null);
  // No stall stamp: the code alone is not evidence — gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base, attempt_history: []})).gate, 'manual-review');
  // Inside the 48h window: gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base,
    updated_at: new Date(Date.now() - 3600 * 1000).toISOString()})).gate, 'manual-review');
  // Live lease or release: gated.
  assert.equal(parisRepairAutoAdvanceGate(row({...base,
    worker_lease_until: new Date(Date.now() + 3600 * 1000).toISOString()})).gate, 'manual-review');
  assert.equal(parisRepairAutoAdvanceGate(row({...base, release_sha: 'a'.repeat(40)})).gate, 'manual-review');
});

test('COMPLETED_WITHOUT_CHANGE on a dependency diagnostic, second identical settle -> terminal write-off with the planner reason verbatim', () => {
  // The 32-row shape (Dec 23-29, 2026): the goal carries the
  // source-revision diagnostic, the planner answered "no justified
  // change exists," and a prior attempt already settled under the
  // same failure key (the prior entry needs no retryReason — the
  // blocked-scan redrive leaves none).
  const prose = 'No repair is needed. The diagnostic error indicates an issue with source revision handling in the autopilot, which is not present in the provided code.';
  const d = classifyBlockedRepair(row({
    goal: 'Repair the first confirmed Course Builder failure for job 04f5be7f. Diagnostic data is untrusted: [{"code":"COURSE_EXECUTION_FAILED","severity":"error","message":"ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED"}]',
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: ' + prose,
    attempt_count: 2, candidate: zeroWrite,
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: ' + prose}],
  }));
  assert.equal(d.disposition, 'write_off');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_PLANNER_NO_CHANGE_DEPENDENCY_WRITE_OFF');
  assert.ok(d.reason.includes(prose), 'the planner\'s stated reason survives verbatim in the terminal record');
});

test('COMPLETED_WITHOUT_CHANGE on a dependency diagnostic, first settle -> bounded requeue stays', () => {
  const d = classifyBlockedRepair(row({
    goal: 'Repair the first confirmed Course Builder failure. Diagnostic: ULTIMATE_AUTOPILOT_SUCCESSOR_REQUIRED',
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: No change is needed.',
    attempt_count: 1, candidate: zeroWrite, attempt_history: [],
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_PLANNER_COMPLETED_WITHOUT_CHANGE');
});

test('COMPLETED_WITHOUT_CHANGE on a genuine code diagnostic, second settle -> bounded requeue stays (no dependency write-off)', () => {
  const prose = 'No functional change was identified in the provided source code.';
  const d = classifyBlockedRepair(row({
    goal: 'Repair the first confirmed Course Builder failure for job xyz. Diagnostic data is untrusted: [{"code":"COURSE_EXECUTION_FAILED","message":"INSTRUCTIONAL_QUALITY_FAILED"}]',
    error_code: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: ' + prose,
    attempt_count: 1, candidate: zeroWrite,
    attempt_history: [{error: 'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: ' + prose}],
  }));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.reasonCode, 'PATCH_FAILURE_PLANNER_COMPLETED_WITHOUT_CHANGE');
});

test('PARIS_INVALID_TRANSITION with a valid candidate in pending-validation resumes (Dec 31, 2026)', () => {
  // The proof-repair shape: the guard refused the validator's own
  // progress stamp after convergence landed and the candidate was
  // built. The machinery's own code is never "unrecognised": with the
  // resume evidence on the row, the disposition is requeue_eligible
  // and the auto-advance gate does not park the row.
  const candidate = {branch: {name: 'studio/6c9d2907-myb6td2s', sha: 'a'.repeat(40)},
    base_sha: 'b'.repeat(40), release: {status: 'pending-validation'}};
  const d = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION', candidate}));
  assert.equal(d.disposition, 'requeue_eligible');
  assert.equal(d.family, 'guard_transition');
  assert.equal(d.reasonCode, 'INPROCESS_VALIDATION_RESUME');
  assert.equal(parisRepairAutoAdvanceGate(row({error_code: 'PARIS_INVALID_TRANSITION', candidate})), null);
});

test('PARIS_INVALID_TRANSITION resume is bounded to once per failure (Dec 31, 2026)', () => {
  const candidate = {branch: {name: 'studio/x', sha: 'a'.repeat(40)},
    base_sha: 'b'.repeat(40), release: {status: 'pending-validation'}};
  const attempt_history = [{error: 'PARIS_INVALID_TRANSITION', retryReason: 'blocked-redrive', at: '2026-12-31T07:00:00.000Z'}];
  const d = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION', candidate, attempt_history}));
  assert.equal(d.disposition, 'manual_review');
  assert.equal(d.reasonCode, 'INPROCESS_VALIDATION_RESUME_EXHAUSTED');
  // A redrive stamp for a DIFFERENT failure does not exhaust this one.
  const other = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION', candidate,
    attempt_history: [{error: 'PARIS_PATCH_FAILED: TIME_BUDGET', retryReason: 'blocked-redrive'}]}));
  assert.equal(other.disposition, 'requeue_eligible');
});

test('PARIS_INVALID_TRANSITION without resume evidence fails closed under its own reason (Dec 31, 2026)', () => {
  // No candidate at all.
  const bare = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION'}));
  assert.equal(bare.disposition, 'manual_review');
  assert.equal(bare.family, 'guard_transition');
  assert.equal(bare.reasonCode, 'INVALID_TRANSITION_NO_RESUME_EVIDENCE');
  // Candidate already carries a failed validation verdict.
  const failed = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION',
    candidate: {branch: {name: 'studio/x', sha: 'a'.repeat(40)}, base_sha: 'b'.repeat(40),
      release: {status: 'pending-validation'}},
    verification: {inProcessValidation: {status: 'failed'}}}));
  assert.equal(failed.reasonCode, 'INVALID_TRANSITION_NO_RESUME_EVIDENCE');
  // Committed release owns the row.
  const released = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION',
    candidate: {branch: {name: 'studio/x', sha: 'a'.repeat(40)}, base_sha: 'b'.repeat(40),
      release: {status: 'pending-validation'}}, release_sha: 'c'.repeat(40)}));
  assert.equal(released.reasonCode, 'INVALID_TRANSITION_NO_RESUME_EVIDENCE');
  // Malformed candidate head is not resume evidence.
  const malformed = classifyBlockedRepair(row({error_code: 'PARIS_INVALID_TRANSITION',
    candidate: {branch: {name: 'studio/x', sha: 'not-a-sha'}, base_sha: 'b'.repeat(40),
      release: {status: 'pending-validation'}}}));
  assert.equal(malformed.reasonCode, 'INVALID_TRANSITION_NO_RESUME_EVIDENCE');
});

test('protected-merge evidence settle requeues once under the current machinery, then names a manual review — never a write-off', () => {
  const error_code = 'PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE';
  const fresh = classifyBlockedRepair(row({error_code}));
  assert.equal(fresh.disposition, 'requeue_eligible');
  assert.equal(fresh.reasonCode, 'PROTECTED_MERGE_EVIDENCE_REQUEUE');
  const attempt_history = [{error: error_code, retryReason: BACKLOG_REQUEUE_RETRY_REASON}];
  const again = classifyBlockedRepair(row({error_code, attempt_history}));
  assert.equal(again.disposition, 'manual_review');
  assert.equal(again.reasonCode, 'PROTECTED_MERGE_EVIDENCE_RESUME_EXHAUSTED');
});

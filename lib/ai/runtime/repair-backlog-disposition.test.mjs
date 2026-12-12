import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBlockedRepair, planBlockedRepairDispositions, applyBlockedRepairDispositions,
  patchFailureDetail, BACKLOG_REQUEUE_RETRY_REASON, REQUEUE_FIXED_RETRY_REASON,
  automaticBacklogDispositionAuthorization, isBacklogDispositionApplyAuthorization,
  BACKLOG_DISPOSITION_APPLY_POLICY, backlogDispositionRecord,
} from './repair-backlog-disposition.mjs';

const row = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  status: 'blocked', error_code: null, attempt_count: 1, attempt_history: [],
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

test('SUPERSEDED (33-class) -> archive candidate, with the archive-guard constraint named', () => {
  const d = classifyBlockedRepair(row({error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}));
  assert.equal(d.disposition, 'archive_candidate');
  assert.match(d.reason, /archive guard/);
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

test('PATCH_OR_VALIDATION_FAILED -> requeue only with candidate evidence within budget', () => {
  const withCandidate = row({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate: {branch: {sha: 'a'.repeat(40)}}});
  assert.equal(classifyBlockedRepair(withCandidate).disposition, 'requeue_eligible');
  const bare = classifyBlockedRepair(row({error_code: 'PATCH_OR_VALIDATION_FAILED'}));
  assert.equal(bare.disposition, 'write_off');
  assert.equal(bare.reasonCode, 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE');
});

test('patch-family guards demote to write-off with named reasons', () => {
  const released = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', release_sha: 'c'.repeat(40)}));
  assert.equal(released.disposition, 'write_off');
  assert.equal(released.reasonCode, 'PATCH_FAILURE_WITH_RELEASE_SHA');
  const replayOff = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', verification: {reconciliation: {replay: false}}}));
  assert.equal(replayOff.reasonCode, 'PATCH_FAILURE_REPLAY_DISABLED');
  const exhausted = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', attempt_count: 2, attempt_history: []}));
  assert.equal(exhausted.reasonCode, 'PATCH_FAILURE_ATTEMPT_BUDGET_EXHAUSTED');
  const again = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
    attempt_history: [{error: 'PARIS_PATCH_FAILED: TIME_BUDGET', retryReason: BACKLOG_REQUEUE_RETRY_REASON}]}));
  assert.equal(again.reasonCode, 'PATCH_FAILURE_ALREADY_REQUEUED_ONCE');
});

test('the DB requeue function stamp (operator-fixed-error-code) also counts as the one requeue', () => {
  // public.requeue_fixed_paris_repairs (migration 20261112190000) appends
  // {error, at, retryReason: 'operator-fixed-error-code'} when it moves a
  // blocked row back to queued. A row it requeued that blocks again with
  // the same error_code has spent its one requeue, exactly as a row this
  // routine requeued (BACKLOG_REQUEUE_RETRY_REASON) has.
  const stamped = {error: 'PARIS_PATCH_FAILED: TIME_BUDGET', at: '2026-12-05T00:00:00.000Z',
    retryReason: REQUEUE_FIXED_RETRY_REASON};
  const again = classifyBlockedRepair(row({error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET',
    attempt_history: [stamped]}));
  assert.equal(again.disposition, 'write_off');
  assert.equal(again.reasonCode, 'PATCH_FAILURE_ALREADY_REQUEUED_ONCE');
  const validation = classifyBlockedRepair(row({error_code: 'PATCH_OR_VALIDATION_FAILED',
    candidate: {branch: {sha: 'a'.repeat(40)}},
    attempt_history: [{...stamped, error: 'PATCH_OR_VALIDATION_FAILED'}]}));
  assert.equal(validation.reasonCode, 'VALIDATION_FAILURE_ALREADY_REQUEUED_ONCE');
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

test('unknown or missing error codes fail closed to manual review; non-blocked rows are out of scope', () => {
  assert.equal(classifyBlockedRepair(row({error_code: 'SOMETHING_NEW'})).disposition, 'manual_review');
  assert.equal(classifyBlockedRepair(row({error_code: null})).disposition, 'manual_review');
  assert.equal(classifyBlockedRepair(row({status: 'verified'})).disposition, 'not_blocked');
});

test('the settled 84-row backlog plans to the expected disposition totals', () => {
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
  assert.deepEqual(counts, {archive_candidate: 33, requeue_eligible: 32, write_off: 18, manual_review: 1, not_blocked: 0});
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

/** supabase-js-shaped mock: update chains are thenable, rpc resolves {data, error}. */
function mockDb({rpcData = [], rpcError = null, updateError = null} = {}) {
  const calls = {updates: [], rpc: []};
  const db = {
    from(table) {
      return {
        update(patch) {
          const filters = {};
          const builder = {
            eq(key, value) { filters[key] = value; return builder; },
            then(resolve, reject) {
              calls.updates.push({table, patch, filters});
              return Promise.resolve({data: null, error: updateError}).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
    async rpc(name, args) {
      calls.rpc.push({name, args});
      return {data: rpcData, error: rpcError};
    },
  };
  return {db, calls};
}

const NOW = '2026-12-12T15:00:00.000Z';
const auth = () => automaticBacklogDispositionAuthorization({now: NOW});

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

test('authorized apply records every applicable disposition and requeues once per eligible code set', async () => {
  const rows = [
    row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-superseded', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}),
    row({id: 'r-dependency', error_code: 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED', source_job_id: 'job-1',
      verification: {reconciliation: {state: 'kept'}}}),
    row({id: 'r-unconfirmed', error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}),
    row({id: 'r-unknown', error_code: 'SOMETHING_NEW'}),
  ];
  const {db, calls} = mockDb({rpcData: [{repair_id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}]});
  const report = await applyBlockedRepairDispositions(db, rows, {authorization: auth(), now: NOW});
  assert.equal(report.dryRun, false);
  assert.equal(report.recorded, 5);
  assert.equal(report.applied, 5);
  assert.equal(report.requeued, 1);
  assert.equal(report.requeueError, null);
  assert.deepEqual(report.recordErrors, []);
  assert.deepEqual(report.requeueErrorCodes, ['PARIS_PATCH_FAILED: TIME_BUDGET']);
  assert.equal(report.authorization.policy, BACKLOG_DISPOSITION_APPLY_POLICY);
  // One write per row, guarded on the row still being blocked, disposition
  // merged over the row's existing verification.
  assert.equal(calls.updates.length, 5);
  for (const update of calls.updates) {
    assert.equal(update.table, 'paris_code_repairs');
    assert.equal(update.filters.status, 'blocked');
    assert.equal(typeof update.filters.id, 'string');
    assert.equal(update.patch.verification.backlogDisposition.classifierVersion, 'paris-backlog-disposition-v1');
    assert.equal(update.patch.verification.backlogDisposition.decidedAt, NOW);
    assert.equal('action' in update.patch.verification.backlogDisposition, false);
    assert.equal('id' in update.patch.verification.backlogDisposition, false);
  }
  const byId = new Map(calls.updates.map((u) => [u.filters.id, u.patch.verification.backlogDisposition.disposition]));
  assert.equal(byId.get('r-time'), 'requeue_eligible');
  assert.equal(byId.get('r-superseded'), 'archive_candidate');
  assert.equal(byId.get('r-dependency'), 'write_off');
  assert.equal(byId.get('r-unconfirmed'), 'manual_review');
  assert.equal(byId.get('r-unknown'), 'manual_review');
  const dependency = calls.updates.find((u) => u.filters.id === 'r-dependency');
  assert.deepEqual(dependency.patch.verification.reconciliation, {state: 'kept'});
  // Exactly one requeue call, carrying only the eligible set's codes.
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0].name, 'requeue_fixed_paris_repairs');
  assert.deepEqual(calls.rpc[0].args, {p_error_codes: ['PARIS_PATCH_FAILED: TIME_BUDGET']});
});

test('distinct eligible codes are collected once each into a single requeue call', async () => {
  const rows = [
    row({id: 'r-1', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-2', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-3', error_code: 'PATCH_OR_VALIDATION_FAILED', candidate: {branch: {sha: 'a'.repeat(40)}}}),
  ];
  const {db, calls} = mockDb({rpcData: [{repair_id: 'r-1'}, {repair_id: 'r-2'}, {repair_id: 'r-3'}]});
  const report = await applyBlockedRepairDispositions(db, rows, {authorization: auth(), now: NOW});
  assert.equal(calls.rpc.length, 1);
  assert.deepEqual(calls.rpc[0].args, {p_error_codes: ['PARIS_PATCH_FAILED: TIME_BUDGET', 'PATCH_OR_VALIDATION_FAILED']});
  assert.equal(report.requeued, 3);
});

test('unrecognised error codes are recorded as manual review and never reach the requeue call', async () => {
  const rows = [
    row({id: 'r-new-1', error_code: 'PARIS_GATEWAY_BRAND_NEW'}),
    row({id: 'r-new-2', error_code: null}),
    row({id: 'r-unconfirmed', error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}),
  ];
  const {db, calls} = mockDb();
  const report = await applyBlockedRepairDispositions(db, rows, {authorization: auth(), now: NOW});
  assert.equal(report.counts.manual_review, 3);
  assert.equal(report.recorded, 3);
  assert.equal(report.requeued, 0);
  assert.deepEqual(report.requeueErrorCodes, []);
  assert.equal(calls.rpc.length, 0);
});

test('an already-recorded disposition is not rewritten, but its code still requeues (crash recovery)', async () => {
  const base = row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'});
  const recordedRow = {...base, verification: {backlogDisposition: backlogDispositionRecord(base, '2026-12-12T10:00:00.000Z')}};
  const {db, calls} = mockDb({rpcData: [{repair_id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}]});
  const report = await applyBlockedRepairDispositions(db, [recordedRow], {authorization: auth(), now: NOW});
  assert.equal(report.decisions[0].action, 'none');
  assert.equal(report.recorded, 0);
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.rpc.length, 1);
  assert.deepEqual(calls.rpc[0].args, {p_error_codes: ['PARIS_PATCH_FAILED: TIME_BUDGET']});
  assert.equal(report.requeued, 1);
});

test('a requeue refusal (repair already active) is reported, never hidden, and recordings stand', async () => {
  const rows = [row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'})];
  const {db, calls} = mockDb({rpcError: {message: 'PARIS_REPAIR_IN_PROGRESS'}});
  const report = await applyBlockedRepairDispositions(db, rows, {authorization: auth(), now: NOW});
  assert.equal(report.recorded, 1);
  assert.equal(report.requeued, 0);
  assert.match(report.requeueError, /PARIS_REPAIR_IN_PROGRESS/);
  assert.equal(calls.rpc.length, 1);
});

test('a failed disposition write is counted and reported per row, and the run continues', async () => {
  const rows = [
    row({id: 'r-time', error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET'}),
    row({id: 'r-superseded', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'}),
  ];
  const {db, calls} = mockDb({updateError: {message: 'row is gone'}, rpcData: []});
  const report = await applyBlockedRepairDispositions(db, rows, {authorization: auth(), now: NOW});
  assert.equal(report.recorded, 0);
  assert.equal(report.recordErrors.length, 2);
  assert.deepEqual(report.recordErrors.map((e) => e.id), ['r-time', 'r-superseded']);
  assert.equal(calls.rpc.length, 1);
});

test('validation retries respect explicit no-replay, prior retry and full candidate SHA', () => {
  const candidate = {branch: {sha: 'a'.repeat(40)}};
  const base = row({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate});
  assert.equal(classifyBlockedRepair({...base, verification: {reconciliation: {replay: false}}}).reasonCode, 'VALIDATION_FAILURE_REPLAY_DISABLED');
  assert.equal(classifyBlockedRepair({...base, attempt_history: [{error: base.error_code, retryReason: BACKLOG_REQUEUE_RETRY_REASON}]}).reasonCode, 'VALIDATION_FAILURE_ALREADY_REQUEUED_ONCE');
  assert.equal(classifyBlockedRepair({...base, candidate: {branch: {sha: 'not-a-commit'}}}).reasonCode, 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE');
  assert.equal(classifyBlockedRepair(base).disposition, 'requeue_eligible');
});

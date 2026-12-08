import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBlockedRepair, planBlockedRepairDispositions, applyBlockedRepairDispositions,
  patchFailureDetail, BACKLOG_REQUEUE_RETRY_REASON,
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

test('validation retries respect explicit no-replay, prior retry and full candidate SHA', () => {
  const candidate = {branch: {sha: 'a'.repeat(40)}};
  const base = row({error_code: 'PATCH_OR_VALIDATION_FAILED', candidate});
  assert.equal(classifyBlockedRepair({...base, verification: {reconciliation: {replay: false}}}).reasonCode, 'VALIDATION_FAILURE_REPLAY_DISABLED');
  assert.equal(classifyBlockedRepair({...base, attempt_history: [{error: base.error_code, retryReason: BACKLOG_REQUEUE_RETRY_REASON}]}).reasonCode, 'VALIDATION_FAILURE_ALREADY_REQUEUED_ONCE');
  assert.equal(classifyBlockedRepair({...base, candidate: {branch: {sha: 'not-a-commit'}}}).reasonCode, 'VALIDATION_FAILURE_NO_RETRY_EVIDENCE');
  assert.equal(classifyBlockedRepair(base).disposition, 'requeue_eligible');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// PARIS pilot defense removed entirely (owner order, Dec 23, 2026:
// "Take the defense off"). This contract pins all three layers:
//   (a) the database guard no longer raises PARIS_PILOT_REQUIRED and
//       no longer reads pilot_repair_id — while revision fencing,
//       worker-run binding and the execution lease stay in force;
//   (b) no code filter site in the repair tick skips a candidate for
//       not being the pilot;
//   (c) the pilot pointer is not consulted in recovery, blocked
//       replay, backlog retry, or dispatch.
// The DB-level behavior (dispatch with no pilot set, fencing intact)
// is exercised against real Postgres by
// tests/worker/paris-execution-lease.sql in the
// paris-execution-contract workflow.

const repair = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../supabase/migrations/20261223080000_paris_pilot_defense_removed.sql', import.meta.url), 'utf8');
const functionBody = migration.slice(migration.indexOf('create or replace function'));

test('the tick never consults a pilot pointer', () => {
  assert.doesNotMatch(repair, /pilot_repair_id/);
  assert.doesNotMatch(repair, /pilotRepairId/);
  assert.doesNotMatch(repair, /pilotRepairStillGates/);
});

test('the guard replacement contains no pilot admission', () => {
  assert.doesNotMatch(functionBody, /PARIS_PILOT_REQUIRED/);
  assert.doesNotMatch(functionBody, /pilot_repair_id/);
});

test('the integrity fencing survives the removal, unchanged in kind', () => {
  // Revision fencing.
  assert.match(functionBody, /PARIS_STALE_EXECUTION/);
  // Worker-run binding: run id required and recorded.
  assert.match(functionBody, /PARIS_WORKER_REQUIRED/);
  assert.match(functionBody, /insert into public\.paris_execution_runs\(run_id,repair_id\)/);
  // Database execution lease.
  assert.match(functionBody, /PARIS_LEASE_REQUIRED/);
  assert.match(functionBody, /worker_lease_until := ts \+ interval '15 minutes'/);
  assert.match(functionBody, /worker_lease_until := ts \+ interval '90 minutes'/);
  // Queue-only inserts and immutable owner/execution fields.
  assert.match(functionBody, /PARIS_QUEUE_ONLY/);
  assert.match(functionBody, /PARIS_IMMUTABLE_OWNER/);
  assert.match(functionBody, /PARIS_IMMUTABLE_EXECUTION/);
});

test('blocked replay rests on the reconciliation flag alone', () => {
  assert.match(functionBody, /old\.status='blocked' and new\.status='queued' and\s+old\.verification#>>'\{reconciliation,replay\}'='false'\s+then raise exception 'PARIS_REPLAY_DENIED'/);
});

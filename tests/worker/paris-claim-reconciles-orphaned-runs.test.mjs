import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Step 5 lifecycle repair (Dec 27, 2026): the claim gate must reconcile
// orphaned runs, not refuse forever. A prior run blocks a new claim only
// while it is genuinely live (unexpired worker lease); a queued,
// leaseless repair's in_progress run rows are orphans of workers that
// died without settling them (turn budget, deadline, crash).
const migration = readFileSync(new URL('../../supabase/migrations/20261227090000_paris_claim_reconciles_orphaned_runs.sql', import.meta.url), 'utf8');
const runtime = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');

test('claim gate reconciles orphaned runs instead of raising PARIS_PRIOR_RUN_UNRECONCILED', () => {
  assert.match(migration, /create or replace function public\.claim_paris_core_dispatch/);
  assert.doesNotMatch(migration, /raise exception 'PARIS_PRIOR_RUN_UNRECONCILED'/);
  // The reconcile closes the orphan as failed and records the event in
  // the claim's own history, before the new run is inserted.
  const reconcileAt = migration.indexOf("'prior-run-reconciled'");
  const insertAt = migration.indexOf("insert into public.paris_inprocess_runs(repair_id,status)");
  assert.ok(reconcileAt > -1, 'reconcile event missing');
  assert.ok(insertAt > -1, 'run insert missing');
  assert.ok(reconcileAt < insertAt, 'reconcile must precede the new run insert');
  assert.match(migration, /update public\.paris_inprocess_runs\s+set status='failed'/);
  // The rest of the claim contract is untouched: advisory lock, crew
  // spec validation, single new run insert.
  assert.match(migration, /pg_advisory_xact_lock\(714269351, 1\)/);
  assert.match(migration, /PARIS_CREW_SPEC_INVALID/);
});

test('stall sweeper closes a dead-lease in-progress run before escalating its repair', () => {
  const branchAt = runtime.indexOf("if(run.status==='in_progress'){");
  assert.ok(branchAt > -1, 'in-progress run branch missing');
  const branch = runtime.slice(branchAt, branchAt + 1600);
  // Liveness is the lease: alive lease -> leave the run alone.
  assert.match(branch, /leaseAlive/);
  assert.match(branch, /if\(leaseAlive\)return false;/);
  // Dead lease -> the run row is settled failed in the same pass, so the
  // repair never settles blocked behind an open run row again.
  assert.match(branch, /completeParisInProcessRun\(repair\.workflow_run_id,'failed'\)/);
});

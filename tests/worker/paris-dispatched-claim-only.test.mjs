import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
test('only a dispatched repair is eligible for the in-process worker claim',()=>{
 const prepare=source.slice(source.indexOf('export async function prepareParisRepair('),source.indexOf('export async function publishParisRepair('));
 assert.match(prepare,/\.eq\('status','dispatched'\)\.is\('workflow_run_id',null\)\.eq\('ledger_revision',snapshot\.ledger_revision\)\.select\('\*'\)/);
 assert.doesNotMatch(prepare,/\.in\('status',\['queued','dispatched'\]\)/);
 assert.match(prepare,/REPAIR_WORKFLOW_AUTHORITY_REQUIRED/);
 assert.match(prepare,/REPAIR_ALREADY_CLAIMED/);
});

test('a queued repair is admitted only through the guarded dispatch transition',()=>{
 const prepare=source.slice(source.indexOf('export async function prepareParisRepair('),source.indexOf('export async function publishParisRepair('));
 // Admission is gated on the row still being queued and on the same
 // attempt eligibility the monitor tick applies.
 assert.match(prepare,/snapshot\.status==='queued'/);
 assert.match(prepare,/canDispatchParisRepairAttempt\(snapshot\)/);
 assert.match(prepare,/PARIS_REPAIR_ATTEMPT_COUNT_INVALID/);
 assert.doesNotMatch(prepare,/PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED/);
 assert.match(prepare,/\.eq\('attempt_count',snapshot\.attempt_count\)/);
 assert.match(prepare,/PARIS_REPAIR_REPLAY_FORBIDDEN/);
 // It writes the monitor's own dispatch values and transition guard,
 // fenced by the row's status, ledger revision and attempt count —
 // the same CAS shape as the tick's claim — never a direct claim.
 assert.match(prepare,/repairDispatchValues\(snapshot\)/);
 assert.match(prepare,/transition_guard:\{\.\.\.executionGuard\(snapshot\),capacity:maxConcurrentParisRepairs\(\)\}/);
 assert.match(prepare,/\.eq\('status','queued'\)\.eq\('ledger_revision',snapshot\.ledger_revision\)/);
 assert.match(prepare,/owner-directed-dispatch-admitted/);
 // The stale-run check still guards pre-existing dispatches; only an
 // admission created in this call for this verified run skips it.
 // The stale guard keeps its timestamp rule for unclaimed dispatches,
 // with the Dec 25, 2026 own-run exemption: a run continuing the
 // repair it already claimed (workflow_run_id bound at claim) is
 // never stale against its own dispatch.
 assert.match(prepare,/if\(expectedRun==null&&!admitted&&snapshot\.workflow_run_id!==runId&&!\(Date\.parse\(run\.created_at\)/);
 assert.match(prepare,/expectedRun!=null&&expectedRun!==runId/);
 assert.match(prepare,/requireLease\(snapshot\)/);
});

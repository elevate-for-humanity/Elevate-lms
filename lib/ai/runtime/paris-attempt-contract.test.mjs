import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canDispatchParisRepairAttempt,canResumeContextBudgetRepair,isParisAttemptConstraintMismatch} from './code-repair-policy.mjs';

const sourceFree=(attempt_count,reason)=>({
 attempt_count,source_job_id:null,attempt_history:reason?[{retryReason:reason}]:[]
});

// CURRENT LAW (owner directive, Dec 26, 2026): there is NO attempt-count
// ceiling — "There should not be a limit on how many times it can
// perform — get rid of that." Attempts are counted for the record, but
// the count never closes a row and never makes a repair
// claim-inadmissible. This suite previously asserted the November-era
// bounded-attempt contract (first two attempts, third only on recorded
// bounded-recovery receipts); that contract was repealed by the
// directive and the dispatch function was changed to match — the tests
// below assert the law as it now stands. The historical migration
// contracts further down are unchanged: those migrations are history
// and still say what they said.
test('PARIS repairs dispatch at any recorded attempt count — no ceiling',()=>{
 for(const count of [0,1,2,3,4,10]){
  assert.equal(canDispatchParisRepairAttempt(sourceFree(count)),true);
  assert.equal(canDispatchParisRepairAttempt({...sourceFree(count),source_job_id:'job'}),true);
 }
});
test('recorded recovery history is a record, not a dispatch gate',()=>{
 for(const reason of ['bounded-context-budget-recovery','bounded-cpu-edit-recovery','verified-github-app-recovery','verified-owned-provider-recovery']){
  assert.equal(canDispatchParisRepairAttempt(sourceFree(2,reason)),true);
  assert.equal(canDispatchParisRepairAttempt(sourceFree(3,reason)),true);
 }
});
test('source-linked repairs dispatch on the same terms, including the historical credential-recovery case',()=>{
 // The November 25, 2026 approved exception (one source-linked third
 // attempt on a verified credential recovery) is preserved here as a
 // dispatch case — under the current law it needs no exception,
 // because source linkage and attempt count no longer gate dispatch.
 const revived={attempt_count:2,source_job_id:'job',candidate:null,attempt_history:[
  {error:'PARIS_PATCH_FAILED: OWNED_MODEL_TEMPORARILY_UNAVAILABLE:request_failed',retryReason:'operator-fixed-error-code'},
  {error:'GITHUB_APP_403_BRANCH: no branch was created',retryReason:'verified-github-app-recovery'}]};
 assert.equal(canDispatchParisRepairAttempt(revived),true);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_count:3}),true);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_history:revived.attempt_history.slice(0,1)}),true);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_history:[...revived.attempt_history,
  {error:'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.'}]}),true);
 assert.equal(canDispatchParisRepairAttempt({...revived,candidate:{branch:{sha:'a'.repeat(40)}}}),true);
});
test('the only dispatch refusals left: malformed counter, committed release, recorded no-replay',()=>{
 for(const attempt_count of [null,-1,2.5,'bad',undefined,NaN]){
  assert.equal(canDispatchParisRepairAttempt({attempt_count,source_job_id:null,attempt_history:[]}),false);
 }
 // A committed release belongs to release reconciliation, never
 // another patch attempt.
 assert.equal(canDispatchParisRepairAttempt({attempt_count:0,source_job_id:null,attempt_history:[],release_sha:'a'.repeat(40)}),false);
 // A recorded no-replay disposition outranks any new attempt.
 assert.equal(canDispatchParisRepairAttempt({attempt_count:0,source_job_id:null,attempt_history:[],verification:{reconciliation:{replay:false}}}),false);
 // Attempt history is never inspected by dispatch: a null history
 // with a well-formed counter dispatches.
 assert.equal(canDispatchParisRepairAttempt({attempt_count:2,source_job_id:null,attempt_history:null}),true);
});
test('reviewed migration matches dispatch precondition without changing historical retries',()=>{
 const sql=readFileSync('supabase/migrations/20261104213200_paris_bounded_context_retry_contract.sql','utf8');
 assert.match(sql,/attempt_count BETWEEN 0 AND 2/i);
 assert.match(sql,/attempt_count = 3/i);
 assert.match(sql,/source_job_id IS NULL/i);
 assert.match(sql,/bounded-context-budget-recovery/);
 assert.match(sql,/bounded-cpu-edit-recovery/);
 assert.doesNotMatch(sql,/UPDATE\s+public\.paris_code_repairs/i);
});

test('reviewed credential-recovery migration matches the approved exception without changing historical retries',()=>{
 const sql=readFileSync('supabase/migrations/20261125221500_paris_verified_github_app_recovery_retry.sql','utf8');
 assert.match(sql,/attempt_count = 3/i);
 assert.match(sql,/source_job_id IS NULL/i);
 assert.match(sql,/verified-github-app-recovery/);
 assert.match(sql,/bounded-cpu-edit-recovery/);
 assert.match(sql,/bounded-context-budget-recovery/);
 assert.match(sql,/zero-write-planner-v2/);
 assert.doesNotMatch(sql,/UPDATE\s+public\.paris_code_repairs/i);
});

test('source-linked context recovery must not requeue a third attempt',()=>{
 const repair={status:'blocked',attempt_count:2,source_job_id:'course-job',
  error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT'};
 assert.equal(canResumeContextBudgetRepair(repair),false);
 assert.equal(canResumeContextBudgetRepair({...repair,source_job_id:null}),true);
});

test('the rejected live database constraint is classified precisely',()=>{
 assert.equal(isParisAttemptConstraintMismatch({code:'23514',message:'violates check constraint "paris_code_repairs_attempt_count_check"'}),true);
 assert.equal(isParisAttemptConstraintMismatch({code:'23514',message:'another constraint'}),false);
 assert.equal(isParisAttemptConstraintMismatch({code:'23505',message:'paris_code_repairs_attempt_count_check'}),false);
});

test('PARIS monitor does not misreport a rejected database claim as dispatch',()=>{
 const source=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 assert.match(source,/if\(isParisAttemptConstraintMismatch\(claim\.error\)\)/);
 assert.match(source,/reason:'PARIS_SCHEMA_MIGRATION_REQUIRED',retryAuthorized:false/);
});

test('a pre-built candidate cannot enter validation without goal-part accounting',()=>{
 const source=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 assert.match(source,/const bypassedEngine=Boolean\(candidate\)/);
 assert.match(source,/prebuiltCandidateCompletion\(claimed\.goal,comparison\.files\)/);
 assert.match(source,/PARIS_REPAIR_GOAL_PARTS_UNADDRESSED/);
 assert.match(source,/PARIS_REPAIR_DELIVERABLES_UNADDRESSED/);
});

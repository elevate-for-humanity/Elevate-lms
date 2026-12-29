import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canDispatchParisRepairAttempt,canResumeContextBudgetRepair,isParisAttemptConstraintMismatch} from './code-repair-policy.mjs';

const sourceFree=(attempt_count,reason)=>({
 attempt_count,source_job_id:null,attempt_history:reason?[{retryReason:reason}]:[]
});

test('count dispatches without resurrecting the retired two-attempt ceiling',()=>{
 for(const count of [0,1,2,3,4,100]) assert.equal(canDispatchParisRepairAttempt(sourceFree(count)),true);
 const sql=readFileSync('supabase/migrations/20261226190000_paris_no_attempt_ceiling.sql','utf8');
 assert.match(sql,/check \(attempt_count >= 0\)/i);
 assert.match(sql,/repair\.attempt_count is distinct from p_attempt/);
});
test('recovery evidence never overrides a committed release or a no-replay decision',()=>{
 for(const reason of ['bounded-context-budget-recovery','bounded-cpu-edit-recovery','verified-github-app-recovery']){
   const row=sourceFree(3,reason);
   assert.equal(canDispatchParisRepairAttempt(row),true);
   assert.equal(canDispatchParisRepairAttempt({...row,release_sha:'a'.repeat(40)}),false);
   assert.equal(canDispatchParisRepairAttempt({...row,verification:{reconciliation:{replay:false}}}),false);
 }
});
test('source-linked claims have the same counter and replay guards',()=>{
 const row={...sourceFree(4),source_job_id:'job'};
 assert.equal(canDispatchParisRepairAttempt(row),true);
 assert.equal(canDispatchParisRepairAttempt({...row,attempt_count:-1}),false);
 assert.equal(canDispatchParisRepairAttempt({...row,release_sha:'b'.repeat(40)}),false);
 assert.equal(canDispatchParisRepairAttempt({...row,verification:{reconciliation:{replay:false}}}),false);
});
test('rejects missing, negative, non-integer and unsafe attempt counters',()=>{
 for(const attempt_count of [undefined,null,-1,2.5,'bad',Number.MAX_SAFE_INTEGER+1,NaN,Infinity]){
   assert.equal(canDispatchParisRepairAttempt({attempt_count,source_job_id:null,attempt_history:[]}),false);
 }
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

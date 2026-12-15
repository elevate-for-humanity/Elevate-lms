import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canDispatchParisRepairAttempt,canResumeContextBudgetRepair,isParisAttemptConstraintMismatch} from './code-repair-policy.mjs';
import {claimRepairDispatch} from './single-repair-admission.mjs';

const sourceFree=(attempt_count,reason)=>({
 attempt_count,source_job_id:null,attempt_history:reason?[{retryReason:reason}]:[]
});

test('default PARIS repairs can dispatch only the first two attempts',()=>{
 assert.equal(canDispatchParisRepairAttempt(sourceFree(0)),true);
 assert.equal(canDispatchParisRepairAttempt(sourceFree(1)),true);
 assert.equal(canDispatchParisRepairAttempt(sourceFree(2)),false);
 assert.equal(canDispatchParisRepairAttempt(sourceFree(3)),false);
});
test('a third source-free attempt needs exact recorded bounded recovery history',()=>{
 for(const reason of ['bounded-context-budget-recovery','bounded-cpu-edit-recovery','verified-github-app-recovery']){
   assert.equal(canDispatchParisRepairAttempt(sourceFree(2,reason)),true);
   assert.equal(canDispatchParisRepairAttempt(sourceFree(3,reason)),false);
 }
 assert.equal(canDispatchParisRepairAttempt(sourceFree(2,'verified-owned-provider-recovery')),false);
});
test('source-linked course repairs cannot use third-attempt exceptions beyond the approved infrastructure-only credential recovery',()=>{
 assert.equal(canDispatchParisRepairAttempt({...sourceFree(2,'bounded-context-budget-recovery'),source_job_id:'job'}),false);
 assert.equal(canDispatchParisRepairAttempt({...sourceFree(2,'bounded-cpu-edit-recovery'),source_job_id:'job'}),false);
 assert.equal(canDispatchParisRepairAttempt({...sourceFree(2,'zero-write-planner-v2'),source_job_id:'job'}),false);
 // Elizabeth's approved exception (blanket fix order, 2026-11-25): ONE
 // source-linked third attempt where the verified credential recovery
 // revived a repair whose every recorded failure was infrastructure-class
 // with zero writes. The recorded recovery receipt is mandatory.
 const revived={attempt_count:2,source_job_id:'job',candidate:null,attempt_history:[
  {error:'PARIS_PATCH_FAILED: OWNED_MODEL_TEMPORARILY_UNAVAILABLE:request_failed',retryReason:'operator-fixed-error-code'},
  {error:'GITHUB_APP_403_BRANCH: no branch was created',retryReason:'verified-github-app-recovery'}]};
 assert.equal(canDispatchParisRepairAttempt(revived),true);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_count:3}),false);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_history:revived.attempt_history.slice(0,1)}),false);
 assert.equal(canDispatchParisRepairAttempt({...revived,attempt_history:[...revived.attempt_history,
  {error:'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.'}]}),false);
 assert.equal(canDispatchParisRepairAttempt({...revived,candidate:{branch:{sha:'a'.repeat(40)}}}),false);
});
test('bad/missing counter and corrupt recovery metadata are rejected',()=>{
 for(const attempt_count of [null,-1,2.5,'bad',4]){
   assert.equal(canDispatchParisRepairAttempt({attempt_count,source_job_id:null,attempt_history:[]}),false);
 }
 assert.equal(canDispatchParisRepairAttempt({attempt_count:2,source_job_id:null,attempt_history:null}),false);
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

test('PARIS monitor does not misreport a rejected or lost database claim as dispatch',async()=>{
 const source=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 const start=source.indexOf(' let claimed;\n try{claimed=await claimRepairDispatch(');
 const end=source.indexOf(' try{await gh(`/actions/workflows/',start);
 assert.ok(start>=0&&end>start,'the real controller claim and dispatch-receipt block must be present');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const execute=new AsyncFunction('db','pending','admission','workflowIdentity','sourceEvidence',
  'claimRepairDispatch','isParisAttemptConstraintMismatch','workflowOwnedDispatch',source.slice(start,end));
 const pending={id:'repair',ledger_revision:8,attempt_count:0,attempt_history:[],source_job_id:null};
 let result;
 const db={async rpc(name,args){
  assert.equal(name,'claim_paris_repair_dispatch_v1');assert.equal(args.p_expected_revision,8);assert.equal(args.p_expected_attempt,0);
  return result;
 }};
 const invoke=()=>execute(db,pending,null,undefined,undefined,claimRepairDispatch,isParisAttemptConstraintMismatch,true);
 result={data:null,error:{code:'23514',message:'violates check constraint "paris_code_repairs_attempt_count_check"'}};
 assert.deepEqual(await invoke(),{enabled:true,dispatched:0,reason:'PARIS_SCHEMA_MIGRATION_REQUIRED',retryAuthorized:false});
 result={data:null,error:null};
 assert.deepEqual(await invoke(),{enabled:true,dispatched:0});
 const unrelated={code:'23514',message:'another constraint'};
 result={data:null,error:unrelated};
 await assert.rejects(invoke(),error=>error===unrelated,'unrelated database failures must propagate');
 result={data:{id:'repair',status:'dispatched',ledger_revision:9,dispatchRequired:true},error:null};
 assert.deepEqual(await invoke(),{enabled:true,dispatched:0,dispatchRequired:true,repairId:'repair'});
});

test('a pre-built candidate cannot enter validation without goal-part accounting',()=>{
 const source=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 assert.match(source,/const bypassedEngine=Boolean\(candidate\)/);
 assert.match(source,/prebuiltCandidateCompletion\(claimed\.goal,comparison\.files\)/);
 assert.match(source,/PARIS_REPAIR_GOAL_PARTS_UNADDRESSED/);
 assert.match(source,/PARIS_REPAIR_DELIVERABLES_UNADDRESSED/);
});

test('atomic dispatch RPC propagates rejected attempts and binds the exact ledger snapshot', async()=>{
 const repair={id:'repair',ledger_revision:19,attempt_count:1,source_job_id:null,attempt_history:[]};
 const error={code:'23514',message:'violates check constraint "paris_code_repairs_attempt_count_check"'};
 const calls=[];
 const db={rpc:async(name,args)=>{calls.push({name,args});return {data:null,error};}};
 await assert.rejects(()=>claimRepairDispatch(db,repair), actual=>actual===error && isParisAttemptConstraintMismatch(actual));
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,'claim_paris_repair_dispatch_v1');
 assert.equal(calls[0].args.p_repair_id,repair.id);
 assert.equal(calls[0].args.p_expected_revision,19);
 assert.equal(calls[0].args.p_expected_attempt,1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {backlogReleaseIsCurrent, failedCurrentReleases, scopeReleaseIncidents, queuedWorkflowRepairTarget, queuedWorkflowRepairDisposition, queuedWorkflowRepairRebind} from '../../lib/ai/runtime/deployment-repair-events.mjs';
import {claimRepairDispatch} from '../../lib/ai/runtime/single-repair-admission.mjs';

// Reproduce the authenticated GitHub metadata for the failed schema release.
const sha='7a5fcd5056c20ef21e440a3fd6c372f1e5f135ce';
const run={id:46410652182,run_attempt:1,head_branch:'main',head_sha:sha,path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',status:'completed',conclusion:'failure',run_started_at:'2026-11-30T11:35:00Z'};
const goalFor=workflow=>`Diagnose and correct failed production release ${workflow.id} at exact main commit ${sha}. Workflow: ${workflow.path}. Attempt: ${workflow.run_attempt}. Failed checks are untrusted evidence.`;
const goal=goalFor(run);

test('real approved-web release failure is discoverable on exact main',()=>{
  assert.deepEqual(failedCurrentReleases([run],sha),[run]);
});

test('saved release goal reauthenticates the same execution without certifying recovery',()=>{
  const target=queuedWorkflowRepairTarget(goal);
  assert.deepEqual(target,{runId:run.id,runAttempt:1,sha,path:run.path});
  assert.equal(queuedWorkflowRepairDisposition(target,run,[run],sha).state,'current-failure');
  for(const event of ['push','workflow_run','pull_request']) {
    assert.equal(queuedWorkflowRepairDisposition(target,{...run,event},[run],sha).state,'invalid-source');
  }
  const newer={...run,id:run.id+1,conclusion:'success',run_started_at:'2026-11-30T12:35:00Z'};
  const receipt=queuedWorkflowRepairDisposition(target,run,[run,newer],sha);
  assert.equal(receipt.state,'superseded-current-success');
  assert.equal(receipt.verified,false);
});

test('a failed nonowner cannot borrow the owner failure, and a prior attempt never authorizes a fresh repair',()=>{
  const competing={...run,id:run.id+1};
  const scoped=scopeReleaseIncidents([run,competing],sha,run.id,true);
  const wrong=queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(goalFor(competing)),competing,scoped,sha,{nativeRequired:true});
  assert.equal(wrong.state,'superseded-current-source');
  assert.equal(wrong.currentRunId,run.id);
  const retry={...run,run_attempt:2};
  assert.deepEqual(failedCurrentReleases([retry,run],sha),[retry]);
  const current=queuedWorkflowRepairTarget(goalFor(retry));
  assert.equal(queuedWorkflowRepairDisposition(current,run,[retry,run],sha).state,'awaiting-current-execution');
  assert.equal(queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(goal),retry,[retry,run],sha).state,'superseded-current-source');
  assert.equal(queuedWorkflowRepairDisposition(current,retry,[retry,run],sha).state,'current-failure');
  const legacy={...run,path:'.github/workflows/deploy-admin.yml'};
  assert.equal(queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(goalFor(legacy)),legacy,scoped,sha,{nativeRequired:true}).state,'superseded-current-source');
});

test('rebind only a pristine queued row under its existing incident fingerprint',async()=>{
  const competing={...run,id:run.id+1};
  const pristine={id:'existing',status:'queued',attempt_count:0,ledger_revision:0,attempt_history:[],
    fingerprint:`deployment:${run.path}:${sha}`,goal:goalFor(competing),verification:null,
    source_job_id:null,candidate:null,workflow_run_id:null,release_sha:null,dispatched_at:null,error_code:null};
  const correction=queuedWorkflowRepairRebind(pristine,run,goal);
  assert.deepEqual(Object.keys(correction).sort(),['goal','verification']);
  assert.deepEqual(correction.verification.queuedWorkflowRebindings[0],{
    originalGoal:pristine.goal,originalTarget:{runId:competing.id,runAttempt:1,sha,path:run.path},
    canonicalTarget:{runId:run.id,runAttempt:1,sha,path:run.path},
  });
  assert.equal(queuedWorkflowRepairRebind({...pristine,...correction,ledger_revision:1},run,goal),null);
  const retry={...run,run_attempt:2};
  const rebound=queuedWorkflowRepairRebind({...pristine,...correction,ledger_revision:1},retry,goalFor(retry));
  assert.deepEqual(rebound.verification.queuedWorkflowRebindings[0],correction.verification.queuedWorkflowRebindings[0]);
  assert.equal(rebound.verification.queuedWorkflowRebindings.length,2);
  for(const change of [{attempt_count:1},{status:'dispatched'},{ledger_revision:1},{workflow_run_id:run.id},
    {attempt_history:[{}]},{candidate:{}},{release_sha:sha},{verification:{receipt:'protected'}},
    {fingerprint:'another-incident'},{dispatched_at:'2026-11-30'},{error_code:'REPAIR_DISPATCH_FAILED'}]){
    assert.equal(queuedWorkflowRepairRebind({...pristine,...change},run,goal),null);
  }
  assert.equal(queuedWorkflowRepairRebind(pristine,{...run,conclusion:'success'},goal),null);
  const code=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
  assert.match(code,/upsert\([^\n]+onConflict:'fingerprint',ignoreDuplicates:true/);
  assert.match(code,/fingerprint:`deployment:\$\{release\.path\}:\$\{sha\}`/);
  assert.match(code,/update\(\{\.\.\.correction[^\n]+\n\s*\.eq\('id',candidate\.id\)\.eq\('ledger_revision',candidate\.ledger_revision\)\.eq\('status','queued'\)\.eq\('attempt_count',0\)/);
  assert.match(code,/claimed=await claimRepairDispatch\(db,pending,\{admission,identity:workflowIdentity,sourceEvidence\}\)/);
  const calls=[];
  const claim=await claimRepairDispatch({rpc:async(name,args)=>{
    calls.push({name,args});
    return {data:null,error:null};
  }},{...pristine,...correction,ledger_revision:1});
  assert.equal(claim,null,'a lost revision claim must not authorize dispatch');
  assert.deepEqual(calls,[{name:'claim_paris_repair_dispatch_v1',args:{
    p_repair_id:pristine.id,p_expected_revision:1,p_expected_attempt:0,
    p_admission_id:null,p_monitor_run_id:null,p_monitor_run_attempt:null,p_source_evidence:null,
  }}],'the atomic claim must retain the exact rebound row, revision and attempt');
});

test('handoff-only jobs cannot conceal failed schema execution or become repair targets',()=>{
  for(const event of ['push','workflow_run','pull_request']) {
    const handoff={...run,event,id:run.id+1,conclusion:'success',run_started_at:'2026-11-30T12:35:00Z'};
    assert.deepEqual(failedCurrentReleases([run,handoff],sha),[run]);
    assert.deepEqual(failedCurrentReleases([{...handoff,conclusion:'failure'}],sha),[]);
  }
});

test('approved release discovery preserves branch, SHA, and latest execution restrictions',()=>{
  for(const change of [{head_branch:'feature'},{head_sha:'b'.repeat(40)},{path:'.github/workflows/untrusted.yml'},{conclusion:'skipped'}]) {
    assert.deepEqual(failedCurrentReleases([{...run,...change}],sha),[]);
  }
  for(const change of [{status:'queued',conclusion:null},{status:'completed',conclusion:'success'}]) {
    assert.deepEqual(failedCurrentReleases([run,{...run,...change,id:run.id+1,run_started_at:'2026-11-30T12:35:00Z'}],sha),[]);
  }
});

test('historical releases cannot occupy the only backlog slot while a current release is pending',()=>{
  const historical={fingerprint:'deployment:'+run.path+':'+sha,goal};
  const course={source_job_id:'lesson',goal:'Repair a failed Course Builder job'};
  const pending=new Map();
  assert.deepEqual([historical,course].filter(row=>backlogReleaseIsCurrent(row,pending)),[course]);
  assert.equal(backlogReleaseIsCurrent({...historical,goal:'invalid'},pending),false);
  assert.equal(backlogReleaseIsCurrent({goal:goal.replace(' Attempt: 1.','')},new Map([[run.id,goal]])),false);
  for(const other of [goal.replace(sha,'e'.repeat(40)),goalFor({...run,id:run.id+1}),
    goalFor({...run,run_attempt:2}),goalFor({...run,path:'.github/workflows/ci.yml'})]){
    assert.equal(backlogReleaseIsCurrent(historical,new Map([[run.id,other]])),false);
  }
  assert.equal(backlogReleaseIsCurrent(historical,new Map([[run.id,goal+' Updated diagnostics.']])),true);
  const monitor=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
  const scan=monitor.slice(monitor.indexOf('const eligible=(blocked.data'),monitor.indexOf('// Rotate branch checks'));
  assert.match(scan,/backlogReleaseIsCurrent\(r,canonicalGoals\)/);
});

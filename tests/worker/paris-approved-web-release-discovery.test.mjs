import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {backlogReleaseIsCurrent, failedCurrentReleases, scopeReleaseIncidents, queuedWorkflowRepairTarget, queuedWorkflowRepairDisposition, queuedWorkflowRepairRebind} from '../../lib/ai/runtime/deployment-repair-events.mjs';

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

test('rebind only a pristine queued row under its existing incident fingerprint',()=>{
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
  assert.match(code,/update\(\{transition_guard:executionGuard\(candidate\),\.\.\.correction,updated_at:new Date\(\)\.toISOString\(\)\}\)\s*\.eq\('id',candidate\.id\)\.eq\('ledger_revision',candidate\.ledger_revision\)\.eq\('status','queued'\)\.eq\('attempt_count',0\)\s*\.select\('id,ledger_revision'\)\.maybeSingle\(\)/);
  assert.match(code,/update\(\{\.\.\.repairDispatchValues\(pending\),transition_guard:executionGuard\(\{\.\.\.pending,status:'queued'\}\)\}\)\.eq\('id',pending\.id\)\.eq\('ledger_revision',pending\.ledger_revision\)\.eq\('status','queued'\)\.eq\('attempt_count',pending\.attempt_count\)\.select\('id,status,ledger_revision'\)\.maybeSingle\(\)/);
});

function queuedRebindHarness(){
  const code=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
  const section=(start,end)=>{
    const from=code.indexOf(start),to=code.indexOf(end,from+start.length);
    assert.ok(from>=0&&to>from,'Expected the exact queued-rebind source boundary');
    assert.equal(code.indexOf(start,from+start.length),-1,'The source boundary must identify one operation');
    return code.slice(from,to);
  };
  const guard=stripTypeScriptTypes(section('function executionGuard(', '\nfunction requireLease('));
  const block=section('     const correction=canonicalGoal?queuedWorkflowRepairRebind(',
    '     // A listing/direct-read disagreement');
  // Execute the production block and its real guard without importing the
  // monitor's service clients. A single loop preserves its continue/break paths.
  return new Function('queuedWorkflowRepairRebind',guard+`
    return async function(db,candidate,canonicalRun,canonicalGoal){
      const sourceRunCache=new Map([[canonicalRun.id,canonicalRun]]);
      const disposition={currentRunId:canonicalRun.id};
      let pending=null,awaitingCurrentWorkflowEvidence=0;
      for(const iteration of [0]){${block}}
      return {pending,awaitingCurrentWorkflowEvidence};
    };
  `)(queuedWorkflowRepairRebind);
}

function queuedRebindDatabase(initial,error=null){
  let row=structuredClone(initial);
  const writes=[];
  return {
    get row(){return row;},writes,
    from(table){
      assert.equal(table,'paris_code_repairs');
      return {update(values){
        const predicates=[];
        const query={
          eq(column,value){predicates.push([column,value]);return query;},
          select(columns){assert.equal(columns,'id,ledger_revision');return query;},
          async maybeSingle(){
            writes.push({values:structuredClone(values),predicates});
            if(error)return {data:null,error};
            if(!predicates.every(([column,value])=>row[column]===value))return {data:null,error:null};
            row={...row,...structuredClone(values),ledger_revision:row.ledger_revision+1};
            return {data:{id:row.id,ledger_revision:row.ledger_revision},error:null};
          },
        };
        return query;
      }};
    },
  };
}

function pristineQueuedRepair(){
  return {id:'existing',status:'queued',attempt_count:0,ledger_revision:0,attempt_history:[],
    fingerprint:`deployment:${run.path}:${sha}`,goal:goalFor({...run,id:run.id+1}),verification:null,
    source_job_id:null,candidate:null,workflow_run_id:null,release_sha:null,dispatched_at:null,error_code:null};
}

test('queued rebind writes the real monitor guard and carries only the returned ledger revision',async()=>{
  const candidate=pristineQueuedRepair(),db=queuedRebindDatabase(candidate);
  const correction=queuedWorkflowRepairRebind(candidate,run,goal);
  const result=await queuedRebindHarness()(db,candidate,run,goal);
  assert.deepEqual(result,{pending:{...candidate,ledger_revision:1},awaitingCurrentWorkflowEvidence:0});
  assert.equal(db.writes.length,1);
  const [{values,predicates}]=db.writes;
  assert.deepEqual(predicates,[['id',candidate.id],['ledger_revision',0],['status','queued'],['attempt_count',0]]);
  assert.deepEqual(Object.keys(values).sort(),['goal','transition_guard','updated_at','verification']);
  assert.deepEqual(values.transition_guard,{id:candidate.id,revision:0,from:'queued',run:null,kind:'monitor'});
  assert.equal(values.goal,goal);
  assert.deepEqual(values.verification,correction.verification);
  assert.ok(Number.isFinite(Date.parse(values.updated_at)));
  for(const field of ['id','status','attempt_count','attempt_history','fingerprint','source_job_id','candidate',
    'workflow_run_id','release_sha','dispatched_at','error_code']){
    assert.deepEqual(db.row[field],candidate[field],field+' must remain unchanged');
  }
  assert.equal(db.row.ledger_revision,1);
  assert.equal(candidate.ledger_revision,0,'The stale input snapshot must not be rebased in place');
});

test('each queued rebind CAS predicate preserves a concurrently changed row and yields no dispatch candidate',async()=>{
  const execute=queuedRebindHarness(),candidate=pristineQueuedRepair();
  for(const change of [{id:'different-row'},{ledger_revision:1},{status:'dispatched'},{attempt_count:1},
    {ledger_revision:1,status:'dispatched',attempt_count:1,workflow_run_id:run.id,verification:{receipt:'protected'}}]){
    const current={...candidate,...change},db=queuedRebindDatabase(current);
    const result=await execute(db,candidate,run,goal);
    assert.deepEqual(result,{pending:null,awaitingCurrentWorkflowEvidence:1});
    assert.equal(db.writes.length,1);
    assert.deepEqual(db.row,current,'A lost compare-and-swap must preserve the entire newer row');
  }
});

test('queued rebind never writes a nonpristine snapshot or hides a database rejection',async()=>{
  const execute=queuedRebindHarness(),candidate=pristineQueuedRepair();
  for(const change of [{attempt_count:1},{status:'dispatched'},{ledger_revision:1},{workflow_run_id:run.id},
    {attempt_history:[{}]},{candidate:{}},{release_sha:sha},{verification:{receipt:'protected'}},
    {fingerprint:'another-incident'},{dispatched_at:'2026-11-30'},{error_code:'REPAIR_DISPATCH_FAILED'}]){
    const current={...candidate,...change},db=queuedRebindDatabase(current);
    assert.deepEqual(await execute(db,current,run,goal),{pending:null,awaitingCurrentWorkflowEvidence:0});
    assert.equal(db.writes.length,0);
    assert.deepEqual(db.row,current);
  }
  const error=Error('PARIS_EXECUTION_GUARD_REJECTED'),db=queuedRebindDatabase(candidate,error);
  await assert.rejects(execute(db,candidate,run,goal),caught=>caught===error);
  assert.equal(db.writes.length,1);
  assert.deepEqual(db.row,candidate);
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

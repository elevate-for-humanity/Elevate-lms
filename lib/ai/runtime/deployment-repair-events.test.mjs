import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {failedCurrentReleases,failedReleaseJobObservations,queuedWorkflowRepairTarget,queuedWorkflowRepairDisposition,formatFailedReleaseChecks,scopeReleaseIncidents,unclaimedReleaseFailureObservations,authenticateUnclaimedReleaseObservation} from './deployment-repair-events.mjs';
import {repairWorkflowTarget} from '../../devstudio/paris-workflow-target.mjs';
const sha='a'.repeat(40);
const failure={id:1,run_attempt:1,head_branch:'main',head_sha:sha,path:'.github/workflows/deploy-google-lms-trigger.yml',event:'workflow_dispatch',status:'completed',conclusion:'failure',run_started_at:'2026-11-04T19:40:00Z'};
test('a failed current release is actionable, unlike dispatch success, stale source or unrelated workflows',()=>{
 assert.deepEqual(failedCurrentReleases([failure],sha),[failure]);
 for(const change of [{head_branch:'feature'},{head_sha:'b'.repeat(40)},{path:'.github/workflows/untrusted.yml'},{event:'push'},{conclusion:'success'},{status:'in_progress',conclusion:null}])
  assert.deepEqual(failedCurrentReleases([{...failure,...change}],sha),[]);
 assert.deepEqual(failedCurrentReleases([failure],''),[]);
});
test('the actual latest release attempt supersedes a failure, but a push dispatcher cannot hide it',()=>{
 assert.deepEqual(failedCurrentReleases([failure,{...failure,id:2,event:'push',conclusion:'success'}],sha),[failure]);
 for(const update of [{conclusion:'success',status:'completed'},{conclusion:null,status:'in_progress'}])
  assert.deepEqual(failedCurrentReleases([failure,{...failure,...update,run_attempt:2,run_started_at:'2026-11-04T20:00:00Z'}],sha),[]);
});
test('the Course Builder push executes a real release and is monitored',()=>{
 const worker={...failure,event:'push',path:'.github/workflows/deploy-google-course-worker.yml'};
 assert.deepEqual(failedCurrentReleases([worker],sha),[worker]);
});
test('failed production verification and main CI enter repair; skipped notifications and PRs do not erase the evidence',()=>{
 for(const [path,event] of [['ci.yml','push'],['registered-apprenticeship-e2e.yml','workflow_run'],['verify-paris-production-authorization.yml','workflow_dispatch'],['deploy-google-store-runtime.yml','workflow_dispatch']]) {
  const run={...failure,path:'.github/workflows/'+path,event};
  assert.deepEqual(failedCurrentReleases([run,{...run,id:2,conclusion:'skipped'}],sha),[run]);
  assert.deepEqual(failedCurrentReleases([{...run,event:'pull_request'}],sha),[]);
 }
});

test('failed main integrity, predeploy and course authority gates create repairs, not PR failures',()=>{
 for(const workflow of ['integrity-gate.yml','predeploy-check.yml','course-factory-authority.yml','lockfile-check.yml']){
  const run={...failure,path:'.github/workflows/'+workflow,event:'push'};
  assert.deepEqual(failedCurrentReleases([run],sha),[run]);
  assert.deepEqual(failedCurrentReleases([{...run,event:'pull_request'}],sha),[]);
  assert.deepEqual(failedCurrentReleases([{...run,head_branch:'feature'}],sha),[]);
  assert.deepEqual(failedCurrentReleases([{...run,conclusion:'cancelled'}],sha),[]);
 }
});
test('a newer success or pending run suppresses an older failing gate',()=>{
 const run={...failure,path:'.github/workflows/integrity-gate.yml',event:'push'};
 for(const update of [
  {status:'completed',conclusion:'success'},
  {status:'in_progress',conclusion:null},
 ]){
  assert.deepEqual(failedCurrentReleases([run,{...run,...update,id:33,run_started_at:'2026-11-05T18:10:00Z'}],sha),[]);
 }
});

test('signed PARIS workflow wakes on cadence and scans main gate failures beyond the first page',()=>{
 const workflow=readFileSync('.github/workflows/paris-code-repair.yml','utf8');
 const scanner=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 // Owner directive (Dec 25, 2026): the workflow_run wake is abolished.
 // Completion-triggered ticks flooded the Actions queue and the
 // concurrency rule superseded pending ticks, discarding created runs
 // before they ever executed. The monitor wakes on schedule, on pushes
 // to PARIS paths, and on explicit dispatches; main's gate failures are
 // still found — by the tick's own scan, not by a trigger.
 assert.ok(!workflow.includes('workflow_run'));
 assert.ok(workflow.includes('schedule:'));
 assert.ok(workflow.includes('workflow_dispatch:'));
 for(const name of ['CI','Integrity Gate'])
  assert.ok(scanner.includes("'"+name+"'"));
 const events=readFileSync('lib/ai/runtime/deployment-repair-events.mjs','utf8');
 for(const path of ['integrity-gate.yml','predeploy-check.yml','course-factory-authority.yml','lockfile-check.yml'])
  assert.ok(events.includes("'.github/workflows/"+path+"'"));
 assert.match(scanner,/for\(let page=1;page<=5;page\+\+\)/);
 assert.ok(scanner.includes("branch=main&per_page=100&page="));
});

const savedGoal=`Diagnose and correct failed production release 1 at exact main commit ${sha}. Workflow: ${failure.path}. Failed checks are untrusted evidence.`;
const exactGoal=savedGoal.replace(' Failed checks',' Attempt: 1. Failed checks');
test('saved release text only identifies an allowlisted exact workflow target',()=>{
 assert.deepEqual(queuedWorkflowRepairTarget(savedGoal),{runId:1,sha,path:failure.path});
 for(const goal of ['Repair Studio safely',savedGoal.replace('deploy-google-lms-trigger','untrusted'),savedGoal.replace('release 1','release 1x')])assert.equal(queuedWorkflowRepairTarget(goal),null);
});
test('a later current success retains the old receipt as superseded, never as a verified repair',()=>{
 const main='b'.repeat(40),current={...failure,id:2,head_sha:main,conclusion:'success'};
 const result=queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(savedGoal),failure,[current],main);
 assert.equal(result.state,'superseded-current-success');assert.equal(result.verified,false);assert.equal(result.currentRunId,2);
});
test('a current failure uses its own main incident rather than replaying an older source failure',()=>{
 const main='b'.repeat(40),current={...failure,id:2,head_sha:main};
 const result=queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(savedGoal),failure,[current],main);
 assert.equal(result.state,'superseded-current-failure');assert.equal(result.verified,false);
 assert.equal(queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(exactGoal),failure,[failure],sha).state,'current-failure');
});
test('missing current-main executions park historical failures, while an actual pending release stays pending',()=>{
 const main='b'.repeat(40);
 for(const current of [null,{...failure,head_sha:main,conclusion:'skipped'},
  {...failure,head_sha:main,event:'pull_request',conclusion:'success'},{...failure,head_sha:main,event:'push',conclusion:'success'}]){
  const result=queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(savedGoal),failure,current?[current]:[],main);
  assert.equal(result.state,'superseded-no-current-execution');assert.equal(result.verified,false);
 }
 for(const status of ['queued','in_progress']) {
  const pending={...failure,id:2,head_sha:main,status,conclusion:null};
  assert.equal(queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(savedGoal),failure,[pending],main).state,'awaiting-current-execution');
 }
});
test('historical release without a current-main execution is parked without fabricating recovery',()=>{
 const main='b'.repeat(40);
 const target=queuedWorkflowRepairTarget(savedGoal);
 const result=queuedWorkflowRepairDisposition(target,failure,[],main);
 assert.equal(result.state,'superseded-no-current-execution');
 assert.equal(result.verified,false);
 assert.equal(result.sourceRunId,1);
 assert.equal(result.currentMainSha,main);
 // The original SHA is still actionable only with authenticated current
 // failure evidence. Missing evidence on the SAME SHA keeps the queue waiting.
 assert.equal(queuedWorkflowRepairDisposition(target,failure,[],sha).state,'awaiting-current-execution');
});
test('untrusted saved run IDs, SHAs and paths cannot supply source authority',()=>{
 for(const change of [{id:123},{head_sha:'c'.repeat(40)},{head_branch:'feature'},{path:'.github/workflows/untrusted.yml'},
  {event:'pull_request'}]){
  assert.equal(queuedWorkflowRepairDisposition(queuedWorkflowRepairTarget(savedGoal),{...failure,...change},[failure],sha).state,'invalid-source');
 }
});
test('missing or conflicting run-attempt evidence never authorizes the queued incident',()=>{
 const exact=queuedWorkflowRepairTarget(exactGoal);
 const legacy=queuedWorkflowRepairTarget(savedGoal);
 const retry={...failure,run_attempt:2};
 assert.equal(queuedWorkflowRepairDisposition(legacy,failure,[failure],sha).state,'superseded-current-source');
 assert.equal(queuedWorkflowRepairDisposition(exact,failure,[failure,retry],sha).state,'awaiting-current-execution');
 assert.equal(queuedWorkflowRepairDisposition(exact,retry,[failure,retry],sha).state,'superseded-current-source');
 for(const direct of [{...failure,run_attempt:undefined},{...failure,status:'in_progress',conclusion:null},{...failure,conclusion:'success'}]){
  assert.equal(queuedWorkflowRepairDisposition(exact,direct,[failure],sha).state,'awaiting-current-execution');
 }
});
test('current workflow dependency waiting is explicit and does not erase attempt history or manufacture release success',()=>{
 const code=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 const section=code.slice(code.indexOf('const target=queuedWorkflowRepairTarget(candidate.goal)'),code.indexOf('const source=await db.from',code.indexOf('const target=queuedWorkflowRepairTarget(candidate.goal)')));
 assert.match(section,/sourceRunCache/);
 // Supersession immunity (owner order, Jan 1, 2027) replaced the
 // Dec 23, 2026 superseded write-off in this section: a superseded
 // source is routed by queuedWorkflowSupersessionAction and the
 // repair is HELD queued with its re-derived evidence recorded
 // (SOURCE_WORKFLOW_SUPERSEDED_HELD) — never settled as the terminal
 // SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED, which must not
 // reappear anywhere in this disposition path.
 assert.match(section,/queuedWorkflowSupersessionAction/);
 assert.match(section,/SOURCE_WORKFLOW_SUPERSEDED_HELD/);
 assert.doesNotMatch(section,/SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED/);
 // Owner cure (Dec 23, 2026): the workflow dispositions settle through
 // failRepairTerminal; its compare-and-swap fences the attempt count
 // and ledger revision, so no disposition here can erase attempt
 // history either.
 assert.match(section,/failRepairTerminal\(candidate/);
 const helper=code.slice(code.indexOf('async function failRepairTerminal'),code.indexOf('export async function enqueueParisRepair'));
 assert.match(helper,/\.eq\('attempt_count',snapshot\.attempt_count\)/);
 assert.match(helper,/\.eq\('ledger_revision',snapshot\.ledger_revision\)/);
 assert.match(helper,/status:'failed'/);
 assert.doesNotMatch(section,/attempt_count\s*:|release_sha\s*:|status:'verified'/);
 assert.match(code,/CURRENT_WORKFLOW_EVIDENCE_PENDING/);
});

test('all queued PARIS disposition writes detect zero-row lost-CAS instead of silently discarding concurrent ownership',()=>{
 const code=readFileSync('lib/ai/runtime/code-repair.ts','utf8');
 const start=code.indexOf("const queued=await db.from('paris_code_repairs')");
 const end=code.indexOf("if(pendingCandidates.length===0)return",start);
 assert.ok(start>=0&&end>start,'locate queued repair dispatch block');
 const section=code.slice(start,end);
 // Owner cure (Dec 23, 2026) as amended by supersession immunity
 // (owner order, Jan 1, 2027): the scan's terminal failRepairTerminal
 // settlements are invalid-count/replay and invalid-source (twice:
 // the no-target branch and the invalid-source supersession action).
 // A superseded source is NOT a terminal settlement anymore — the
 // repair stays queued through the guarded `retained` hold write
 // below (SOURCE_WORKFLOW_SUPERSEDED_HELD), so the retired write-off
 // code must not appear as a disposition here. Every write detects a
 // zero-row lost compare-and-swap instead of silently discarding
 // concurrent ownership.
 const terminalWrites=[...section.matchAll(/const failed=await failRepairTerminal\(candidate,\{([\s\S]*?)\}\);\s*if\(!failed\)throw Error\('PARIS_REPAIR_DISPOSITION_LOST_CAS'\)/g)];
 assert.equal(terminalWrites.length,3);
 assert.match(terminalWrites[0][1],/PARIS_REPAIR_ATTEMPT_COUNT_INVALID/);
 assert.match(terminalWrites[1][1],/SOURCE_WORKFLOW_EVIDENCE_INVALID/);
 assert.match(terminalWrites[2][1],/SOURCE_WORKFLOW_EVIDENCE_INVALID/);
 assert.match(section,/SOURCE_WORKFLOW_SUPERSEDED_HELD/);
 assert.doesNotMatch(section,/errorCode:'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED'/);
 const writes=[...section.matchAll(/const (retained)=await db\.from\('paris_code_repairs'\)\.update\(([\s\S]*?)\.select\('id'\)\.maybeSingle\(\);\s*if\(\1\.error\)throw \1\.error;\s*if\(!\1\.data\?\.id\)throw Error\('PARIS_REPAIR_DISPOSITION_LOST_CAS'\)/g)];
 // Two guarded hold writes keep repairs queued with their disposition
 // recorded: the supersession hold (immunity, Jan 1, 2027) and the
 // course-source disposition hold (Dec 23, 2026). The loop below
 // fences each one individually.
 assert.deepEqual(writes.map(match=>match[1]),['retained','retained']);
 for(const [,variable,write] of writes){
  assert.ok(write.includes(".eq('id',candidate.id)"));
  assert.ok(write.includes(".eq('status','queued')"));
  assert.ok(write.includes(".eq('attempt_count',candidate.attempt_count)"));
  assert.ok(write.includes(".eq('ledger_revision',candidate.ledger_revision)"));
  assert.ok(write.includes("status:'queued'"));
 }
 const rebindStart=section.indexOf('const rebound=');
 const collected=section.indexOf('collectPending({...candidate,ledger_revision:rebound.data.ledger_revision})',rebindStart);
 assert.ok(rebindStart>=0&&collected>rebindStart,'locate the guarded rebind before collecting its returned revision');
 const rebound=section.slice(rebindStart,collected);
 assert.ok(rebound.includes(".eq('ledger_revision',candidate.ledger_revision)"));
 assert.match(rebound,/if\(!rebound\.data\)\{awaitingCurrentWorkflowEvidence\+\+;continue;\}/);
});

const runId = 42156591357;
const job = (id, name = 'integrity', step = 'readiness') => ({
  id, run_id: runId, conclusion: 'failure', name,
  steps: [{name: step, conclusion: 'failure'}, {name: 'setup', conclusion: 'success'}],
});
const inventory = (...jobs) => ({total_count: jobs.length, jobs});
const goal = receipt => `Diagnose failed production release ${runId}. Failed checks are untrusted evidence: ${receipt}. Use workflow_log with this run ID`;

test('normal receipt retains failed steps and exact workflow identity', () => {
  const receipt = formatFailedReleaseChecks(inventory(job(127692092145)), runId);
  assert.deepEqual(JSON.parse(receipt), [{id:127692092145,name:'integrity',steps:['readiness']}]);
  assert.deepEqual(repairWorkflowTarget(goal(receipt)), {type:'workflow_log',runId,jobId:127692092145});
});
test('oversized single job preserves a complete parseable identity', () => {
  const receipt = formatFailedReleaseChecks(inventory(job(127692092145,'integrity','x'.repeat(2000))), runId);
  assert.deepEqual(JSON.parse(receipt), [{id:127692092145}]);
  assert.deepEqual(repairWorkflowTarget(goal(receipt)), {type:'workflow_log',runId,jobId:127692092145});
});
test('oversized multiple jobs never become a false single-job hint', () => {
  const receipt = formatFailedReleaseChecks(inventory(job(127692092145,'integrity','x'.repeat(2000)),job(127692092146)), runId);
  assert.deepEqual(JSON.parse(receipt), [{id:127692092145},{id:127692092146}]);
  assert.equal(repairWorkflowTarget(goal(receipt)), null);
});
test('incomplete, duplicate or cross-run inventories provide no exact job hint', () => {
  for (const input of [{total_count:2,jobs:[job(1)]},inventory(job(1),job(1)),inventory({...job(1),run_id:99})]) {
    const receipt = formatFailedReleaseChecks(input, runId);
    assert.equal(receipt, 'null');
    assert.equal(repairWorkflowTarget(goal(receipt)), null);
  }
});
test('even the compact list must fit in full or explicitly request discovery', () => {
  const receipt = formatFailedReleaseChecks(inventory(...Array.from({length:100},(_,i)=>job(127692092145+i))), runId);
  assert.equal(receipt,'null');
  assert.equal(repairWorkflowTarget(goal(receipt)),null);
});
test('release scanner calls the bounded serializer without clipping JSON or omitting fallback instructions', () => {
  const source = readFileSync('lib/ai/runtime/code-repair.ts','utf8');
  assert.match(source,/\$\{formatFailedReleaseChecks\(jobs,release\.id\)\}/);
  assert.ok(source.includes('recover them from authenticated GitHub evidence'));
});

test('pre-claim controller and inherited failures stay visible as diagnosis, never owned releases',()=>{
 const repo={full_name:'elevate-for-humanity/Elevate-lms'};
 const inherited={...failure,head_repository:repo};
 const controller={...inherited,id:9,path:'.github/workflows/release-approved-google-web.yml'};
 assert.deepEqual(unclaimedReleaseFailureObservations([inherited,controller],sha),[inherited,controller]);
 assert.deepEqual(scopeReleaseIncidents([inherited,controller],sha,undefined,true),[]);
 assert.equal(authenticateUnclaimedReleaseObservation(controller,controller,sha),true);
 assert.equal(authenticateUnclaimedReleaseObservation(controller,{...controller,run_attempt:2},sha),false);
 assert.equal(authenticateUnclaimedReleaseObservation(controller,{...controller,head_repository:{full_name:'unrelated/repo'}},sha),false);
 assert.deepEqual(unclaimedReleaseFailureObservations([{...controller,head_sha:'b'.repeat(40)}],sha),[]);
});
test('a failed job inside a still-running release is observed even when its SHA is no longer current',()=>{
 const now=Date.parse('2026-12-25T18:00:00Z');
 const run={id:51824084823,run_attempt:1,head_branch:'main',head_sha:'e'.repeat(40),
  path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',
  status:'in_progress',conclusion:null,created_at:'2026-12-25T17:45:51Z'};
 const jobs={jobs:[
  {id:160215567245,status:'completed',conclusion:'failure',name:'Deploy and verify Marketing on Google',
   steps:[{name:'Verify Marketing config bindings',conclusion:'failure'},{name:'Deploy',conclusion:'success'}]},
  {id:160215567246,status:'in_progress',conclusion:null,name:'Deploy LMS',steps:[]},
  {id:160215567247,status:'completed',conclusion:'success',name:'Deploy Admin',steps:[]}]};
 assert.deepEqual(failedReleaseJobObservations([run],{51824084823:jobs},now),[
  {runId:51824084823,runAttempt:1,sha:'e'.repeat(40),jobId:160215567245,
   jobName:'Deploy and verify Marketing on Google',failedSteps:['Verify Marketing config bindings']}]);
 // The run-level intake sees nothing here: the run has not completed.
 assert.deepEqual(failedCurrentReleases([run],'e'.repeat(40)),[]);
 // Outside the window, on a non-controller path, or from a PR: no observation.
 assert.deepEqual(failedReleaseJobObservations([run],{51824084823:jobs},now+7*60*60*1000),[]);
 assert.deepEqual(failedReleaseJobObservations([{...run,path:'.github/workflows/ci.yml'}],{51824084823:jobs},now),[]);
 assert.deepEqual(failedReleaseJobObservations([{...run,event:'pull_request'}],{51824084823:jobs},now),[]);
});

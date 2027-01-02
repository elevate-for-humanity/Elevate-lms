import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleRepairEvents,repairIncidentFingerprint,plannerLoopSettlingEvidence,PLANNER_REPEATED_INSPECTION_ERROR,validationPassed,repairDeploymentState,repairFingerprint,canRetryRepair,canRetryHealthyProviderRepair,canResumeLegacyCpuEdit,canResumeContextBudgetRepair,canResumeZeroWritePlannerRepair,canResumeStrategyExhaustedPlannerRepair,servingBuildCarriesTargetingFix,PLANNER_TARGETING_FIX_MERGE_SHA,canResumeDeliverableGateRepair,servingBuildCarriesDeliverableFix,canDispatchParisRepairAttempt,nextRepairDeployment,courseDefectDisposition,protectedMergeDispatchFailure,protectedMergeObservationTitle,protectedMergeDispatchObservation,prebuiltCandidateCompletion,normaliseRawTransportErrorCode,namespacedParisRepairErrorCode,PARIS_REPAIR_TIMEOUT_ERROR_CODE,maxConcurrentParisRepairs,PARIS_MAX_CONCURRENT_REPAIRS_DEFAULT,PARIS_MAX_CONCURRENT_REPAIRS_LIMIT,PARIS_REPAIR_AT_CAPACITY,inFlightRepairTimedOut,stalledRepairDisposition,repairRunsSettled,jobsSettledConclusion,isRepairHousekeepingJob,hasVerifiedCourseDeploymentJobs,STALLED_RUN_JOBS_SETTLE_GRACE_MS,candidateValidationBaseDecision,inProcessValidationReceipt} from './code-repair-policy.mjs';
const event=(status,category='quality',time=1)=>({operation:'video.render',status,failure_category:category,created_at:new Date(time*1000).toISOString()});
test('context-budget recovery is once-only and never resumes written, released or retired repairs',()=>{
 const repair={status:'blocked',attempt_count:2,error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT'};
 assert.equal(canResumeContextBudgetRepair(repair),true);
 for(const change of [{attempt_count:3},{status:'queued'},{release_sha:'release'},{candidate:{branch:{sha:'written'}}},{verification:{reconciliation:{replay:false}}},{attempt_history:[{retryReason:'bounded-context-budget-recovery'}]},{error_code:'PARIS_PATCH_FAILED: authentication_failed'}])
  assert.equal(canResumeContextBudgetRepair({...repair,...change}),false);
 const checkpoint={writes:0,commits:[],changedFiles:[],headSha:'base',baseSha:'base'};
 assert.equal(canResumeContextBudgetRepair({...repair,candidate:{kind:'planner-checkpoint',checkpoint}}),true);
 for(const change of [{writes:1},{commits:['commit']},{changedFiles:['file']},{headSha:'written'},{complete:true}])
  assert.equal(canResumeContextBudgetRepair({...repair,candidate:{kind:'planner-checkpoint',checkpoint:{...checkpoint,...change}}}),false);
});
test('the first unresolved quality/code failure triggers repair; billing, credentials and recovered incidents do not',()=>{
 assert.equal(eligibleRepairEvents([event('failed'),event('failed'),event('failed')]).length,1);
 assert.equal(eligibleRepairEvents([event('failed')]).length,1);
 assert.equal(eligibleRepairEvents([event('failed','quality',1),event('failed','billing',2)]).length,0);
 assert.equal(eligibleRepairEvents([event('failed','quality',1),event('failed','auth',2)]).length,0);
 for(const events of [[event('failed','billing'),event('failed','billing'),event('failed','billing')],[event('failed'),event('failed'),event('failed'),event('completed','quality',2)]])assert.equal(eligibleRepairEvents(events).length,0);
});
test('an unrecovered incident fingerprint anchors to its opening failure event, never the bare word unrecovered',()=>{
 const identified=(status,time,id,category='quality')=>({operation:'video.render',status,failure_category:category,created_at:new Date(time*1000).toISOString(),id});
 const [incident]=eligibleRepairEvents([identified('failed',3,'c'),identified('failed',2,'b'),identified('failed',1,'a')]);
 assert.equal(incident.incidentAnchor,'a');
 assert.equal(incident.incidentRecovered,false);
 assert.equal(incident.recoveryAnchor,'a');
 assert.equal(repairIncidentFingerprint(incident),'video.render:quality:incident:a');
 // A newer failure in the same incident does not re-key it.
 const [again]=eligibleRepairEvents([identified('failed',4,'d'),identified('failed',3,'c'),identified('failed',2,'b'),identified('failed',1,'a')]);
 assert.equal(repairIncidentFingerprint(again),'video.render:quality:incident:a');
 // Without event ids the anchor falls back to the opening failure's timestamp.
 const [anonymous]=eligibleRepairEvents([event('failed','quality',3),event('failed','quality',1)]);
 assert.equal(anonymous.incidentAnchor,new Date(1000).toISOString());
 assert.equal(repairIncidentFingerprint(anonymous),`video.render:quality:incident:${new Date(1000).toISOString()}`);
});
test('a post-recovery incident anchors to its own opening failure and keeps the boundary as data',()=>{
 const identified=(status,time,id,category='quality')=>({operation:'video.render',status,failure_category:category,created_at:new Date(time*1000).toISOString(),id});
 const [incident]=eligibleRepairEvents([identified('failed',5,'e'),identified('completed',4,'x'),identified('failed',3,'a')]);
 assert.equal(incident.incidentAnchor,'e');
 assert.equal(incident.incidentRecovered,true);
 assert.equal(incident.recoveryAnchor,'x');
 assert.equal(repairIncidentFingerprint(incident),'video.render:quality:incident:e');
});
test('the planner-loop settling check stays pending until a fix-carrying execution exists, then decides on recurrence',()=>{
 const fixBuild={sha:'1b8b99348a99bc6b97e38d69d099fff26685ce55',comparisonStatus:'ahead'};
 const runs=[{created_at:'2026-12-25T00:00:00.000Z'}];
 assert.equal(plannerLoopSettlingEvidence({executionRuns:runs,repairs:[],servingBuild:null}).state,'pending');
 assert.equal(plannerLoopSettlingEvidence({executionRuns:runs,repairs:[],servingBuild:{sha:fixBuild.sha,comparisonStatus:'behind'}}).state,'pending');
 assert.equal(plannerLoopSettlingEvidence({executionRuns:[],repairs:[],servingBuild:fixBuild}).reason,'NO_EXECUTION_RUNS');
 assert.equal(plannerLoopSettlingEvidence({executionRuns:[{created_at:'not-a-date'}],repairs:[],servingBuild:fixBuild}).state,'pending');
 assert.deepEqual(plannerLoopSettlingEvidence({executionRuns:runs,repairs:[],servingBuild:fixBuild}),
  {state:'settled',outcome:'not-reproduced',firstExecutionAt:'2026-12-25T00:00:00.000Z'});
 // A recurrence recorded before the first execution is the historical era, not a reproduction.
 assert.equal(plannerLoopSettlingEvidence({executionRuns:runs,servingBuild:fixBuild,
  repairs:[{id:'old',error_code:PLANNER_REPEATED_INSPECTION_ERROR,created_at:'2026-12-24T00:00:00.000Z'}]}).outcome,'not-reproduced');
 assert.deepEqual(plannerLoopSettlingEvidence({executionRuns:runs,servingBuild:fixBuild,
  repairs:[{id:'r1',error_code:PLANNER_REPEATED_INSPECTION_ERROR,created_at:'2026-12-26T00:00:00.000Z'}]}),
  {state:'settled',outcome:'reproduced',repairId:'r1',firstExecutionAt:'2026-12-25T00:00:00.000Z'});
});
test('queued or skipped validation cannot authorize publication',()=>{
 for(const conclusion of ['failure','skipped',null])assert.equal(validationPassed([{name:'validate',status:'completed',conclusion}]),false);
 assert.equal(validationPassed([{name:'validate',status:'completed',conclusion:'success'}]),true);
});
test('a recovered incident cannot supply failures for a new repair',()=>{
 const history=[event('failed','quality',1),event('failed','quality',2),event('failed','quality',3),event('completed','quality',4)];
 assert.equal(eligibleRepairEvents([...history,event('failed','quality',5)]).length,1);
 assert.equal(eligibleRepairEvents([...history,event('failed','quality',5),event('failed','quality',6)]).length,1);
 assert.equal(eligibleRepairEvents([...history,event('failed','quality',5),event('failed','quality',6),event('failed','quality',7)]).length,1);
});
test('push dispatch success and an unrelated commit never count as deployed repair',()=>{
 const names=['Deploy Admin','Deploy LMS automatically on Google','Deploy Google Marketing on trigger','Deploy Google Course Builder on source changes'];
 const runs=names.map((name,index)=>({id:index+100,name,head_sha:'a',event:'workflow_dispatch',status:'completed',conclusion:'success'}));
 assert.equal(repairDeploymentState(runs,'a'),'passed');
 assert.equal(repairDeploymentState(runs,'b'),'pending');
 assert.equal(repairDeploymentState(runs.map(r=>({...r,event:'push'})),'a'),'pending');
 assert.equal(repairDeploymentState(runs.map((r,i)=>i? r:{...r,conclusion:'failure'}),'a'),'failed');
 for(const conclusion of ['cancelled','timed_out','skipped'])assert.equal(repairDeploymentState(runs.map((r,i)=>i?r:{...r,conclusion}),'a'),'failed');
 assert.notEqual(repairFingerprint('render','quality','a'),repairFingerprint('render','quality','b'));
});

test('failed patch validation has one evidence-based retry; deployed or protected failures never replay',()=>{
 const repair={status:'blocked',attempt_count:1,candidate:{branch:{sha:'a'}},error_code:'PATCH_OR_VALIDATION_FAILED_SEE_WORKFLOW'};
 assert.equal(canRetryRepair(repair),true);
 for(const change of [{attempt_count:2},{release_sha:'deployed'},{error_code:'PARIS_GITHUB_HTTP_403'},{candidate:null},{status:'validating'}])assert.equal(canRetryRepair({...repair,...change}),false);
});

test('only confirmed bounded dispatch failures can retry without a patch candidate',()=>{
 const repair={status:'blocked',attempt_count:1,candidate:null,release_sha:null};
 assert.equal(canRetryRepair({...repair,error_code:'REPAIR_DISPATCH_FAILED'}),true);
 assert.equal(canRetryRepair({...repair,error_code:'REPAIR_DISPATCH_NOT_CLAIMED'}),false);
 assert.equal(canRetryRepair({...repair,error_code:'REPAIR_DISPATCH_FAILED_UNCONFIRMED'}),false);
 assert.equal(canRetryRepair({...repair,error_code:'PARIS_GITHUB_HTTP_403'}),false);
 assert.equal(canRetryRepair({...repair,attempt_count:2,error_code:'REPAIR_DISPATCH_FAILED'}),false);
});

test('repairs deploy one service at a time and never repeat an accepted dispatch',()=>{
 assert.equal(nextRepairDeployment([],'sha',[]),'deploy-admin.yml');
 assert.equal(nextRepairDeployment([],'sha',['deploy-admin.yml']),null);
 const admin={name:'Deploy Admin',head_sha:'sha',event:'workflow_dispatch',status:'in_progress',conclusion:null};
 assert.equal(nextRepairDeployment([admin],'sha',[]),null);
 assert.equal(nextRepairDeployment([{...admin,status:'completed',conclusion:'success'}],'sha',['deploy-admin.yml']),'deploy-google-lms-trigger.yml');
});

test('PARIS retains unresolved code defects across new worker leases without bypassing completion',()=>{
 const source={id:'old',build_id:'build',status:'failed',last_error:'ULTIMATE_VIDEO_RENDER_FAILED:PICTURE_CUE_NOT_ALIGNED_TO_SPEECH'};
 const latest={id:'new',build_id:'build',status:'running'};
 const build={id:'build',status:'running',profile:{ownerPaused:false},findings:[{code:'ULTIMATE_VIDEO_RENDER_FAILED',message:'PICTURE_CUE_NOT_ALIGNED_TO_SPEECH'}]};
 assert.equal(courseDefectDisposition({source,latest,build}),'repair');
 assert.equal(courseDefectDisposition({source,latest:{...latest,status:'completed'},build}),'acceptance_pending');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,findings:[]}}),'evidence_required');
 assert.equal(courseDefectDisposition({source,latest:{...latest,status:'completed'},build:{...build,findings:[]}}),'acceptance_pending');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'published'}}),'blocked');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,profile:{ownerPaused:true}}}),'blocked');
 assert.equal(courseDefectDisposition({source,latest:{...latest,build_id:'another'},build}),'blocked');
});

test('owned model timeout recovery is bounded and never retries source-linked or retired repairs',()=>{
 const base={status:'blocked',attempt_count:1,source_job_id:null,release_sha:null,candidate:null,
  error_code:'PARIS_PATCH_FAILED: Configured AI provider "elevate" failed; repair that provider before retrying: The operation was aborted due to timeout'};
 assert.equal(canRetryHealthyProviderRepair(base),true);
 // Source-linked retries require a separate live stage/build/owner fence.
 assert.equal(canRetryHealthyProviderRepair({...base,source_job_id:'job-id'}),true);
 for (const reason of [
  'Owned model connection is unavailable. Verify the selected private CPU endpoint before retrying.',
  'OWNED_MODEL_TEMPORARILY_UNAVAILABLE:request_failed',
  // A gateway fault that exhausted the in-loop transient retries is retryable,
  // never a permanent "no verifiable repository change".
  'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',
  // The bare not-ready verdict: the model was busy or cold, not broken.
  // The fresh-probe gate on the resume path is what keeps a genuinely
  // broken configuration from requeueing (owner order, Dec 27, 2026).
  'OWNED_MODEL_NOT_READY',
 ]) assert.equal(canRetryHealthyProviderRepair({...base,error_code:'PARIS_PATCH_FAILED: '+reason}),true);
 assert.equal(canRetryHealthyProviderRepair({...base,error_code:'PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY:authentication_failed'}),false);
 for(const change of [
  {attempt_count:2},{status:'queued'},
  {release_sha:'deployed'},{candidate:{branch:{sha:'candidate'}}},
  {verification:{reconciliation:{replay:false}}},{error_code:'PARIS_PATCH_FAILED: GitHub code search failed: 401'},
 ]){
  assert.equal(canRetryHealthyProviderRepair({...base,...change}),false);
 }
});

test('the reduced CPU edit budget can resume only an unmodified legacy checkpoint with its own timed-out model call',()=>{
 const checkpoint={writes:0,commits:[],changedFiles:[],headSha:'base',baseSha:'base',nextTurn:6,observations:['READ lib/example.ts']};
 const repair={id:'repair',status:'blocked',attempt_count:2,candidate:{kind:'planner-checkpoint',checkpoint},
  error_code:'PARIS_PATCH_FAILED: Configured AI provider "elevate" failed; repair that provider before retrying: The operation was aborted due to timeout',
  verification:{providerRecoveryPreflight:{ownedModelVerified:true,githubRepositoryRead:true,workflowEnabled:true,checkedAt:'2026-11-03T10:00:00Z'}}};
 const timeout={operation:'ai.chat',status:'failed',provider:'elevate',failure_category:'transient',duration_ms:211000,correlation_id:'repair',created_at:'2026-11-03T10:08:00Z'};
 assert.equal(canResumeLegacyCpuEdit(repair,[timeout],'cpu'),true);
 for(const change of [{attempt_count:3},{source_job_id:'job'},{release_sha:'release'},{verification:{}},{status:'patching'}])
  assert.equal(canResumeLegacyCpuEdit({...repair,...change},[timeout],'cpu'),false);
 for(const change of [{boundedCpuEdits:true},{nextTurn:14},{complete:true},{commits:['commit']},{writes:1},{changedFiles:['file']},{headSha:'new'}])
  assert.equal(canResumeLegacyCpuEdit({...repair,candidate:{...repair.candidate,checkpoint:{...checkpoint,...change}}},[timeout],'cpu'),false);
 for(const change of [{duration_ms:1},{provider:'other'},{failure_category:'auth'},{correlation_id:'unrelated'},{created_at:'2026-11-03T09:00:00Z'}])
  assert.equal(canResumeLegacyCpuEdit(repair,[{...timeout,...change}],'cpu'),false);
 assert.equal(canResumeLegacyCpuEdit(repair,[timeout],'gpu'),false);
});

test('archived source revisions cannot be queued again even with failed latest job',()=>{
 const source={id:'source',build_id:'superseded',status:'failed',last_error:'ULTIMATE_AUTHORED_BLUEPRINT_OR_INSTRUCTIONAL_SOURCES_REQUIRED'};
 const latest={id:'source',build_id:'superseded',status:'failed'};
 const build={id:'superseded',status:'archived',current_step:'source_superseded',profile:{ownerPaused:false}};
 assert.equal(courseDefectDisposition({source,latest,build}),'blocked');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'published'}}),'blocked');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'running'}}),'repair');
 assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'running',profile:{ownerPaused:true}}}),'blocked');
});

test('protected merge dispatch separates rejection from uncertain outcomes',()=>{
 assert.equal(protectedMergeDispatchFailure(new Error('PARIS_GITHUB_HTTP_422')),'PROTECTED_MERGE_DISPATCH_REJECTED');
 for(const error of [new Error('PARIS_GITHUB_HTTP_429'),new Error('PARIS_GITHUB_HTTP_503'),new DOMException('timeout','TimeoutError')])
  assert.equal(protectedMergeDispatchFailure(error),'PROTECTED_MERGE_DISPATCH_OUTCOME_UNCERTAIN');
});
test('observes only exact reserved merge run, fails closed and never permits redispatch',()=>{
 const requestedAt='2026-12-04T12:00:00.100Z', requested=Date.parse(requestedAt);
 const title=protectedMergeObservationTitle('00000000-0000-0000-0000-000000000001',3127,'a'.repeat(40),'00000000-0000-0000-0000-000000000002');
 assert.ok(title);
 const run={id:77,display_title:title,path:'.github/workflows/paris-protected-merge.yml',
  head_branch:'main',event:'workflow_dispatch',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},
  created_at:'2026-12-04T12:00:00Z',status:'in_progress'};
 const observe=(rows,minutes,overrides={})=>protectedMergeDispatchObservation({
  requestedAt,title,inventory:{workflow_runs:rows,total_count:rows.length},now:requested+minutes*60_000,...overrides,
 });
 assert.deepEqual(observe([],19),{state:'waiting'});
 assert.deepEqual(observe([run],21),{state:'waiting',observedRunId:77});
 assert.equal(observe([{...run,display_title:'unrelated'}],21).reason,'PROTECTED_MERGE_DISPATCH_RUN_NOT_OBSERVED');
 assert.equal(observe([run,run],21).reason,'PROTECTED_MERGE_DISPATCH_RUN_AMBIGUOUS');
 assert.equal(observe([{...run,status:'completed'}],21).reason,'PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE');
 assert.equal(observe([run],61).reason,'PROTECTED_MERGE_DISPATCH_OBSERVATION_EXPIRED');
 assert.equal(observe([],61,{inventory:undefined}).reason,'PROTECTED_MERGE_DISPATCH_INVENTORY_UNVERIFIED');
 assert.equal(observe([run],21,{title:null}).reason,'PROTECTED_MERGE_DISPATCH_OWNER_UNVERIFIED');
});

test('zero-write planner resume covers attempt counts 1 and 2 only, behind the serving-build gate',()=>{
 const checkpoint={writes:0,commits:[],changedFiles:[],headSha:'base',baseSha:'base',complete:false};
 const repair={status:'blocked',attempt_count:1,source_job_id:null,release_sha:null,
  candidate:{kind:'planner-checkpoint',checkpoint},attempt_history:[],
  error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED',verification:{}};
 const serving={sha:'a'.repeat(40),comparisonStatus:'ahead'};
 assert.equal(canResumeZeroWritePlannerRepair(repair,serving),true);
 assert.equal(canResumeZeroWritePlannerRepair({...repair,attempt_count:2},serving),true);
 assert.equal(canResumeZeroWritePlannerRepair({...repair,error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION'},serving),true);
 for(const change of [{attempt_count:0},{attempt_count:3},{status:'queued'},{release_sha:'release'},{source_job_id:'job'},
  {attempt_history:[{retryReason:'zero-write-planner-v2'}]},{verification:{reconciliation:{replay:false}}},
  {error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT'}])
  assert.equal(canResumeZeroWritePlannerRepair({...repair,...change},serving),false);
 for(const change of [{writes:1},{complete:true},{commits:['c']},{changedFiles:['f']},{headSha:'other'}])
  assert.equal(canResumeZeroWritePlannerRepair({...repair,candidate:{kind:'planner-checkpoint',checkpoint:{...checkpoint,...change}}},serving),false);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'a'.repeat(40),comparisonStatus:'behind'}),false);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'',comparisonStatus:null}),false);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'b'.repeat(40),comparisonStatus:'identical'}),true);
});

test('zero-write planner resume admits the completed-without-change settle, with or without its recorded reason',()=>{
 const checkpoint={writes:0,commits:[],changedFiles:[],headSha:'base',baseSha:'base',complete:false};
 const repair={status:'blocked',attempt_count:1,source_job_id:null,release_sha:null,
  candidate:{kind:'planner-checkpoint',checkpoint},attempt_history:[],
  error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE',verification:{}};
 const serving={sha:'a'.repeat(40),comparisonStatus:'ahead'};
 assert.equal(canResumeZeroWritePlannerRepair(repair,serving),true);
 assert.equal(canResumeZeroWritePlannerRepair({...repair,attempt_count:2},serving),true);
 // The planner's stated reason rides after the code in the stored
 // error_code; it is evidence and must not defeat admission.
 assert.equal(canResumeZeroWritePlannerRepair({...repair,
  error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: Inspected the source again: no change is needed.'},serving),true);
 // The generic pre-fix string the settle replaced, and near-miss codes,
 // stay outside the class.
 assert.equal(canResumeZeroWritePlannerRepair({...repair,
  error_code:'PARIS_PATCH_FAILED: Internal engineering finished without a verifiable repository change.'},serving),false);
 assert.equal(canResumeZeroWritePlannerRepair({...repair,
  error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE_EXTRA'},serving),false);
 // Every other guard still applies to the new code.
 for(const change of [{attempt_count:3},{status:'queued'},{release_sha:'release'},{source_job_id:'job'},
  {attempt_history:[{retryReason:'zero-write-planner-v2'}]},{verification:{reconciliation:{replay:false}}}])
  assert.equal(canResumeZeroWritePlannerRepair({...repair,...change},serving),false);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'a'.repeat(40),comparisonStatus:'behind'}),false);
});


test('deliverable-gate resume admits the starved production shape behind the deliverable-fix serving gate',()=>{
 // The exact Dec 27-28, 2026 production shape (aafb28ee and siblings):
 // correction committed to google-lesson-author.ts, 1 commit, branch head
 // off base, no new regression test, settled with the gate's own error.
 const base='7c7e5ef5afc91afeabef6c30979c6a9d25c00116', head='a2aa6a0b6288ccc2ae564ed93a4a7fae348ebaf3';
 const checkpoint={writes:1,commits:['c'.repeat(40)],changedFiles:['lib/ultimate-course-builder/instructional/google-lesson-author.ts'],
  newRegressionTests:[],headSha:head,baseSha:base,complete:false,branch:'studio/aafb28ee-my6nve0d',nextTurn:40};
 const repair={status:'blocked',attempt_count:2,source_job_id:'49e41486-b450-4a79-a696-cde9c53cadd9',release_sha:null,
  candidate:{kind:'planner-checkpoint',checkpoint},attempt_history:[{error:'earlier'}],
  error_code:'PARIS_PATCH_FAILED: Repair requires an application correction and a regression test before independent validation.',
  verification:{}};
 const serving={sha:'e'.repeat(40),comparisonStatus:'ahead'};
 const mergeSha='f'.repeat(40);
 assert.equal(canResumeDeliverableGateRepair(repair,serving,mergeSha),true);
 assert.equal(canResumeDeliverableGateRepair({...repair,attempt_count:1},serving,mergeSha),true);
 assert.equal(canResumeDeliverableGateRepair(repair,{...serving,comparisonStatus:'identical'},mergeSha),true);
 // The fixed engine's own settle code is admitted on the same terms.
 assert.equal(canResumeDeliverableGateRepair({...repair,
  error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_DELIVERABLE_INCOMPLETE'},serving,mergeSha),true);
 // FAIL-CLOSED while the merge sha is unset (the shipped constant is a
 // placeholder until the deliverable fix commit lands and names it).
 assert.equal(canResumeDeliverableGateRepair(repair,serving,'__SET_TO_DELIVERABLE_FIX_COMMIT__'),false);
 assert.equal(servingBuildCarriesDeliverableFix(serving,'not-a-sha'),false);
 // Serving-build proof failures.
 assert.equal(canResumeDeliverableGateRepair(repair,{sha:'e'.repeat(40),comparisonStatus:'behind'},mergeSha),false);
 assert.equal(canResumeDeliverableGateRepair(repair,{sha:'',comparisonStatus:null},mergeSha),false);
 // Every other guard still applies.
 for(const change of [{attempt_count:0},{attempt_count:3},{status:'queued'},{release_sha:'release'},
  {attempt_history:[{retryReason:'deliverable-gate-v1'}]},{verification:{reconciliation:{replay:false}}},
  {error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_NO_WRITE_PROGRESS'},
  {error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION'}])
  assert.equal(canResumeDeliverableGateRepair({...repair,...change},serving,mergeSha),false);
 // Checkpoint-shape guards: no correction, test already present, no
 // commits, head still at base, or a completed checkpoint all stay out.
 for(const change of [{changedFiles:[]},{changedFiles:['tests/worker/existing.test.mjs']},
  {newRegressionTests:['tests/worker/new.test.mjs'],changedFiles:[...checkpoint.changedFiles,'tests/worker/new.test.mjs']},
  {commits:[]},{headSha:base},{complete:true}])
  assert.equal(canResumeDeliverableGateRepair({...repair,candidate:{kind:'planner-checkpoint',checkpoint:{...checkpoint,...change}}},serving,mergeSha),false);
});

test('attempt-3 resume class admits only the fingerprint-scoped proof row behind the targeting-fix serving gate',()=>{
 const checkpoint={writes:0,commits:[],changedFiles:[],headSha:'base',baseSha:'base',complete:false,
  branch:'studio/a7e8d23d-mxbkmh3d',strategyStop:{stops:3}};
 const repair={status:'blocked',attempt_count:2,source_job_id:null,release_sha:null,
  fingerprint:'proof:business-admin-video-queue-claim-20261203',
  candidate:{kind:'planner-checkpoint',checkpoint},
  attempt_history:[{error:'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED',retryReason:'zero-write-planner-v2'}],
  error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED',verification:{}};
 const serving={sha:'c'.repeat(40),comparisonStatus:'ahead'};
 const mergeSha='d'.repeat(40);
 // The row itself is admitted once the targeting-fix merge sha is set and
 // the serving build descends from it; 'identical' also proves descent.
 assert.equal(canResumeStrategyExhaustedPlannerRepair(repair,serving,mergeSha),true);
 assert.equal(canResumeStrategyExhaustedPlannerRepair(repair,{...serving,comparisonStatus:'identical'},mergeSha),true);
 // FAIL-CLOSED while the merge sha is unset: a non-SHA placeholder can
 // never admit, even for the exact row profile. The shipped constant now
 // carries PR #3162's merge sha (set in the authorising commit), so the
 // placeholder is passed explicitly here to keep that property pinned.
 assert.equal(canResumeStrategyExhaustedPlannerRepair(repair,serving,'UNSET_PENDING_TARGETING_FIX_MERGE'),false);
 assert.equal(servingBuildCarriesTargetingFix(serving,'UNSET_PENDING_TARGETING_FIX_MERGE'),false);
 assert.equal(servingBuildCarriesTargetingFix(serving,mergeSha),true);
 assert.equal(servingBuildCarriesTargetingFix({sha:'c'.repeat(40),comparisonStatus:'behind'},mergeSha),false);
 assert.equal(servingBuildCarriesTargetingFix({sha:'',comparisonStatus:null},mergeSha),false);
 // Neighbouring profiles never enter: other fingerprints (incl. the spent
 // 2026-11-29 proof row), other attempt counts, any other state.
 for(const change of [
  {fingerprint:'proof:business-admin-video-queue-claim-20261129'},
  {fingerprint:'deployment:.github/workflows/ci.yml:incident:unrecovered'},
  {fingerprint:undefined},
  {attempt_count:1},{attempt_count:3},{attempt_count:0},
  {status:'queued'},{status:'patching'},
  {release_sha:'release'},{source_job_id:'job'},
  {error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED'},
  {error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION'},
  {error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT'},
  {error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT'},
  {attempt_history:[{error:'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED'}]},
  {attempt_history:[{retryReason:'zero-write-planner-v2'},{retryReason:'strategy-exhausted-targeting-v3'}]},
  {attempt_history:[]},{attempt_history:undefined},
  {verification:{reconciliation:{replay:false}}},
  {candidate:{kind:'patch-candidate',checkpoint}},
  {candidate:null},
 ])
  assert.equal(canResumeStrategyExhaustedPlannerRepair({...repair,...change},serving,mergeSha),false);
 // Any write, a moved checkpoint head, a completed checkpoint, or missing
 // breaker evidence defeats the immutable zero-write profile.
 for(const change of [{writes:1},{complete:true},{commits:['c']},{changedFiles:['f']},{headSha:'other'},
  {strategyStop:{stops:2}},{strategyStop:{stops:0}},{strategyStop:undefined},{strategyStop:{stops:'3'}}])
  assert.equal(canResumeStrategyExhaustedPlannerRepair({...repair,candidate:{kind:'planner-checkpoint',checkpoint:{...checkpoint,...change}}},serving,mergeSha),false);
 // The resumed attempt remains dispatchable at count 2 through the
 // recorded zero-write-planner-v2 recovery entry — no budget change.
 assert.equal(canDispatchParisRepairAttempt(repair),true);
 assert.equal(canDispatchParisRepairAttempt({...repair,attempt_history:[...repair.attempt_history,{retryReason:'strategy-exhausted-targeting-v3'}]}),true);
});

test('no attempt-count ceiling (owner directive, Dec 26, 2026): a repair stays dispatchable at any attempt count', () => {
  const base = {release_sha: null, source_job_id: null, attempt_count: 2, priority: true,
    attempt_history: [{event: 'dispatch-claimed', attempt: 1},
      {error: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED', retryReason: 'owner-priority-redrive'}]};
  assert.equal(canDispatchParisRepairAttempt(base), true);
  // No recorded recovery entry is required at count 2 — or at any count.
  assert.equal(canDispatchParisRepairAttempt({...base,
    attempt_history: [{event: 'dispatch-claimed', attempt: 1}]}), true);
  // Source-linked repairs are equally uncapped.
  assert.equal(canDispatchParisRepairAttempt({...base, source_job_id: 'job-1'}), true);
  assert.equal(canDispatchParisRepairAttempt({...base, attempt_count: 7}), true);
  // The only inadmissibility left: a committed release, a recorded
  // no-replay disposition, or a malformed count.
  assert.equal(canDispatchParisRepairAttempt({...base, release_sha: 'abc'}), false);
  assert.equal(canDispatchParisRepairAttempt({...base, verification: {reconciliation: {replay: false}}}), false);
  assert.equal(canDispatchParisRepairAttempt({...base, attempt_count: -1}), false);
});

test('a pre-built candidate must account for every declared goal part and the deliverables (planner-target gap R2-G4)',()=>{
 const goal='FIX (bounded):\n'+
  '1. New migration revising claim_video_jobs: add an inspection candidate class.\n'+
  '2. lib/video/process-video-job.ts: at the top of runClaimedVideoJob, branch on the existing video_url and call enforceMediaQuality.\n'+
  '3. Tests: unit coverage for the inspection branch in process-video-job';
 const migration={filename:'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql',status:'added',
  patch:'@@ -0,0 +1 @@\n+create or replace function claim_video_jobs() returns void language sql as $$ select 1 $$;'};
 const source={filename:'lib/video/process-video-job.ts',status:'modified',
  patch:'@@ -40,0 +41 @@\n+if (job.video_url) await enforceMediaQuality(job); // top of runClaimedVideoJob'};
 const tests={filename:'tests/worker/paris-video-inspection.test.mjs',status:'added',
  patch:'@@ -0,0 +1 @@\n+test("existing-url job inspects via runClaimedVideoJob in process-video-job",()=>{});'};
 const complete=prebuiltCandidateCompletion(goal,[migration,source,tests]);
 assert.equal(complete.declaredParts,3);
 assert.deepEqual(complete.unaddressedParts,[]);
 assert.equal(complete.deliverablesMissing,false);
 // The historical bypass shape: a branch-bearing candidate whose diff
 // never touches the declared migration enters validation unaccounted.
 const partial=prebuiltCandidateCompletion(goal,[source,tests]);
 assert.deepEqual(partial.unaddressedParts,[1]);
 // A diff with no new regression test fails the deliverable gate too.
 const noTest=prebuiltCandidateCompletion(goal,[migration,source]);
 assert.equal(noTest.deliverablesMissing,true);
 // A goal that declares no bounded parts binds nothing, exactly as in
 // the planner; the deliverable gate still applies.
 const undeclared=prebuiltCandidateCompletion('Fix the login redirect.',[source]);
 assert.equal(undeclared.declaredParts,0);
 assert.deepEqual(undeclared.unaddressedParts,[]);
 assert.equal(undeclared.deliverablesMissing,true);
});

test('pre-built candidate accounting only credits added content in a surviving source file', () => {
 const goal = 'FIX (bounded):\n1. Correct runExampleTask in lib/fixtures/example.ts\n2. Tests: cover runExampleTask';
 const regression = {filename: 'tests/worker/example.test.mjs', status: 'added',
  patch: '@@ -0,0 +1 @@\n+test("calls runExampleTask", () => {});'};
 const filename = 'lib/fixtures/example.ts';
 for (const source of [
  {filename, status: 'removed', patch: '@@ -1 +0,0 @@\n-export function runExampleTask() {}'},
  {filename, status: 'modified', patch: '@@ -1 +0,0 @@\n-export function runExampleTask() {}'},
  {filename, status: 'modified', patch: '+++ b/runExampleTask\n@@ -1 +1,2 @@\n export function runExampleTask() {}\n+export const unrelated = true;'},
 ]) {
  const result = prebuiltCandidateCompletion(goal, [source, regression]);
  assert.deepEqual(result.unaddressedParts, [1]);
 }
 const removed = {filename, status: 'removed', patch: '@@ -1 +0,0 @@\n-export function runExampleTask() {}'};
 assert.equal(prebuiltCandidateCompletion(goal, [removed, regression]).deliverablesMissing, true);
 const fixed = {filename, status: 'modified',
  patch: '@@ -1 +1 @@\n-export function runExampleTask() {}\n+export function runExampleTask() { return true; }'};
 assert.deepEqual(prebuiltCandidateCompletion(goal, [fixed, regression]),
  {declaredParts: 2, unaddressedParts: [], deliverablesMissing: false});
});
test('E6: raw transport abort messages normalise to the namespaced timeout code, fail-closed otherwise',()=>{
 assert.equal(PARIS_REPAIR_TIMEOUT_ERROR_CODE,'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT');
 assert.equal(normaliseRawTransportErrorCode('The operation was aborted due to timeout'),PARIS_REPAIR_TIMEOUT_ERROR_CODE);
 assert.equal(normaliseRawTransportErrorCode('The operation was aborted'),PARIS_REPAIR_TIMEOUT_ERROR_CODE);
 assert.equal(normaliseRawTransportErrorCode('The user aborted a request.'),PARIS_REPAIR_TIMEOUT_ERROR_CODE);
 for(const other of ['The operation was aborted due to a permissions problem','AbortError','timeout','PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT','',null,undefined])
  assert.equal(normaliseRawTransportErrorCode(other),null,JSON.stringify(other));
});
test('E6: the prepare emitter stores a namespaced code for aborts and passes codes through unchanged',()=>{
 const byName=Object.assign(new Error('The operation was aborted due to timeout'),{name:'TimeoutError'});
 assert.equal(namespacedParisRepairErrorCode(byName),PARIS_REPAIR_TIMEOUT_ERROR_CODE);
 assert.equal(namespacedParisRepairErrorCode(new Error('The operation was aborted due to timeout')),PARIS_REPAIR_TIMEOUT_ERROR_CODE);
 assert.equal(namespacedParisRepairErrorCode(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT')),'PARIS_PATCH_FAILED: PARIS_PLANNER_BARRED_EDIT_REPEAT');
 assert.equal(namespacedParisRepairErrorCode('REPAIR_CANDIDATE_EVIDENCE_REQUIRED'),'REPAIR_CANDIDATE_EVIDENCE_REQUIRED');
 assert.equal(namespacedParisRepairErrorCode(new Error('x'.repeat(600))).length,500);
});

test('prepare recognises the engine-wrapped workflow log timeout', () => {
  assert.equal(namespacedParisRepairErrorCode(new Error('PARIS_PATCH_FAILED: The operation was aborted due to timeout')), PARIS_REPAIR_TIMEOUT_ERROR_CODE);
});

test('bounded parallelism cap: single-flight default (owner ruling Dec 27, 2026), owner override, hard clamp', () => {
  assert.equal(PARIS_MAX_CONCURRENT_REPAIRS_DEFAULT, 1);
  assert.equal(PARIS_MAX_CONCURRENT_REPAIRS_LIMIT, 8);
  assert.equal(PARIS_REPAIR_AT_CAPACITY, 'PARIS_REPAIR_AT_CAPACITY');
  // Unset, garbage, zero and negative all fall back to the default —
  // a misconfiguration can never widen or zero the house by accident.
  for (const env of [{}, {PARIS_MAX_CONCURRENT_REPAIRS: ''}, {PARIS_MAX_CONCURRENT_REPAIRS: 'abc'},
    {PARIS_MAX_CONCURRENT_REPAIRS: '0'}, {PARIS_MAX_CONCURRENT_REPAIRS: '-2'}])
    assert.equal(maxConcurrentParisRepairs(env), 1);
  assert.equal(maxConcurrentParisRepairs({PARIS_MAX_CONCURRENT_REPAIRS: '1'}), 1);
  assert.equal(maxConcurrentParisRepairs({PARIS_MAX_CONCURRENT_REPAIRS: '2'}), 2);
  assert.equal(maxConcurrentParisRepairs({PARIS_MAX_CONCURRENT_REPAIRS: '8'}), 8);
  assert.equal(maxConcurrentParisRepairs({PARIS_MAX_CONCURRENT_REPAIRS: '99'}), 8);
});

test('lease expiry is itself the in-flight timeout: an expired lease means nobody is working the repair',()=>{
 const now=Date.parse('2026-12-25T17:00:00Z');
 const fresh=new Date(now-5*60000).toISOString();
 // Repair 08da28fb's exact shape: lease died at 16:03:47Z while
 // updated_at still looked recent — the row must read as timed out.
 assert.equal(inFlightRepairTimedOut({status:'patching',updated_at:fresh,worker_lease_until:'2026-12-25T16:03:47.952Z'},now),true);
 assert.equal(inFlightRepairTimedOut({status:'validating',updated_at:fresh,worker_lease_until:'2026-12-25T16:03:47.952Z'},now),true);
 // A live lease with a fresh heartbeat write is still being worked.
 assert.equal(inFlightRepairTimedOut({status:'patching',updated_at:fresh,worker_lease_until:new Date(now+30*60000).toISOString()},now),false);
 // The protected-merge owner keeps its exemption even past the lease.
 assert.equal(inFlightRepairTimedOut({status:'validating',updated_at:fresh,worker_lease_until:'2026-12-25T16:03:47.952Z',verification:{pullRequest:{number:1}}},now),false);
 // No lease recorded: the updated_at rule alone decides, unchanged.
 assert.equal(inFlightRepairTimedOut({status:'patching',updated_at:fresh,worker_lease_until:null},now),false);
});

test('a run settles by its jobs when only housekeeping jobs never got a runner',()=>{
 const now=Date.parse('2026-12-25T17:35:00Z');
 const done=(name,conclusion,at)=>({name,status:'completed',conclusion,completed_at:new Date(at).toISOString()});
 const zombie={id:51799345305,status:'queued',conclusion:null};
 const zombieJobs=[
  done('prepare','failure',now-61*60000),
  done('monitor','skipped',now-61*60000),
  done('validate','skipped',now-61*60000),
  done('publish','skipped',now-61*60000),
  {name:'Failure reporting (repair stages only; runs only on failure)',status:'queued',conclusion:null,completed_at:null},
 ];
 assert.equal(isRepairHousekeepingJob(zombieJobs[4]),true);
 assert.equal(isRepairHousekeepingJob(zombieJobs[0]),false);
 assert.equal(jobsSettledConclusion(zombie,zombieJobs,now),'failure');
 // Inside the grace window the run may yet complete normally.
 assert.equal(jobsSettledConclusion(zombie,zombieJobs,now-61*60000+STALLED_RUN_JOBS_SETTLE_GRACE_MS-1000),null);
 // Any substantive job still queued or running blocks settlement.
 assert.equal(jobsSettledConclusion(zombie,[...zombieJobs.slice(0,4),{name:'validate',status:'queued',conclusion:null,completed_at:null}],now),null);
 assert.equal(jobsSettledConclusion(zombie,[...zombieJobs.slice(0,4),{name:'validate',status:'in_progress',conclusion:null,completed_at:null}],now),null);
 // A completed run is judged by its own conclusion, never by jobs.
 assert.equal(jobsSettledConclusion({id:1,status:'completed',conclusion:'failure'},zombieJobs,now),null);
 // The disposition recovers the repair from its checkpoint instead of
 // waiting on the zombie run forever.
 const repair={status:'patching',attempt_count:1,updated_at:new Date(now-180*60000).toISOString(),
  worker_lease_until:'2026-12-25T16:03:47.952Z',workflow_run_id:51799345305,
  candidate:{kind:'planner-checkpoint',checkpoint:{branch:'studio/x',headSha:'a'.repeat(40)}}};
 const settled={...zombie,jobsSettled:true,effectiveConclusion:'failure'};
 assert.equal(repairRunsSettled([settled]),true);
 assert.equal(repairRunsSettled([zombie]),false);
 assert.deepEqual(stalledRepairDisposition(repair,[settled],now),{action:'recover',resumeFromCheckpoint:true});
 assert.deepEqual(stalledRepairDisposition(repair,[zombie],now),{action:'wait',reason:'RUN_STILL_ACTIVE'});
});

test('the real 08da28fb run settles by its jobs: Run verdict is housekeeping',()=>{
 const now=Date.parse('2026-12-25T19:45:00Z');
 const done=(name,conclusion,at)=>({name,status:'completed',conclusion,completed_at:new Date(at).toISOString()});
 const zombie={id:51799345305,status:'queued',conclusion:null};
 // The job inventory exactly as the Jobs API reports it for run
 // 51799345305: every substantive job terminal, the failure-reporting job
 // eventually ran and failed, and the 'Run verdict' job never got a
 // runner. Before the classifier learned the API's display name for the
 // verdict job, this inventory never settled and the repair stayed
 // frozen in 'patching' behind RUN_STILL_ACTIVE.
 const realJobs=[
  done('prepare','failure',Date.parse('2026-12-25T14:35:20Z')),
  done('monitor','skipped',Date.parse('2026-12-25T14:35:20Z')),
  done('Failure reporting (repair stages only; runs only on failure)','failure',Date.parse('2026-12-25T18:52:00Z')),
  done('validate','skipped',Date.parse('2026-12-25T14:35:20Z')),
  done('publish','skipped',Date.parse('2026-12-25T14:35:20Z')),
  {name:'Run verdict',status:'queued',conclusion:null,completed_at:null},
 ];
 assert.equal(isRepairHousekeepingJob(realJobs[5]),true);
 assert.equal(isRepairHousekeepingJob(realJobs[2]),true);
 assert.equal(isRepairHousekeepingJob(realJobs[0]),false);
 assert.equal(jobsSettledConclusion(zombie,realJobs,now),'failure');
 const repair={status:'patching',attempt_count:1,updated_at:'2026-12-25T14:35:02.313Z',
  worker_lease_until:'2026-12-25T16:03:47.952Z',workflow_run_id:51799345305,
  candidate:{kind:'planner-checkpoint',checkpoint:{branch:'studio/08da28fb-my33ci3v',headSha:'380da556'}}};
 const settled={...zombie,jobsSettled:true,effectiveConclusion:'failure'};
 assert.deepEqual(stalledRepairDisposition(repair,[settled],now),{action:'recover',resumeFromCheckpoint:true});
});
test('course deployment proof accepts the real admission-era inventory and fails closed',()=>{
 const digestStep={name:'Verify all five deployed worker image digests and runtime identities',status:'completed',conclusion:'success'};
 const job=(name,steps=[])=>({name,status:'completed',conclusion:'success',steps});
 // Release run 51831718781's course child jobs (real Jobs API inventory,
 // 'course / ' prefix stripped): admission, authoring-access, build,
 // media-recovery-audit, deploy — all completed/success, the deploy job's
 // digest step completed/success. The pre-fix matcher also demanded a
 // 'dispatch' job — renamed to 'admission' on 2026-12-04 (0a2aeebbd) — so
 // no real inventory could ever satisfy it (run 47428436729 from the
 // dispatch era has 'dispatch' and no 'admission').
 const admissionEra=[job('admission'),job('authoring-access'),job('build'),job('media-recovery-audit'),job('deploy',[digestStep])];
 assert.equal(hasVerifiedCourseDeploymentJobs({jobs:admissionEra,total_count:admissionEra.length}),true);
 // The proof still fails closed: a missing stage, a failed stage, or an
 // unproven digest step.
 const noAdmission=admissionEra.filter(j=>j.name!=='admission');
 assert.equal(hasVerifiedCourseDeploymentJobs({jobs:noAdmission,total_count:noAdmission.length}),false);
 const failedBuild=admissionEra.map(j=>j.name==='build'?{...j,conclusion:'failure'}:j);
 assert.equal(hasVerifiedCourseDeploymentJobs({jobs:failedBuild,total_count:failedBuild.length}),false);
 const unprovenDigest=admissionEra.map(j=>j.name==='deploy'?{...j,steps:[{...digestStep,conclusion:'failure'}]}:j);
 assert.equal(hasVerifiedCourseDeploymentJobs({jobs:unprovenDigest,total_count:unprovenDigest.length}),false);
});
test('a candidate cut from an old base is rebased onto current main before any verdict, and the receipt names that base',()=>{
 const OLD='9ada66f542d279da101a569e6b00d969802f86cb',H1='c799eab7d9e99d273046b71e8d5a96fde7d3e34f',
  TIP='0f5ac81c1f9e04151001d3fead486db8b9d2a4df',H2='1868f3764afc02e3f6438ec4f633554cc82d666f',
  TIP2='f614e20355a3804b512717d4e2ebbcf13838a0c4';
 // First pass: base is 22 commits behind the tip -> the machinery
 // rebases; no verdict may be consumed against the old base.
 const first=candidateValidationBaseDecision({candidateBaseSha:OLD,candidateHeadSha:H1,mainTipSha:TIP,baseBehindBy:22,rebaseStamp:null});
 assert.equal(first.action,'rebase');
 assert.equal(first.reason,'CANDIDATE_BASE_BEHIND_MAIN');
 assert.equal(first.validatedBaseSha,TIP);
 // The machinery merged the tip in: new head H2, recorded base is now
 // the tip, and the rebase stamp binds that exact head. Main has
 // advanced again since (TIP2) — the stamp still lets the verdict be
 // consumed, rendered on the stamped base, never a rebase chase.
 const stamp={forHead:H2,fromBase:OLD,toBase:TIP,at:'2026-12-30T16:00:00.000Z'};
 const second=candidateValidationBaseDecision({candidateBaseSha:TIP,candidateHeadSha:H2,mainTipSha:TIP2,rebaseStamp:stamp});
 assert.equal(second.action,'validate');
 assert.equal(second.reason,'CANDIDATE_REBASE_ALREADY_APPLIED');
 assert.equal(second.validatedBaseSha,TIP);
 // The durable receipt names the base the verdict was rendered on.
 const receipt=inProcessValidationReceipt({status:'passed',ciRunId:52763340707,ciGateJobId:163321172067,
  headSha:H2,tests:['tests/website-builder-owner-mode.test.tsx'],validatedBaseSha:second.validatedBaseSha,at:'2026-12-30T16:05:00.000Z'});
 assert.equal(receipt.status,'passed');
 assert.equal(receipt.headSha,H2);
 assert.equal(receipt.validatedBaseSha,TIP);
 assert.equal(receipt.ciRunId,52763340707);
});
test('a candidate already on current main validates without a rebase',()=>{
 const TIP='0f5ac81c1f9e04151001d3fead486db8b9d2a4df',H='1868f3764afc02e3f6438ec4f633554cc82d666f';
 const d=candidateValidationBaseDecision({candidateBaseSha:TIP,candidateHeadSha:H,mainTipSha:TIP,rebaseStamp:null});
 assert.equal(d.action,'validate');
 assert.equal(d.reason,'CANDIDATE_ON_CURRENT_MAIN');
 assert.equal(d.validatedBaseSha,TIP);
});
test('the rebase stamp binds only the head it produced; a superseded head is judged fresh',()=>{
 const OLD='9ada66f542d279da101a569e6b00d969802f86cb',TIP='0f5ac81c1f9e04151001d3fead486db8b9d2a4df',
  H2='1868f3764afc02e3f6438ec4f633554cc82d666f',H3='f614e20355a3804b512717d4e2ebbcf13838a0c4';
 const stamp={forHead:H2,fromBase:OLD,toBase:OLD,at:'2026-12-30T16:00:00.000Z'};
 const d=candidateValidationBaseDecision({candidateBaseSha:OLD,candidateHeadSha:H3,mainTipSha:TIP,baseBehindBy:22,rebaseStamp:stamp});
 assert.equal(d.action,'rebase');
 assert.equal(d.validatedBaseSha,TIP);
});
test('a candidate base that is not an ancestor of the tip fails into the correction path, never parks',()=>{
 const OLD='9ada66f542d279da101a569e6b00d969802f86cb',TIP='0f5ac81c1f9e04151001d3fead486db8b9d2a4df',
  H='1868f3764afc02e3f6438ec4f633554cc82d666f';
 const d=candidateValidationBaseDecision({candidateBaseSha:OLD,candidateHeadSha:H,mainTipSha:TIP,baseBehindBy:null,rebaseStamp:null});
 assert.equal(d.action,'fail');
 assert.equal(d.reason,'CANDIDATE_BASE_NOT_ANCESTOR');
 const receipt=inProcessValidationReceipt({status:'failed',reason:d.reason,headSha:H,tests:[],validatedBaseSha:d.validatedBaseSha,at:'2026-12-30T16:05:00.000Z'});
 assert.equal(receipt.validatedBaseSha,OLD);
 assert.equal(receipt.ciRunId,null);
});
test('unproven base evidence fails closed instead of rendering a verdict on an unknown base',()=>{
 const d=candidateValidationBaseDecision({candidateBaseSha:'not-a-sha',candidateHeadSha:'x',mainTipSha:'y',rebaseStamp:null});
 assert.equal(d.action,'fail');
 assert.equal(d.reason,'VALIDATION_BASE_UNPROVEN');
 assert.equal(d.validatedBaseSha,null);
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isTransientCourseFailure,isUpstreamCheckpointWait,requestFirstFailureRepair} from '../../lib/ultimate-course-builder/worker/first-failure-repair.mjs';

test('an upstream checkpoint boundary is a prerequisite wait, not a stage defect',()=>{
 const upstream={severity:'error',code:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED',step:'storyboard',message:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED:storyboard'};
 assert.equal(isUpstreamCheckpointWait([upstream]),true);
 // Warnings recorded alongside the boundary do not change the classification.
 assert.equal(isUpstreamCheckpointWait([upstream,{severity:'warning',code:'OTHER'}]),true);
 // Any genuine stage error alongside the boundary keeps the repair path.
 assert.equal(isUpstreamCheckpointWait([upstream,{severity:'error',code:'ULTIMATE_VIDEO_RENDER_FAILED',message:'ULTIMATE_VIDEO_RENDER_FAILED:x'}]),false);
 assert.equal(isUpstreamCheckpointWait([{severity:'error',code:'ULTIMATE_VIDEO_RENDER_FAILED',message:'x'}]),false);
 assert.equal(isUpstreamCheckpointWait([]),false);
 assert.equal(isUpstreamCheckpointWait([{severity:'warning',code:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED'}]),false);
});

test('caption, narration and learner failures require repair on the first occurrence',()=>{
 for(const message of ['captions do not cover rendered narration','MEDIA_SCENE_NARRATION_MISMATCH:scene:0.741','Authenticated learner check failed: resume'])
  assert.equal(isTransientCourseFailure([{message}]),false);
 assert.equal(isTransientCourseFailure([{message:'HTTP 503'}]),true);
 assert.equal(isTransientCourseFailure([{message:'HTTP 503'},{message:'captions missing'}]),false);
 assert.equal(isTransientCourseFailure([]),false);
});

test('durable repair receipt and source correlation precede immediate PARIS wakeup',async()=>{
 const calls=[];
 const db={from(table){
  const result=table==='paris_autopilot_policy'?{data:{enabled:true,actor_id:'owner'}}:
   table==='ultimate_build_jobs'?{data:[{id:'job'}]}:{data:{id:'repair',status:'queued'}};
  const chain={then(resolve){return Promise.resolve(result).then(resolve);}};
  for(const method of ['select','eq','maybeSingle','single','upsert','update'])chain[method]=(...args)=>{calls.push({table,method,args});return chain;};
  return chain;
 }};
 const receipt=await requestFirstFailureRepair({db,job:{id:'job',build_id:'build',execution_generation:7},findings:[{code:'LEARNER_RUNTHROUGH_CHECK_FAILED'}],notify:async input=>{calls.push({wake:input});}});
 assert.equal(receipt.id,'repair');
 assert.equal(calls.at(-1).wake.workflow,'paris-code-repair.yml');
 assert.ok(calls.some(c=>c.method==='upsert'&&c.args[0].source_job_id==='job'&&c.args[1].ignoreDuplicates));
 assert.ok(calls.some(c=>c.method==='update'&&c.args[0].monitor.state==='repairing'));
 assert.ok(calls.some(c=>c.method==='eq'&&c.args[0]==='execution_generation'&&c.args[1]===7));
});

test('creation door: a dependency/state signal never mints a code repair', async () => {
  // The funnel is the permanent gate: even a caller that failed to
  // classify first cannot create a repair for a state signal.
  const calls = [];
  const db = {from(table) {
    const chain = {then(resolve) { return Promise.resolve({data: null, error: null}).then(resolve); }};
    for (const method of ['select', 'eq', 'maybeSingle', 'single', 'upsert', 'update']) chain[method] = (...args) => { calls.push({table, method}); return chain; };
    return chain;
  }};
  await assert.rejects(
    requestFirstFailureRepair({db, job: {id: 'job', build_id: 'build', execution_generation: 1},
      findings: [{severity: 'error', code: 'COURSE_EXECUTION_FAILED', message: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED'}],
      notify: async () => {}}),
    /PARIS_COURSE_DEPENDENCY_NOT_REPAIRABLE/);
  assert.ok(!calls.some(c => c.method === 'upsert'), 'no repair row was written');
});

test('dependency pattern covers the successor state, one generation on', async () => {
  const {isCourseDependencyFailure} = await import('../../lib/ai/runtime/course-repair-policy.mjs');
  assert.equal(isCourseDependencyFailure('ULTIMATE_AUTOPILOT_SUCCESSOR_REQUIRED'), true);
  assert.equal(isCourseDependencyFailure('ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED'), true);
  assert.equal(isCourseDependencyFailure('ULTIMATE_INTERNAL_REPAIR_REQUIRED'), false);
  assert.equal(isCourseDependencyFailure('INSTRUCTIONAL_QUALITY_FAILED'), false);
});

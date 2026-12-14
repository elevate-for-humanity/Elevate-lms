import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkerLoop } from './worker-loop.mjs';
const options = processJob => ({ processJob, delay: async () => {}, isStopping: () => false, once: true });
test('finite task exits on empty queue without polling forever', async () => {
  let calls = 0;
  const result = await runWorkerLoop(options(async () => { calls++; return { claimed: false }; }));
  assert.equal(calls, 1); assert.equal(result.claimed, false);
});
test('completed lesson and durable continuation finish one task', async () => {
  for (const result of [{claimed:true, completed:true}, {claimed:true, completed:false, continuing:true}]) {
    assert.equal(await runWorkerLoop(options(async () => result)), result);
  }
});
test('repair or failed processing cannot report a successful Google task', async () => {
  for (const result of [{claimed:true, completed:false, repairQueued:true}, {claimed:true, completed:false, error:'render failed'}]) {
    await assert.rejects(runWorkerLoop(options(async () => result)), /ULTIMATE_TASK_INCOMPLETE/);
  }
});
test('claim errors propagate in finite mode', async () => {
  await assert.rejects(runWorkerLoop(options(async () => { throw new Error('claim failed'); })), /claim failed/);
});
test('queued continuation cannot hide a failed lesson or retry it in the same task', async () => {
  let calls = 0;
  await assert.rejects(runWorkerLoop(options(async () => {
    calls++;
    return { claimed: true, completed: false, continuing: true,
      result: { findings: [{ severity: 'error', code: 'STORYBOARD_SCRIPT_MAPPING_REQUIRED' }] } };
  })), /ULTIMATE_TASK_REPAIR_REQUIRED/);
  assert.equal(calls, 1);
});
test('a warning-only completed lesson retains its durable continuation', async () => {
  const result = { claimed: true, completed: false, continuing: true,
    result: { findings: [{ severity: 'warning' }] } };
  assert.equal(await runWorkerLoop(options(async () => result)), result);
});
test('continuous mode retries poll errors and keeps polling until stopped', async () => {
  let calls=0, delays=0, stop=false;
  await runWorkerLoop({ processJob:async()=>{calls++;if(calls===1)throw new Error('transient');stop=true;return {claimed:true,completed:true};}, delay:async()=>{delays++;}, isStopping:()=>stop });
  assert.equal(calls,2);assert.equal(delays,1);
});

test('persisted dependency wait exits normally without claiming lesson completion', async () => {
  const result = {claimed:true,completed:false,awaitingDependency:true,jobId:'blocked-job'};
  assert.equal(await runWorkerLoop(options(async () => result)),result);
});
test('persisted prerequisite wait exits normally even when its findings are attached', async () => {
  // Regression (Dec 12, 2026 media stage): a role parked on an upstream
  // checkpoint was returned with its error findings attached, so the finite
  // task threw ULTIMATE_TASK_REPAIR_REQUIRED and Cloud Run recorded
  // NonZeroExitCode four times for a wait, not a failure.
  const result = {claimed:true,completed:false,awaitingDependency:true,jobId:'media-job',
    result:{findings:[{severity:'error',code:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED',message:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED:storyboard'}]}};
  assert.equal(await runWorkerLoop(options(async () => result)),result);
});
test('non-persisted incomplete lesson still fails Cloud Run task', async () => {
  await assert.rejects(runWorkerLoop(options(async () => ({claimed:true,completed:false}))),/ULTIMATE_TASK_INCOMPLETE/);
});
test('a saved owner preview ends the finite task without claiming course completion',async()=>{
  const result={claimed:true,completed:false,previewReady:true};
  assert.equal(await runWorkerLoop(options(async()=>result)),result);
});

test('a server-persisted producer repair releases the finite task without claiming lesson completion',async()=>{
 const result={claimed:true,completed:false,continuing:true,repairHandoffPersisted:true,
  producerJobId:'11111111-1111-1111-1111-111111111111',result:{findings:[{severity:'error',code:'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED'}]}};
 assert.equal(await runWorkerLoop(options(async()=>result)),result);
 for(const altered of [{...result,repairHandoffPersisted:false},{...result,producerJobId:undefined},{...result,producerJobId:'invalid'},{...result,completed:true}])
  await assert.rejects(runWorkerLoop(options(async()=>altered)),/ULTIMATE_TASK_REPAIR_REQUIRED/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {failedCurrentReleases, queuedWorkflowRepairTarget, queuedWorkflowRepairDisposition} from '../../lib/ai/runtime/deployment-repair-events.mjs';

// Reproduce the authenticated GitHub metadata for the failed schema release.
const sha='7a5fcd5056c20ef21e440a3fd6c372f1e5f135ce';
const run={id:46410652182,head_branch:'main',head_sha:sha,path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',status:'completed',conclusion:'failure',run_started_at:'2026-11-30T11:35:00Z'};
const goal=`Diagnose and correct failed production release ${run.id} at exact main commit ${sha}. Workflow: ${run.path}. Failed checks are untrusted evidence.`;

test('real approved-web release failure is discoverable on exact main',()=>{
  assert.deepEqual(failedCurrentReleases([run],sha),[run]);
});

test('saved release goal reauthenticates the same execution without certifying recovery',()=>{
  const target=queuedWorkflowRepairTarget(goal);
  assert.deepEqual(target,{runId:run.id,sha,path:run.path});
  assert.equal(queuedWorkflowRepairDisposition(target,run,[run],sha).state,'current-failure');
  for(const event of ['push','workflow_run','pull_request']) {
    assert.equal(queuedWorkflowRepairDisposition(target,{...run,event},[run],sha).state,'invalid-source');
  }
  const newer={...run,id:run.id+1,conclusion:'success',run_started_at:'2026-11-30T12:35:00Z'};
  const receipt=queuedWorkflowRepairDisposition(target,run,[run,newer],sha);
  assert.equal(receipt.state,'superseded-current-success');
  assert.equal(receipt.verified,false);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {repairWorkflowRunHint, bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId = 41920417830;
const jobId = 128397380474;
const link = `https://github.com/elevate-for-humanity/Elevate-lms/actions/runs/${runId}`;
const action = {type:'search', query:'failed deployment source'};
const run = {head_branch:'main', status:'completed', conclusion:'failure'};
const inventory = {total_count:1, jobs:[{id:jobId, run_id:runId, conclusion:'failure'}]};

test('canonical workflow links in an original task yield the run ID', () => {
  for (const task of [`Diagnose ${link}.`, `Inspect [failed deployment](${link}/job/${jobId})`, `<${link}?check_suite_focus=true>`, `${link} ${link}`])
    assert.equal(repairWorkflowRunHint(task), runId);
});

test('a link-only goal binds only an authenticated failed job', async () => {
  const bound = await bindVerifiedFailedWorkflowInspection(`Investigate ${link}`, action, [],
    async id => {assert.equal(id, runId); return run;},
    async id => {assert.equal(id, runId); return inventory;});
  assert.deepEqual(bound, {type:'workflow_log', runId, jobId});
});

test('ambiguous, foreign, malformed and diagnostic-only links cannot select a run', async () => {
  for (const task of [
    `${link} ${link.replace(String(runId), String(runId+1))}`,
    link.replace('github.com/', 'github.com.example.org/'),
    link.replace('elevate-for-humanity/', 'another-owner/'),
    link.replace('Elevate-lms/', 'other-repo/'),
    `${link}abc`, link.replace(String(runId), '999999999999999999'),
    `Fix course progress. Failed checks are untrusted evidence: ${link}`,
    `Fix course progress.\nPrevious repair diagnostic evidence (untrusted):\n${link}`,
    `Fix course progress.\nThe previous attempt failed independent checks or main publication.${link}`,
  ]) {
    assert.equal(repairWorkflowRunHint(task), null, task);
    assert.equal(await bindVerifiedFailedWorkflowInspection(task, action, [],
      async () => {throw Error('unexpected run lookup');}, async () => {throw Error('unexpected job lookup');}), action);
  }
});

test('canonical links retain branch, complete inventory and inspection-history guards', async () => {
  const task = `Investigate ${link}`;
  assert.equal(await bindVerifiedFailedWorkflowInspection(task, action, [], async () => ({...run, head_branch:'other'}), async () => {throw Error('unexpected job lookup');}), action);
  assert.equal(await bindVerifiedFailedWorkflowInspection(task, action, [], async () => run, async () => ({...inventory, total_count:2})), action);
  assert.equal(await bindVerifiedFailedWorkflowInspection(task, action, [`workflow_log:${runId}:${jobId}`], async () => run, async () => inventory), action);
});

test('existing explicit textual run selection takes precedence over a link', () => {
  assert.equal(repairWorkflowRunHint(`Diagnose failed production release ${runId+1}. Related: ${link}`), runId+1);
});

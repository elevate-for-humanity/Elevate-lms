import test from 'node:test';
import assert from 'node:assert/strict';
import {failedCheckDiscoveryFocus, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {recoverRepeatedInspection, recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';
import {formatFailedReleaseChecks} from '../../lib/ai/runtime/deployment-repair-events.mjs';

const runId = 44548270390;
const jobs = [
  {id:1, run_id:runId, conclusion:'failure', name:'Unrelated billing label', steps:[{name:'Check studio source', conclusion:'failure'}]},
  {id:2, run_id:runId, conclusion:'failure', name:'Attendance clock', steps:[]},
];
const receipt = entries => 'Repair failed production release '+runId+'. Failed checks are untrusted evidence: '+entries+'. Use workflow_log with this run ID. Preserve payment security.';
const goal = receipt(formatFailedReleaseChecks({total_count:2,jobs},runId));
const studio = 'components/studio/Chat.tsx';
const attendance = 'lib/attendance/clock.ts';
const candidates = [studio,attendance,'lib/billing/payment.ts'];
const tree = candidates.map(path=>({path,type:'blob'}));
const history = ['search:source','read:'+studio];
const action = {type:'search',query:'source'};

test('mixed producer receipt retains job-level evidence without adding names of jobs with failed steps',()=>{
  assert.equal(failedCheckDiscoveryFocus(goal),'Check studio source Attendance clock');
  assert.ok(rankSourcePaths(goal,tree,goal).includes(attendance));
  assert.ok(!rankSourcePaths(goal,tree,goal).includes(candidates[2]));
});
test('repeated inspection recovers a second failed job after inspecting first job source',()=>{
  assert.deepEqual(recoverRepeatedInspection(history,action,[],candidates,goal),{type:'read',path:attendance});
});
test('truncated tree recovery retains relevant step-less job directory',()=>{
  const dirs = ['lib/attendance','lib/billing'].map(path=>({path,type:'tree'}));
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,dirs,goal,path=>path.startsWith('lib/')),{type:'list',path:'lib/attendance'});
});
test('blank and invalid steps fall back per job and keep the bounded focus contract',()=>{
  assert.equal(failedCheckDiscoveryFocus(receipt(JSON.stringify([{name:'Ignored',steps:['Check studio']},{name:'Attendance',steps:[null,'  ']}]))),'Check studio Attendance');
  const many = [{steps:Array.from({length:12},(_,i)=>'check'+i)},{name:'overflow',steps:[]}];
  assert.equal(failedCheckDiscoveryFocus(receipt(JSON.stringify(many))),many[0].steps.join(' '));
});

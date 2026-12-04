import test from 'node:test';
import assert from 'node:assert/strict';
import { REPAIR_DEPLOYMENTS, repairDeploymentState, nextRepairDeployment, unobservedRepairDeployment } from '../../lib/ai/runtime/code-repair-policy.mjs';

const completed = () => REPAIR_DEPLOYMENTS.map((deployment, i) => ({
  id: 100 + i, name: deployment.name, head_sha: 'release', event: 'workflow_dispatch',
  status: 'completed', conclusion: 'success', created_at: '2026-10-22T04:00:00Z',
}));

test('an older failed attempt does not erase a newer successful deployment of the exact repair', () => {
  const runs = completed();
  runs.push({ ...runs[0], id: 50, conclusion: 'failure', created_at: '2026-10-22T03:00:00Z' });
  assert.equal(repairDeploymentState(runs, 'release'), 'passed');
});

test('a newer pending or failed deployment cannot reuse a stale successful receipt', () => {
  const runs = completed();
  const latest = { ...runs[0], id: 200, status: 'in_progress', conclusion: null, created_at: '2026-10-22T05:00:00Z' };
  assert.equal(repairDeploymentState([...runs, latest], 'release'), 'pending');
  assert.equal(nextRepairDeployment([...runs, latest], 'release'), null);
  assert.equal(repairDeploymentState([...runs, { ...latest, status: 'completed', conclusion: 'failure' }], 'release'), 'failed');
});

test('a historical push cannot certify a controller-gated Course Builder deployment', () => {
  const runs = completed().map(run => run.name === REPAIR_DEPLOYMENTS[3].name ? { ...run, event: 'push' } : run);
  assert.equal(repairDeploymentState(runs, 'release'), 'pending');
  const exact = completed().filter(run => run.name === REPAIR_DEPLOYMENTS[3].name);
  assert.equal(repairDeploymentState([...runs,...exact], 'release'), 'passed');
  assert.equal(nextRepairDeployment([...runs,...exact], 'release'), null);
});

test('a rerun of an older run is ordered by the latest attempt start, not the original run id', () => {
  const runs = completed();
  const failed = { ...runs[0], id: 110, conclusion: 'failure', run_started_at: '2026-10-22T05:00:00Z' };
  const rerun = { ...runs[0], id: 90, run_attempt: 2, created_at: '2026-10-22T02:00:00Z', run_started_at: '2026-10-22T06:00:00Z' };
  assert.equal(repairDeploymentState([...runs, failed, rerun], 'release'), 'passed');
  assert.equal(repairDeploymentState([...runs, failed, { ...rerun, status: 'in_progress', conclusion: null }], 'release'), 'pending');
});

test('an unobserved accepted dispatch becomes reviewable instead of waiting forever or replaying', () => {
  const requested = ['deploy-admin.yml'];
  const at = { 'deploy-admin.yml': '2026-10-22T04:00:00Z' };
  assert.equal(unobservedRepairDeployment([], 'release', requested, at, undefined, Date.parse('2026-10-22T04:20:00Z')), null);
  assert.equal(unobservedRepairDeployment([], 'release', requested, at, undefined, Date.parse('2026-10-22T04:30:00Z')), 'deploy-admin.yml');
  assert.equal(nextRepairDeployment([], 'release', requested), null);
  assert.equal(unobservedRepairDeployment(completed(), 'release', requested, at, undefined, Date.parse('2026-10-22T05:00:00Z')), null);
  assert.equal(unobservedRepairDeployment([], 'release', requested, {}, '2026-10-22T04:00:00Z', Date.parse('2026-10-22T05:00:00Z')), 'deploy-admin.yml');
});

test('course receipt is the original controlled run, not a later duplicate or stale attempt',()=>{
 const runs=completed();
 const original=runs.at(-1);
 const duplicate={...original,id:200,conclusion:'failure'};
 assert.equal(repairDeploymentState([...runs,duplicate],'release'),'passed');
 const interrupted={...original,run_attempt:2,status:'in_progress',conclusion:null};
 assert.equal(repairDeploymentState([...runs,duplicate,interrupted],'release'),'pending');
 assert.equal(repairDeploymentState([...runs,duplicate,{...interrupted,status:'completed',conclusion:'failure'}],'release'),'failed');
});

test('controlled worker receipts attest deployment or exact source compatibility, never skipped work',async()=>{
 const {inspectControlledCourseJobs}=await import('../../lib/ai/runtime/code-repair-policy.mjs');
 const step=(name)=>({name,status:'completed',conclusion:'success'});
 const good=(name, steps=[])=>({...step(name),id:123,steps});
 const inventory=jobs=>({jobs,total_count:jobs.length});
 const schema=good('schema / supabase-migrations'),release=good('release');
 const admissions=[good('course / admission'),good('course / build')];
 const deploy=good('course / deploy',[step('Verify all five deployed worker image digests and runtime identities')]);
 const compat=good('course-source-compatible',[step('Record exact source compatibility without a worker rebuild')]);
 assert.equal(inspectControlledCourseJobs(inventory([schema,release,...admissions,deploy])).kind,'exact-worker-deployment');
 assert.equal(inspectControlledCourseJobs(inventory([schema,release,compat])).kind,'same-worker-source');
 for(const rows of [[schema,release,good('course / deploy')],[schema,release],[release,compat],[schema,release,...admissions,deploy,compat]]) {
  assert.notEqual(inspectControlledCourseJobs(inventory(rows)).state,'passed');
 }
 assert.equal(inspectControlledCourseJobs({jobs:[schema,release,compat],total_count:9}).state,'invalid');
});

test('a later failed controller cannot replace the admitted original run for this commit',async()=>{
 const {canonicalCourseControllerRun}=await import('../../lib/ai/runtime/code-repair-policy.mjs');
 const first={id:10,head_sha:'release',head_branch:'main',event:'workflow_dispatch',
   path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'}};
 const later={...first,id:11,status:'completed',conclusion:'failure'};
 assert.equal(canonicalCourseControllerRun([later,first],'release',10),first);
 assert.equal(canonicalCourseControllerRun([later],'release',10),undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {repairDeploymentState,IN_FLIGHT_REPAIR_TIMEOUT_MINUTES} from '../../lib/ai/runtime/code-repair-policy.mjs';
const code=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
// Execute the production decision with authenticated-GitHub responses supplied
// by this fixture. Refactoring local variable names cannot change this contract.
const start=code.indexOf('async function reconcileParisNewerMain(');
const end=code.indexOf('async function runParisCodeRepairTick(',start);
assert.ok(start>=0 && end>start);
const reconcile=new Function('repairDeploymentState','IN_FLIGHT_REPAIR_TIMEOUT_MINUTES',
 stripTypeScriptTypes(code.slice(start,end))+';return reconcileParisNewerMain;')(
 repairDeploymentState,IN_FLIGHT_REPAIR_TIMEOUT_MINUTES);
const currentSha='b'.repeat(40),originalSha='a'.repeat(40);
const deployment={workflow:'deploy-admin.yml',origin:'https://admin.fixture.invalid'};
const success=[
 {id:1,name:'CI'}, {id:2,name:'Integrity Gate'},
 {id:3,name:'Deploy Admin',path:'.github/workflows/deploy-admin.yml',event:'workflow_dispatch',head_branch:'main'},
].map(run=>({...run,head_sha:currentSha,status:'completed',conclusion:'success',created_at:'2026-12-02T00:00:00Z'}));
async function decide(runs,ancestry='ahead') {
 return reconcile({repair:{release_sha:originalSha},deployments:[deployment],
  currentMain:{object:{sha:currentSha}},gh:async path=>{
   if(path.startsWith('/compare/'))return {status:ancestry};
   if(path===`/actions/runs?head_sha=${currentSha}&per_page=100`)return {workflow_runs:runs};
   throw Error('Unexpected GitHub read: '+path);
  }});
}
test('newer main requires exact-SHA successful independent checks and deployment evidence',async()=>{
 assert.equal((await decide(success)).state,'validated-newer-target');
 for(const missing of [1,2,3]) {
  assert.notEqual((await decide(success.filter(run=>run.id!==missing))).state,'validated-newer-target');
 }
 assert.notEqual((await decide(success.map(run=>({...run,head_sha:originalSha})))).state,'validated-newer-target');
 assert.equal((await decide(success,'diverged')).state,'release-not-ancestor-of-main');
});
test('a later failed exact-SHA check or deployment cannot be hidden by an older success',async()=>{
 for(const prior of success) {
  const failed={...prior,id:prior.id+10,created_at:'2026-12-02T00:10:00Z',conclusion:'failure'};
  const result=await decide([...success,failed]);
  assert.equal(result.state,'newer-main-validation-failed');
  assert.equal(result.immutableReleaseSha,originalSha);
 }
});
test('verification uses selected target but original immutable release receipt remains',()=>{
 assert.match(code,/const targetSha=repair.verification\?\.releaseReconciliation/);
 assert.match(code,/releaseSha:targetSha/);
 assert.match(code,/immutableReleaseSha:repair.release_sha/);
 assert.match(code,/if\(!runtimeEvidence.passed\)/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {requireApprovedWebChild} from './require-approved-web-child.mjs';
const repo='elevate-for-humanity/Elevate-lms',sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',
 GITHUB_WORKFLOW_REF:repo+'/.github/workflows/release-approved-google-web.yml@refs/heads/main',
 GITHUB_SHA:sha,REQUESTED_SHA:sha,REQUESTED_CONTROLLER_ID:'123',GOOGLE_RELEASE_HOLD:'false',GITHUB_RUN_ID:'123',GH_TOKEN:'fixture'};
function setup({owner=123,schema=234}={}){
 const gates=[];
 const deps={
  read:async()=>{gates.push('claim');return {runId:owner}},
  verifyCI:async()=>gates.push('ci'),
  verifySchema:async options=>{assert.equal(options.expectedControllerId,123);gates.push('schema');
   return {verified:true,commit:sha,controllerRunId:123,schemaJobId:schema};},
 };
 return {gates,deps};
}

for(const component of ['admin','lms','marketing','store']){
 test(`${component} accepts only its actual native parent and resumes the same run`,async()=>{
  const f=setup();
  const first=await requireApprovedWebChild({...env,RELEASE_COMPONENT:component},f.deps);
  const next=await requireApprovedWebChild({...env,RELEASE_COMPONENT:component,GITHUB_RUN_ATTEMPT:'2'},f.deps);
  assert.deepEqual(first,next);
  assert.deepEqual(f.gates,['claim','ci','schema','claim','ci','schema']);
  assert.equal(next.runId,123);
 });
}
test('separate same-SHA process has no submit authority',async()=>{
 const f=setup();
 const base={...env,RELEASE_COMPONENT:'admin'};
 for(const patch of [{GITHUB_RUN_ID:'124'},{GITHUB_WORKFLOW_REF:repo+'/.github/workflows/deploy-admin.yml@refs/heads/main'},
  {GITHUB_REF:'refs/heads/other'},{RELEASE_PINNED_SHA:'b'.repeat(40)},{GOOGLE_RELEASE_HOLD:'true'}]){
  await assert.rejects(requireApprovedWebChild({...base,...patch},f.deps),/IDENTITY_REQUIRED/);
 }
 assert.deepEqual(f.gates,[]);
});
test('a requested SHA the reviewed schema release does not carry has no submit authority',async()=>{
 // The pinned-SHA checker (Dec 27, 2026) verifies the requested SHA
 // against the reviewed schema release, not GITHUB_SHA: a foreign
 // requested SHA passes the identity shape, then dies at the schema
 // gate after read-only claim and schema verification. It is never
 // admitted.
 const f=setup();
 await assert.rejects(requireApprovedWebChild({...env,RELEASE_COMPONENT:'admin',REQUESTED_SHA:'b'.repeat(40)},f.deps),/SCHEMA_REQUIRED/);
 assert.deepEqual(f.gates,['claim','ci','schema']);
});
test('bad owner or missing schema never admits a resumed job',async()=>{
 const base={...env,RELEASE_COMPONENT:'admin'};
 await assert.rejects(requireApprovedWebChild(base,setup({owner:99}).deps),/NO_OWNED_PARENT/);
 await assert.rejects(requireApprovedWebChild(base,setup({schema:null}).deps),/SCHEMA_REQUIRED/);
});

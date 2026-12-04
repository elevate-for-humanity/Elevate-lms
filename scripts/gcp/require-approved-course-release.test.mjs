import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {requireApprovedCourseRelease} from './require-approved-course-release.mjs';
const repo='elevate-for-humanity/Elevate-lms',sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',
 GITHUB_WORKFLOW_REF:`${repo}/.github/workflows/release-approved-google-web.yml@refs/heads/main`,
 GOOGLE_RELEASE_HOLD:'false',GITHUB_SHA:sha,REQUESTED_SHA:sha,GITHUB_RUN_ID:'200',GH_TOKEN:'test'};
const setup=(schema={verified:true,commit:sha,schemaJobId:101,controllerRunId:200})=>{
 const reads=[];
 return {reads,deps:{
  verifyCI:async e=>{assert.equal(e.GITHUB_SHA,sha);reads.push('CI');},
  verifySchema:async input=>{assert.equal(input.sha,sha);assert.equal(input.expectedControllerId,200);reads.push('schema');return schema;},
  request:()=>assert.fail('There must be no separate provider submission or inventory lookup.'),
 }};
};
test('wrong SHA, fork, direct worker caller, missing approval or hold cannot reach effects',async()=>{
 const s=setup();
 for(const patch of [{REQUESTED_SHA:'b'.repeat(40)},{GITHUB_REPOSITORY:'a/fork'},{GITHUB_REF:'refs/heads/other'},
  {GITHUB_EVENT_NAME:'push'},{GOOGLE_RELEASE_HOLD:'true'},{GITHUB_WORKFLOW_REF:env.GITHUB_WORKFLOW_REF.replace('release-approved-google-web','deploy-google-course-worker')}]){
  await assert.rejects(requireApprovedCourseRelease({...env,...patch},s.deps),/IDENTITY_REQUIRED/);
 }
 assert.deepEqual(s.reads,[]);
});
test('failed CI or absent, wrong, interrupted schema cannot admit Course Builder',async()=>{
 const s=setup();await assert.rejects(requireApprovedCourseRelease(env,{...s.deps,verifyCI:async()=>{throw Error('CI_FAILED');}}),/CI_FAILED/);
 assert.deepEqual(s.reads,[]);
 for(const schema of [null,{verified:true,commit:sha},{verified:true,commit:sha,controllerRunId:99,schemaJobId:101}]){
  const f=setup(schema);
  await assert.rejects(requireApprovedCourseRelease(env,f.deps),/SCHEMA_REQUIRED/);
  assert.deepEqual(f.reads,['CI','schema']);
 }
});
test('re-entry after interruption uses the same controller receipt without a new provider request',async()=>{
 const s=setup();
 const results=await Promise.all([requireApprovedCourseRelease(env,s.deps),
  requireApprovedCourseRelease({...env,GITHUB_RUN_ATTEMPT:'2'},s.deps)]);
 assert.deepEqual(results,[{commit:sha,controllerRunId:200,schemaJobId:101},{commit:sha,controllerRunId:200,schemaJobId:101}]);
});
test('no second Course Builder workflow can be submitted after a lost response',()=>{
 const course=readFileSync(new URL('../../.github/workflows/deploy-google-course-worker.yml',import.meta.url),'utf8');
 const caller=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
 const dispatch=readFileSync(new URL('./release-approved-web.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(course,/workflow_dispatch:|\n  push:|\/dispatches/);
 assert.match(course,/workflow_call:/);
 assert.equal([...caller.matchAll(/uses: \.\/\.github\/workflows\/deploy-google-course-worker\.yml/g)].length,1);
 assert.match(caller,/needs\.release\.outputs\.course_required == 'true'/);
 assert.doesNotMatch(dispatch,/deploy-google-course-worker\.yml/);
});

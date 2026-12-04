import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyCourseSourcePaths,courseSourceScope} from './course-release-scope.mjs';

test('all Docker image COPY files and directory contents still request worker coverage',()=>{
 const dockerfile=readFileSync(new URL('../../Dockerfile.ultimate-worker',import.meta.url),'utf8');
 const sources=[...dockerfile.matchAll(/^COPY (.+)$/gm)].flatMap(([,rest])=>{
  const words=rest.trim().split(/\s+/);
  if(words.some(word=>word.startsWith('--from=')))return [];
  return words.filter(word=>!word.startsWith('--')).slice(0,-1);
 });
 assert.ok(sources.length>10);
 for(const path of sources){
  const probe=path.split('/').at(-1).includes('.')?path:path+'/__runtime_source__';
  assert.equal(classifyCourseSourcePaths([probe]).required,true,'uncovered image path '+path);
 }
});
test('unrelated documentation or portal changes do not consume Course Builder credits',()=>{
 assert.equal(classifyCourseSourcePaths(['README.md','apps/admin/app/layout.tsx','docs/handbook.md']).required,false);
 assert.equal(classifyCourseSourcePaths(['workers/admin-speech-cache.mjs']).required,true);
 assert.equal(classifyCourseSourcePaths(['supabase/migrations/20261201080000_lesson_autopilot_runtime.sql']).required,true);
 assert.equal(classifyCourseSourcePaths(['docs/ultimate-course-builder/lessons/rules.md']).required,true);
});
test('a still-unshipped worker change survives a docs-only main successor',()=>{
 const old='a'.repeat(40), exact='c'.repeat(40), calls=[];
 const plan=courseSourceScope({lastVerifiedWorkerSha:old,approvedSha:exact,execute:(cmd,args)=>{
  assert.equal(cmd,'git');calls.push(args);
  return args[0]==='diff'?'workers/important.ts\0README.md\0':'';
 }});
 assert.equal(plan.required,true);
 assert.deepEqual(calls,[['merge-base','--is-ancestor',old,exact],['diff','--no-renames','--name-only','-z',old,exact,'--']]);
 assert.throws(()=>courseSourceScope({lastVerifiedWorkerSha:'main',approvedSha:exact}),/IDENTITY_REQUIRED/);
 assert.throws(()=>courseSourceScope({lastVerifiedWorkerSha:old,approvedSha:exact,execute:()=>{throw Error('not ancestor')}}),/not ancestor/);
});

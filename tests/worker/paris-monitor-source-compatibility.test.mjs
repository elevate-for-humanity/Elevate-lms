import test from 'node:test';
import assert from 'node:assert/strict';
import {runMonitor as run} from '../helpers/paris-monitor-harness.mjs';

const expected='a'.repeat(40),runtime='b'.repeat(40);
const receipt={head_sha:runtime,head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/deploy-admin.yml',status:'completed',conclusion:'success'};
const reached=result=>result.urls.some(url=>url.endsWith('/api/cron/paris-code-repair'));
test('a queued monitor accepts a newer descendant only with its exact successful Admin release',()=>{
 const result=run({comparison:{status:'behind',files:[{filename:'lib/devstudio/paris-code-engineer.ts'}]},runs:[receipt]});
 assert.equal(result.failure,null);assert.equal(reached(result),true);
 assert.match(result.outputs,new RegExp('runtime_sha='+runtime));
 assert.ok(result.urls.some(url=>url.includes('head_sha='+runtime)));
});
test('a newer runtime without the exact completed release stays blocked',()=>{
 for(const runs of [[],[{...receipt,head_sha:expected}],[{...receipt,conclusion:'failure'}],
  [{...receipt,status:'in_progress'}],[{...receipt,head_branch:'other'}],
  [{...receipt,path:'.github/workflows/deploy-google-marketing-trigger.yml'}],
  [{...receipt,event:'pull_request'}]]){
  const result=run({comparison:{status:'behind'},runs});
  assert.equal(reached(result),false);assert.match(result.outputs,/recovery_blocked=admin_source/);
 }
});
test('an older runtime still blocks changed control-plane source',()=>{
 for(const filename of ['lib/devstudio/paris-code-engineer.ts','apps/admin/app/api/cron/paris-code-repair/route.ts','packages/runtime/index.ts']){
  const result=run({comparison:{status:'ahead',files:[{filename}]},runs:[receipt]});
  assert.equal(reached(result),false);assert.match(result.outputs,/recovery_blocked=admin_source/);
 }
});
test('exact source and unchanged control-plane source can proceed',()=>{
 assert.equal(reached(run({health:{ready:true,agenticExecutorReady:true,commit:expected}})),true);
 assert.equal(reached(run({comparison:{status:'ahead',files:[{filename:'components/header.tsx'}]}})),true);
});
test('divergent source, incomplete changes and renamed control-plane files remain blocked',()=>{
 for(const comparison of [{status:'diverged',files:[]},{status:'ahead'},
  {status:'ahead',files:Array.from({length:300},()=>({filename:'components/x.tsx'}))},
  {status:'ahead',files:[{filename:'components/x.tsx',previous_filename:'lib/planner.ts'}]}]){
  const result=run({comparison,runs:[receipt]});assert.equal(reached(result),false);
 }
});
test('failed release-evidence authorization cannot advance the repair',()=>{
 const result=run({comparison:{status:'behind'},receipt_error:true});
 assert.equal(result.failure,'HTTPError');assert.equal(reached(result),false);
});

test('missing origin or timeout settings fail before dispatch without ambient defaults',()=>{
 for(const [key,value,error] of [
  ['PARIS_ADMIN_ORIGIN','','PARIS_ADMIN_ORIGIN_INVALID'],
  ['PARIS_HEALTH_TIMEOUT_SECONDS','','PARIS_SETTING_REQUIRED:PARIS_HEALTH_TIMEOUT_SECONDS'],
  ['PARIS_HEALTH_TIMEOUT_SECONDS','0','PARIS_SETTING_REQUIRED:PARIS_HEALTH_TIMEOUT_SECONDS'],
 ]) {
  const result=run({env:{[key]:value}});
  assert.equal(result.failure,error);
  assert.equal(reached(result),false);
  assert.equal(result.dispatches.length,0);
 }
});

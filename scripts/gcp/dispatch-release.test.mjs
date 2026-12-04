import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchRelease} from './dispatch-release.mjs';
const sha='a'.repeat(40);
test('every service including the legacy worker uses only the existing controller and exact main',()=>{
 for(const component of ['elevate-ultimate-worker','admin','lms','store','marketing']){
  const calls=[];const r=dispatchRelease(component,{sha,run:args=>{calls.push(args);return args.join(' ').includes('/runs?')?'{"total_count":0,"workflow_runs":[]}':sha;}});
  assert.equal(r.verifiedLive,false);
  assert.ok(calls.at(-1).some(x=>x.includes('release-approved-google-web.yml/dispatches')));
  assert.ok(calls.at(-1).includes('inputs[requested_sha]='+sha));
 }
});
test('a previously admitted exact controller request is not replaced',()=>{
 let writes=0;
 const result=dispatchRelease('course-builder',{sha,run:args=>{
  if(args.includes('POST'))writes++;
  return args.join(' ').includes('/runs?')?JSON.stringify({total_count:1,workflow_runs:[{id:1,head_sha:sha}]}):sha;
 }});
 assert.equal(result.status,'already_requested');
 assert.equal(writes,0);
});
test('stale source commit never dispatches',()=>{let writes=0;assert.throws(()=>dispatchRelease('admin',{sha:'b'.repeat(40),run:args=>{if(args.includes('POST'))writes++;return sha;}}),/Only current main/);assert.equal(writes,0);});
test('rejects an old provider webhook without sending credentials',()=>{assert.throws(()=>dispatchRelease('https://old.example/webhook',{run:()=>assert.fail('must not call network')}),/webhook/);});

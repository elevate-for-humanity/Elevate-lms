import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
const stamp='2026-11-30T18:00:00.0000000Z ';
const exit='##[error]Process completed with exit code 1.';
const excerpt=(lines,limit)=>failedWorkflowLogExcerpt([...lines,...Array.from({length:20},(_,i)=>`cleanup ${i}`),exit].map(x=>stamp+x).join('\n'),limit);
const suite='tests/unit/example.test.ts';
const src='lib/devstudio/example.ts';
const other='lib/devstudio/other.ts';
const suite2='tests/unit/other.test.ts';
const noisy=Array.from({length:6},(_,i)=>`diagnostic ${i}: ${'x'.repeat(350)}`);
test('preserve both suites and original stack context under added context budget pressure',()=>{
 const result=excerpt([`FAIL ${suite}`,'',`    at validate (${src}:42:7)`,...noisy,`FAIL ${suite2}`,'',`    at validate (${other}:42:7)`,...noisy]);
 for(const x of [suite,src,suite2,other,exit]) assert.ok(result.includes(x),x);
 assert.ok(result.length<=3600);
});
test('prefer delayed stack frames over earlier verbose optional context',()=>{
 const result=excerpt([`FAIL ${suite}`,'','Expected: true',...Array.from({length:4},()=>`diagnostic ${'x'.repeat(600)}`),`    at validate (${src}:42:7)`], 1200);
 assert.ok(result.includes(src));assert.ok(result.includes(exit));assert.ok(result.length<=1200);
});
test('delayed context still redacts credentials and preserves exit receipt',()=>{
 const result=excerpt([`FAIL ${suite}`,'','Expected: true','token=fixture-token','Authorization: Bearer fixture-bearer',`    at validate (${src}:42:7)`]);
 assert.match(result,/credential=\[redacted\]/);assert.doesNotMatch(result,/fixture-token|fixture-bearer/);assert.ok(result.includes(src));assert.ok(result.includes(exit));
});

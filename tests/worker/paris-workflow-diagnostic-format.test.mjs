import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const path='tests/unit/marketing-image-decode.test.ts';
const stamp='2026-11-29T19:50:17.3255650Z ';
const cleanup=Array.from({length:20},(_,i)=>stamp+'cleanup '+i);

test('colored Vitest failure retains the named source and line through later cleanup',()=>{
  // Diagnostic format observed in exact-main CI job 141468939814.
  const excerpt=failedWorkflowLogExcerpt([
    stamp+'\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m '+path+'\x1b[2m > \x1b[22mpublic image delivery',
    stamp+'\x1b[31m\x1b[1mAssertionError\x1b[22m: expected 640 to be greater than 640\x1b[39m',
    stamp+'\x1b[36m \x1b[2m❯\x1b[22m '+path+':\x1b[2m31:24\x1b[22m\x1b[39m',
    ...cleanup, '##[error]Process completed with exit code 1.',
  ].join('\n'));
  assert.match(excerpt,/FAIL\s+tests\/unit\/marketing-image-decode\.test\.ts/);
  assert.ok(excerpt.includes(path+':31:24'));
  assert.ok(!excerpt.includes('\x1b'));
  const tree=[path,'lib/marketing/image-delivery.ts','lib/unrelated.ts'].map(path=>({type:'blob',path}));
  assert.equal(rankSourcePaths(excerpt,tree)[0],path);
});

test('node TAP diagnostics retain the location beyond the initial failure lines',()=>{
  const location='/home/runner/work/Elevate-lms/Elevate-lms/scripts/qa/portal-acceptance-concurrency.test.mjs:146:1';
  const excerpt=failedWorkflowLogExcerpt([
    stamp+'not ok 3 - portal acceptance', stamp+'  ---', stamp+'  duration_ms: 19',
    stamp+"  type: 'test'", stamp+"  location: '"+location+"'", stamp+"  failureType: 'testCodeFailure'",
    stamp+"  error: 'expected acceptance'", ...cleanup, '##[error]Process completed with exit code 1.',
  ].join('\n'));
  assert.ok(excerpt.includes(location));
  assert.ok(excerpt.includes('expected acceptance'));
});

test('terminal styling cannot break credential redaction',()=>{
  const excerpt=failedWorkflowLogExcerpt('##[error] FAIL: credential rejected\n'+
    '\x1b[31mtoken\x1b[0m=fixture-token\nAuthorization: Bearer fixture-bearer');
  assert.doesNotMatch(excerpt,/fixture-token|fixture-bearer|\x1b/);
});

test('existing plain diagnostics stay bounded and redact credentials',()=>{
  const excerpt=failedWorkflowLogExcerpt('line\n'.repeat(10000)+
    'Authorization: Bearer fixture-bearer\ntoken=fixture-token\n##[error] test failed',1200);
  assert.ok(excerpt.length<=1200);
  assert.match(excerpt,/test failed/);
  assert.doesNotMatch(excerpt,/fixture-token|fixture-bearer/);
});

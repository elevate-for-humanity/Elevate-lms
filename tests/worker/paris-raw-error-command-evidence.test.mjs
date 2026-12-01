import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths,rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const path='lib/marketing/image-delivery.ts';
const tree=[path,'lib/billing/contracts.ts'].map(path=>({type:'blob',path}));
const cleanup=Array.from({length:25},(_,i)=>`cleanup ${i}`);
const exit='##[error]Process completed with exit code 1.';

test('raw file-bearing error command survives cleanup and maps to authenticated source',()=>{
 const excerpt=failedWorkflowLogExcerpt([
  `2026-12-01T08:00:00Z ::error file=${path},line=17::DESIGN_POLICY: invalid image`,
  ...cleanup,exit,
 ].join('\n'));
 assert.match(excerpt,/DESIGN_POLICY: invalid image/);
 assert.deepEqual(workflowLogSourcePaths(excerpt,tree),[path]);
 assert.equal(rankSourcePaths(excerpt,tree,'preserve billing')[0],path);
 assert.deepEqual(workflowLogSourcePaths(excerpt,[]),[]);
});

test('raw property-free error command retains root diagnostic with redaction and bounds',()=>{
 const excerpt=failedWorkflowLogExcerpt([
  '::error::Container exited before becoming healthy.',
  'Authorization: Bearer fixture-secret', ...cleanup,exit,
 ].join('\n'),500);
 assert.match(excerpt,/Container exited before becoming healthy/);
 assert.match(excerpt,/exit code 1/);
 assert.doesNotMatch(excerpt,/fixture-secret/);
 assert.ok(excerpt.length<=500);
});

test('warnings and malformed error commands do not anchor failure excerpts',()=>{
 const excerpt=failedWorkflowLogExcerpt([
  '::warning file=lib/billing/contracts.ts::irrelevant warning',
  '::error missing delimiter', ...cleanup,exit,
 ].join('\n'));
 assert.doesNotMatch(excerpt,/irrelevant warning|missing delimiter/);
 assert.deepEqual(workflowLogSourcePaths(excerpt,tree),[]);
});

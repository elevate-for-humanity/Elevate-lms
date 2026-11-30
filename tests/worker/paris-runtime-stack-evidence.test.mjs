import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const source = 'lib/devstudio/example.ts';
const tree = [{type:'blob',path:source},{type:'blob',path:'lib/unrelated.ts'}];
const stamp = '2026-11-30T15:53:00.0000000Z ';
const exit = '##[error]Process completed with exit code 1.';
const cleanup = Array.from({length:20}, (_, i) => `cleanup ${i}`);
const excerpt = lines => failedWorkflowLogExcerpt([...lines,...cleanup,exit].map(line => stamp+line).join('\n'));

test('native runtime exceptions retain repository stack frames beyond the first two frames', () => {
  for (const name of ['TypeError','ReferenceError','SyntaxError','RangeError','AssertionError [ERR_ASSERTION]','Error']) {
    const evidence = excerpt([`${name}: fixture failure`, '    at internal (node:internal:1:1)', '    at internal (node:internal:2:1)', `    at handler (file:///home/runner/work/Elevate-lms/Elevate-lms/${source}:42:7)`]);
    assert.ok(evidence.includes(name+': fixture failure'), name);
    assert.deepEqual(workflowLogSourcePaths(evidence,tree),[source],name);
    assert.equal(rankSourcePaths(evidence,tree)[0],source);
    assert.deepEqual(workflowLogSourcePaths(evidence,tree.slice(1)),[]);
  }
});

test('runtime evidence redacts credentials and retains exit evidence within the budget', () => {
  const evidence = excerpt(['TypeError: fixture failure token=fixture-secret',`    at handler (${source}:42:7)`,'Authorization: Bearer fixture-bearer']);
  assert.match(evidence,/TypeError: fixture failure/);
  assert.match(evidence,/credential=\[redacted\]/);
  assert.doesNotMatch(evidence,/fixture-secret|fixture-bearer/);
  assert.match(evidence,/Process completed with exit code 1/);
  assert.ok(evidence.length<=3600);
});

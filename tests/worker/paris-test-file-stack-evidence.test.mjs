import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const suite = 'tests/unit/example.test.ts';
const source = 'lib/devstudio/example.ts';
const tree = [suite, source].map(path => ({type:'blob',path}));
const stamp = '2026-11-30T18:00:00.0000000Z ';
const exit = '##[error]Process completed with exit code 1.';
const cleanup = Array.from({length:20}, (_, i) => `cleanup ${i}`);
const excerpt = lines => failedWorkflowLogExcerpt([...lines,...cleanup,exit].map(line => stamp+line).join('\n'));

test('failed test-file summaries retain delayed application stack frames for source discovery', () => {
  const evidence = excerpt([`FAIL ${suite} > rejects invalid input`, '', 'Expected: true', 'Received: false', `    at validate (${source}:42:7)`]);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree),[suite,source]);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree.slice(0,1)),[suite]);
  assert.match(evidence,/Process completed with exit code 1/);
});

test('additional test failure context is redacted and bounded', () => {
  const evidence = excerpt([`FAIL ${suite}`, '', 'Expected: true', 'token=fixture-token', 'Authorization: Bearer fixture-bearer', `    at validate (${source}:42:7)`]);
  assert.match(evidence,/credential=\[redacted\]/);
  assert.doesNotMatch(evidence,/fixture-token|fixture-bearer/);
  assert.ok(evidence.length<=3600);
});

test('explicit failed suite paths outrank incidental passing-suite references in bounded discovery', () => {
  const passing = Array.from({length:12}, (_, i) => 'tests/unit/passing-' + i + '.test.ts');
  const second = 'tests/unit/another-failure.test.ts';
  const log = [...passing.map(path => stamp + '  ✓ ' + path),
    stamp + '  FAIL  ' + suite + ' > fails validation',
    stamp + '  FAIL  ' + second + ' > fails publication',
    stamp + '    at validate (' + source + ':42:7)'].join('\n');
  const inventory = [...passing, suite, second, source].map(path => ({type:'blob',path}));
  assert.deepEqual(workflowLogSourcePaths(log, inventory).slice(0,2), [suite,second]);
  assert.equal(workflowLogSourcePaths(log, inventory).length,12);
  assert.deepEqual(workflowLogSourcePaths(log, tree), [suite,source]);
});

test('failed summary hints still reject traversal and non-repository paths', () => {
  const log = [stamp + 'FAIL /tmp/' + suite, stamp + 'FAIL ../' + suite,
    stamp + 'FAIL tests/unit/missing.test.ts', stamp + 'at ' + source + ':42:7'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,tree),[source]);
});

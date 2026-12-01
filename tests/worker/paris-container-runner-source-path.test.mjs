import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogPathReferences,workflowLogSourcePaths,rankSourcePaths,rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const root = '/__w/Elevate-lms/Elevate-lms/';
const path = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const tree = [path, 'lib/billing/contracts.ts'].map(path => ({type:'blob',path}));

test('maps GitHub Actions job-container paths and file URLs to exact repository filenames', () => {
  for (const prefix of [root, 'file://'+root]) {
    assert.deepEqual(workflowLogPathReferences(`Error: failure at (${prefix}${path}:42:7)`), [path]);
  }
});

test('container diagnostics survive workflow excerpt, exact lookup, ranking and inventory', () => {
  const evidence = failedWorkflowLogExcerpt([
    'TypeError: fixture failure',
    `    at handler (file://${root}${path}:42:7)`,
    'Authorization: Bearer fixture-secret',
    ...Array.from({length:20},(_,i)=>'cleanup '+i),
    '##[error]Process completed with exit code 1.',
  ].join('\n'));
  assert.doesNotMatch(evidence,/fixture-secret/);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree),[path]);
  assert.equal(rankSourcePaths(evidence,tree,'preserve billing')[0],path);
  assert.deepEqual(rememberSourcePaths([],workflowLogSourcePaths(evidence,tree)),[path]);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree.slice(1)),[]);
});

test('container support still rejects foreign roots, traversal and missing blobs', () => {
  const invalid = [
    '/tmp'+root+path, '/__w/Other/Other/'+path,
    'file:////'+root.slice(1)+path, root+'lib/../'+path,
    root+'lib/.env', root+'lib/photo.png',
  ].join('\n');
  assert.deepEqual(workflowLogPathReferences(invalid),[]);
  assert.deepEqual(workflowLogSourcePaths(root+'lib/missing.ts',tree),[]);
});

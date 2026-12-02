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

test('maps Docker action workspace mount paths without inventing repository files', () => {
  for (const prefix of ['/github/workspace/', 'file:///github/workspace/']) {
    assert.deepEqual(workflowLogPathReferences(`Error: failure at (${prefix}${path}:42:7)`), [path]);
  }
});

test('Docker action source survives redacted excerpt, authenticated lookup and ranking', () => {
  const log = failedWorkflowLogExcerpt(`TypeError: failure\n    at handler (file:///github/workspace/${path}:42:7)\nAuthorization: Bearer fixture-secret\n##[error]Process completed with exit code 1`);
  assert.doesNotMatch(log, /fixture-secret/);
  assert.deepEqual(workflowLogSourcePaths(log, tree), [path]);
  assert.equal(rankSourcePaths(log, tree, 'preserve billing')[0], path);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(log, tree)), [path]);
  assert.deepEqual(workflowLogSourcePaths(log, tree.slice(1)), []);
});

test('Docker action mount matching does not accept foreign roots, traversal or binary files', () => {
  const invalid = ['/tmp/github/workspace/'+path, '/github/workspace-other/'+path,
    'file:////github/workspace/'+path, '/github/workspace/lib/../'+path,
    '/github/workspace/lib/.env', '/github/workspace/lib/photo.png'].join('\n');
  assert.deepEqual(workflowLogPathReferences(invalid), []);
});

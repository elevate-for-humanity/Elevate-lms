import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogPathReferences, workflowLogSourcePaths, rankSourcePaths, rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const root = 'D:/a/Elevate-lms/Elevate-lms/';
const path = 'lib/example.ts';
const tree = [{type:'blob',path}, {type:'blob',path:'lib/other.ts'}];

test('maps standard Windows file URLs as well as native drive paths', () => {
  for (const prefix of ['file:///'+root, root, root.replaceAll('/', '\\')]) {
    assert.deepEqual(workflowLogPathReferences(`Error: failure at (${prefix}${path}:12:5)`), [path]);
  }
});

test('Windows stack hint survives workflow excerpt, authenticated lookup, ranking and inventory', () => {
  const excerpt = failedWorkflowLogExcerpt(`Error: failure\n    at file:///${root}${path}:12:5\n##[error]Process completed with exit code 1`);
  assert.deepEqual(workflowLogSourcePaths(excerpt, tree), [path]);
  assert.equal(rankSourcePaths(excerpt, tree)[0], path);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(excerpt, tree)), [path]);
});

test('Windows URL support does not recognize arbitrary absolute paths or missing blobs', () => {
  const invalid = [`/D:/a/Elevate-lms/Elevate-lms/${path}:1`, `file:////${root}${path}:1`, `file:///D:/tmp/Elevate-lms/Elevate-lms/${path}:1`, `file:///${root.replace('Elevate-lms/Elevate-lms','Other/Other')}${path}:1`, `file:///${root}lib/../${path}:1`].join('\n');
  assert.deepEqual(workflowLogPathReferences(invalid), []);
  assert.deepEqual(workflowLogSourcePaths(`file:///${root}lib/missing.ts:1`, tree), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogPathReferences, workflowLogSourcePaths, rankSourcePaths, rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const route = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const testPath = 'tests/worker/paris-source-discovery.test.mjs';
const tree = [route, testPath, 'lib/notifications/email.ts'].map(path => ({type:'blob',path}));

test('maps dot-relative Next and TypeScript diagnostics to exact repository filenames', () => {
  const log = `./${route}:42:7\n.\\${testPath.replaceAll('/','\\')}(12,1): error TS2322`;
  assert.deepEqual(workflowLogPathReferences(log), [route,testPath]);
  assert.deepEqual(workflowLogSourcePaths(log, tree), [route,testPath]);
});
test('exact dot-relative test references survive ranking and checkpoint inventory', () => {
  assert.equal(rankSourcePaths(`./${testPath}:12:1`, tree)[0], testPath);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(`./${route}`, tree)), [route]);
});
test('dot-relative hints cannot introduce unlisted, protected, traversal or foreign absolute paths', () => {
  const log = [`../${route}`, `/tmp/./${route}`, `other/./${route}`, `./lib/../${route}`, './lib/.env', `./${testPath}`, './lib/missing.ts'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log, tree.filter(e => e.path === route)), []);
  assert.deepEqual(workflowLogSourcePaths(log, tree), [testPath]);
});
test('bare and known runner-root paths keep their existing mapping', () => {
  assert.deepEqual(workflowLogSourcePaths(`${route}:1:1\nfile:///home/runner/work/Elevate-lms/Elevate-lms/${testPath}:2:3`, tree), [route,testPath]);
});

test('redacted workflow excerpt feeds authenticated source discovery', async () => {
  const {failedWorkflowLogExcerpt} = await import('../../lib/devstudio/paris-workflow-evidence.mjs');
  const log = `Authorization: Bearer fixture-secret\n\x1b[31m./${route}:42:7\x1b[0m\n##[error]Type error`;
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.doesNotMatch(excerpt, /fixture-secret/);
  assert.deepEqual(workflowLogSourcePaths(excerpt, tree), [route]);
});

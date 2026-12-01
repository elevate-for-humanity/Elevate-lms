import test from 'node:test';
import assert from 'node:assert/strict';
import { workflowLogPathReferences, workflowLogSourcePaths, rankSourcePaths, rememberSourcePaths } from '../../lib/devstudio/paris-source-discovery.mjs';
import { failedWorkflowLogExcerpt } from '../../lib/devstudio/paris-workflow-evidence.mjs';

const route = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const script = 'scripts/gcp/require-reviewed-schema-release.mjs';
const tree = [route, script, 'lib/billing/contracts.ts'].map(path => ({type: 'blob', path}));

test('GitHub error annotation directly adjoining a compiler filename yields an exact hint', () => {
  const log = `2026-11-30T22:00:00.000Z ##[error]${route}(42,7): error TS2322`;
  assert.deepEqual(workflowLogPathReferences(log), [route]);
  assert.deepEqual(workflowLogSourcePaths(log, tree), [route]);
});

test('annotated runner paths survive redaction, ranking and durable inventory', () => {
  const excerpt = failedWorkflowLogExcerpt(`Authorization: Bearer fixture-secret\n##[error]file:///opt/elevate-marketing-runner/_work/Elevate-lms/Elevate-lms/${script}:51:72\nProcess completed with exit code 1`);
  assert.doesNotMatch(excerpt, /fixture-secret/);
  assert.deepEqual(workflowLogSourcePaths(excerpt, tree), [script]);
  assert.equal(rankSourcePaths(excerpt, tree, 'preserve billing')[0], script);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(excerpt, tree)), [script]);
});

test('annotation boundary does not admit traversal, foreign roots, missing blobs or binary fixtures', () => {
  const log = [`##[error]../${route}`, `##[error]/tmp/${route}`, `##[error]./lib/../${route}`, '##[error]lib/.env', '##[error]lib/missing.ts', '##[error]lib/photo.png', `##[error]${route}`].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log, [...tree, {type: 'blob', path: 'lib/photo.png'}, {type: 'tree', path: 'lib/missing.ts'}]), [route]);
});

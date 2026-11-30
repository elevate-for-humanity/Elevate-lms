import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogPathReferences, workflowLogSourcePaths, rankSourcePaths, rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const root = '/opt/elevate-marketing-runner/_work/Elevate-lms/Elevate-lms/';
const schema = 'scripts/gcp/require-reviewed-schema-release.mjs';
const activation = 'scripts/gcp/activate-tested-public-revision.mjs';
const tree = [schema, activation, 'scripts/gcp/other.mjs'].map(path => ({type:'blob',path}));
const stack = `file://${root}${schema}:51\n    at requireReviewedSchemaRelease (file://${root}${schema}:51:72)\n    at async file://${root}${activation}:260:18`;

test('maps observed Marketing deployment stack paths to exact repository-relative files', () => {
  assert.deepEqual(workflowLogPathReferences(stack), [schema, activation]);
  assert.deepEqual(workflowLogSourcePaths(stack, tree), [schema, activation]);
});
test('redacted workflow excerpt retains exact source hints for ranking and checkpoint inventory', () => {
  const excerpt = failedWorkflowLogExcerpt(`Error: SCHEMA_RELEASE_REQUIRED_JOB_FAILED\n${stack.split('\n')[1]}\n##[error]Process completed with exit code 1`);
  assert.deepEqual(workflowLogSourcePaths(excerpt, tree), [schema]);
  assert.equal(rankSourcePaths(excerpt, tree)[0], schema);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(excerpt, tree)), [schema]);
});
test('self-hosted mapping remains an exact root and authenticated blob hint, not a path authorization', () => {
  const log = [`file:///tmp${root}${schema}:1`, `file://${root.replace('marketing','other')}${schema}:1`, `file://${root.replace('Elevate-lms/Elevate-lms','Other/Other')}${schema}:1`, `file://${root}lib/../${schema}:1`, `file://${root}lib/.env:1`, `file://${root}${schema}:1`, `file://${root}scripts/gcp/missing.mjs:1`].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log, tree), [schema]);
  assert.deepEqual(workflowLogSourcePaths(log, [{path:schema,type:'tree'}]), []);
  assert.deepEqual(workflowLogPathReferences(log.split('\n').slice(0,5).join('\n')), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const stamp = '2026-11-30T08:00:00.0000000Z ';
const cleanup = Array.from({length:20}, (_, i) => 'cleanup '+i);
const source = 'lib/devstudio/example.ts';
const importer = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const tree = [source, importer, 'lib/unrelated.ts'].map(path => ({type:'blob',path}));
const excerpt = lines => failedWorkflowLogExcerpt([...lines, ...cleanup, '##[error]Process completed with exit code 1.'].map(line => stamp+line).join('\n'));

test('unannotated Next module resolution failure survives later runner cleanup', () => {
  const evidence = excerpt([`./${source}`, "Module not found: Can't resolve './missing'"]);
  assert.match(evidence, /Module not found:/);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source]);
  assert.equal(rankSourcePaths(evidence, tree)[0], source);
});

test('module resolution evidence retains the import trace without granting access', () => {
  const evidence = excerpt([`./${source}`, "Module not found: Can't resolve './missing'", '', 'https://nextjs.org/docs/messages/module-not-found', '', 'Import trace for requested module:', `./${importer}`, 'Authorization: Bearer fixture-secret']);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source, importer]);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree.filter(entry => entry.path === source)), [source]);
  assert.doesNotMatch(evidence, /fixture-secret/);
  assert.ok(evidence.length <= 3600);
  assert.match(evidence, /Process completed with exit code 1/);
});

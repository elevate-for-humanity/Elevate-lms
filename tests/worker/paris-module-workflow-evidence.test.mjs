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

test('mixed oversized suite failures preserve the complete unresolved module specifier', () => {
  const suites = ['tests/unit/first.test.ts', 'tests/unit/second.test.ts', 'tests/unit/third.test.ts'];
  const missing = './' + 'nested-directory/'.repeat(30) + 'missing-module';
  const diagnostic = "Module not found: Can't resolve '" + missing + "'";
  const log = [source, diagnostic, 'Import trace for requested module:', importer,
    ...suites.flatMap(path => ['FAIL '+path, 'AssertionError: token=fixture-secret '+('large context 😀 '.repeat(120)),
      'at '+path+':1:2', ...cleanup]),
    '##[error]Process completed with exit code 1.'].map(line => stamp+line).join('\n');
  const evidence = failedWorkflowLogExcerpt(log);
  assert.ok(evidence.includes(diagnostic));
  assert.ok(suites.every(path => evidence.includes('FAIL '+path)));
  assert.ok(evidence.includes('Process completed with exit code 1'));
  assert.ok(!evidence.includes('fixture-secret'));
  assert.ok(!/[\uD800-\uDFFF]/u.test(evidence));
  assert.ok(evidence.length <= 3600);
});

test('oversized module diagnostic cannot override the bounded excerpt limit', () => {
  const diagnostic = "Module not found: Can't resolve './" + 'nested-directory/'.repeat(500) + "'";
  const evidence = failedWorkflowLogExcerpt([diagnostic, 'FAIL tests/unit/first.test.ts',
    'FAIL tests/unit/second.test.ts', '##[error]Process completed with exit code 1.'].join('\n'));
  assert.ok(evidence.length <= 3600);
  assert.ok(evidence.includes('Process completed with exit code 1'));
});

test('module error larger than budget cannot erase a middle failed suite', () => {
  const suites = ['tests/unit/first.test.ts', 'tests/unit/second.test.ts', 'tests/unit/third.test.ts'];
  const diagnostic = "Module not found: Can't resolve './" + 'nested-directory/'.repeat(500) + "missing-module'";
  const log = ['FAIL '+suites[0], ...cleanup, source, diagnostic, 'FAIL '+suites[1],
    'AssertionError: token=fixture-secret '+('large context 😀 '.repeat(600)), ...cleanup,
    'FAIL '+suites[2], '##[error]Process completed with exit code 1.'].map(line => stamp+line).join('\n');
  const evidence = failedWorkflowLogExcerpt(log);
  assert.ok(suites.every(path => evidence.includes('FAIL '+path)));
  assert.match(evidence, /Module not found:/);
  assert.match(evidence, /Process completed with exit code 1/);
  assert.ok(!evidence.includes('fixture-secret'));
  assert.ok(!/[\uD800-\uDFFF]/u.test(evidence));
  assert.ok(evidence.length <= 3600);
});

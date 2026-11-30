import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const source = 'lib/devstudio/root-cause.ts';
const importer = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const tree = [source, importer].map(path => ({type:'blob',path}));
const echoes = Array.from({length:10}, (_, i) => `error TS9999: echo ${i} ${'x'.repeat(900)} token=fixture-secret`);
const exit = '##[error]Process completed with exit code 1.';

test('character-budget overflow cannot discard the first compiler diagnostic', () => {
  const evidence = failedWorkflowLogExcerpt([`${source}(12,7): error TS2322: Type mismatch`, ...echoes, exit].join('\n'));
  assert.match(evidence, /error TS2322/);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source]);
  assert.equal(rankSourcePaths(evidence, tree)[0], source);
  assert.match(evidence, /Process completed with exit code 1/);
  assert.doesNotMatch(evidence, /fixture-secret/);
  assert.ok(evidence.length <= 3600);
});

test('oversized module evidence preserves source and import trace, not just late echoes', () => {
  const evidence = failedWorkflowLogExcerpt([`./${source}`, "Module not found: Can't resolve './missing'", 'Import trace for requested module:', `./${importer}`, ...echoes, exit].join('\n'));
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source, importer]);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree.slice(0,1)), [source]);
  assert.match(evidence, /Process completed with exit code 1/);
  assert.ok(evidence.length <= 3600);
});

test('bounded excerpts do not split valid surrogate pairs', () => {
  for (let budget = 500; budget < 510; budget++) {
    const evidence = failedWorkflowLogExcerpt(`error TS2322: ${'😀'.repeat(1000)}\n${exit}`, budget);
    assert.equal(evidence.isWellFormed(), true);
    assert.ok(evidence.length <= budget);
    assert.match(evidence, /error TS2322/);
    assert.match(evidence, /Process completed with exit code 1/);
  }
});

test('logs without recognized failures keep their latest bounded context', () => {
  const log = `start ${'x'.repeat(1000)}\nlast line`;
  assert.equal(failedWorkflowLogExcerpt(log, 500), log.slice(-500));
});

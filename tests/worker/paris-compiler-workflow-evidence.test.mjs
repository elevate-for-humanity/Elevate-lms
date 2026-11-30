import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const stamp = '2026-11-30T08:00:00.0000000Z ';
const cleanup = Array.from({length:20}, (_, i) => stamp+'cleanup '+i);
const route = 'apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const source = 'lib/devstudio/example.ts';
const tree = [route, source, 'lib/unrelated.ts'].map(path => ({type:'blob',path}));
const excerpt = lines => failedWorkflowLogExcerpt([...lines.map(line => stamp+line), ...cleanup, stamp+'##[error]Process completed with exit code 1.'].join('\n'));

test('plain TypeScript compiler error remains available after runner cleanup', () => {
  const evidence = excerpt([`${source}(12,7): error TS2322: Type mismatch`]);
  assert.match(evidence, /error TS2322/);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source]);
  assert.equal(rankSourcePaths(evidence, tree)[0], source);
});

test('Next.js multiline type error keeps preceding filename for authenticated discovery', () => {
  const evidence = excerpt([`./${route}:42:7`, '', 'Type error: Type mismatch']);
  assert.match(evidence, /Type error: Type mismatch/);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [route]);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree.filter(entry => entry.path !== route)), []);
});

test('compiler evidence still redacts credentials and stays within its budget', () => {
  const evidence = excerpt(['Authorization: Bearer fixture-secret', `${source}(12,7): error TS2322: Type mismatch token=fixture-token`]);
  assert.doesNotMatch(evidence, /fixture-secret|fixture-token/);
  assert.match(evidence, /credential=\[redacted\]/);
  assert.ok(evidence.length <= 3600);
  assert.match(evidence, /Process completed with exit code 1/);
});

test('later echoed diagnostics cannot displace the first failure evidence', () => {
  const echoes = Array.from({length:10}, (_, i) => stamp+`sample fixture ${i}: lib/fixture-${i}.ts(1,1): error TS9999: echoed sample`);
  const log = [
    stamp+`${source}(12,7): error TS2322: Type mismatch`,
    stamp+'##[error]Process completed with exit code 1.',
    ...cleanup,
    ...echoes,
    stamp+'##[error]Process completed with exit code 1.',
  ].join('\n');
  const evidence = failedWorkflowLogExcerpt(log);
  assert.match(evidence, /error TS2322/);
  assert.deepEqual(workflowLogSourcePaths(evidence, tree), [source]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const passing = Array.from({length:12}, (_, i)=>'tests/unit/pass-'+i+'.test.ts');
const admin = 'apps/admin/app/(ops)/programs/[id]/page.tsx';
const shared = 'lib/devstudio/repair.ts';
const stamp = '2026-12-03T22:00:00.000Z ';
const inventory = [...passing,admin,shared].map(path=>({type:'blob',path}));

test('explicit compiler diagnostics survive the twelve-path cap in log order',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    stamp+'##[error]/home/runner/work/Elevate-lms/Elevate-lms/'+admin+'(12,7): error TS2322: mismatch',
    stamp+shared+':42:3 - error TS2304: missing'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,inventory).slice(0,2),[admin,shared]);
  assert.equal(workflowLogSourcePaths(log,inventory).length,12);
});

test('workspace-scoped compiler failure outranks earlier context in the bounded excerpt',()=>{
  const log = [
    '> node scripts/run-bounded-build.mjs -- pnpm --filter @elevate/admin exec node ../../scripts/typecheck-next-app.mjs',
    'previous paths '+passing.slice(0,6).join(' '),
    'previous paths '+passing.slice(6).join(' '),
    'app/(ops)/programs/[id]/page.tsx(12,7): error TS2322: mismatch',
    '##[error]Process completed with exit code 2.'
  ].map(line=>stamp+line).join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.equal(workflowLogSourcePaths(excerpt,inventory)[0],admin);
  assert.equal(workflowLogSourcePaths(excerpt,inventory).length,12);
});

test('compiler priority does not authorize absent blobs, traversal, or unrelated absolute paths',()=>{
  const log = [
    'PASS '+passing[0],
    '/tmp/'+admin+'(12,7): error TS2322: mismatch',
    '../'+admin+'(12,7): error TS2322: mismatch',
    'lib/missing.ts(1,1): error TS2304: missing',
    'sample output '+shared+'(1,1): error TS2304: example'
  ].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,inventory),[passing[0],shared]);
  assert.deepEqual(workflowLogSourcePaths(log,[]),[]);
});

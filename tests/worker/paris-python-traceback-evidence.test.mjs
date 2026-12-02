import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths,rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const source='scripts/gcp/audit-pbx-runtime.py';
const root='/home/runner/work/Elevate-lms/Elevate-lms/';
const tree=[source,'lib/unrelated.ts'].map(path=>({path,type:'blob'}));
const exit='##[error]Process completed with exit code 1.';
const cleanup=Array.from({length:24},(_,i)=>'cleanup '+i);
const traceback=['Traceback (most recent call last):',
  '  File "/usr/lib/python3.12/runpy.py", line 198, in _run_module_as_main',
  '    return _run_code(code, main_globals, None)',
  '  File "'+root+source+'", line 42, in main',
  '    raise RuntimeError("fixture failure")',
  'RuntimeError: fixture failure token=fixture-secret'];

for(const stamp of ['', '2026-12-01T23:00:00.0000000Z ']){
  test('Python traceback survives cleanup '+(stamp?'with timestamps':'without timestamps'),()=>{
    const log=[...traceback,...cleanup,exit].map(line=>stamp+line).join('\n');
    const evidence=failedWorkflowLogExcerpt(log);
    assert.match(evidence,/Traceback \(most recent call last\):/);
    assert.match(evidence,/RuntimeError: fixture failure/);
    assert.deepEqual(workflowLogSourcePaths(evidence,tree),[source]);
    assert.equal(rankSourcePaths(evidence,tree)[0],source);
    assert.deepEqual(workflowLogSourcePaths(evidence,tree.slice(1)),[]);
    assert.doesNotMatch(evidence,/fixture-secret/);
    assert.match(evidence,/Process completed with exit code 1/);
    assert.ok(evidence.length<=3600);
  });
}
test('Python traceback evidence remains bounded and retains exit receipt',()=>{
  const log=[...traceback,...cleanup,'##[error] '+ 'x'.repeat(4000),exit].join('\n');
  const evidence=failedWorkflowLogExcerpt(log,1200);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree),[source]);
  assert.match(evidence,/Process completed with exit code 1/);
  assert.doesNotMatch(evidence,/fixture-secret/);
  assert.ok(evidence.length<=1200);
});

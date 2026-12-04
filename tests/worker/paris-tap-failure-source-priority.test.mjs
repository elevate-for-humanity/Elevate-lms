import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const passing = Array.from({length:12}, (_,i)=>'tests/unit/pass-'+i+'.test.mjs');
const failed = 'tests/worker/failed.test.mjs';
const source = 'lib/devstudio/failed.ts';
const stamp = '2026-12-03T22:00:00.0000000Z ';
const root = '/home/runner/work/Elevate-lms/Elevate-lms/';
const tree = [...passing,failed,source].map(path=>({type:'blob',path}));

test('explicit Node TAP failed file survives the twelve-path cap',()=>{
  const log = [...passing.map((path,i)=>stamp+'ok '+(i+1)+' - '+path),
    stamp+'not ok 13 - '+root+failed, stamp+'    at validate ('+source+':42:7)'].join('\n');
  assert.equal(workflowLogSourcePaths(log,tree)[0],failed);
  assert.equal(workflowLogSourcePaths(log,tree).length,12);
});

test('bounded workflow evidence retains TAP file priority',()=>{
  const log = [stamp+'ok 1 - '+passing[0], stamp+'not ok 2 - '+root+failed,
    stamp+'    at validate ('+source+':42:7)', stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.deepEqual(workflowLogSourcePaths(excerpt,tree),[failed,passing[0],source]);
});

test('TAP labels cannot add unauthorized or fabricated paths to discovery',()=>{
  const log = ['not ok 1 - /tmp/'+failed,'not ok 2 - ../'+failed,
    'not ok 3 - tests/worker/missing.test.mjs','not ok 4 - '+failed,
    '    at validate ('+source+':42:7)'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,[{type:'blob',path:source}]),[source]);
  assert.deepEqual(workflowLogSourcePaths(log,[]),[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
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


// Native CI run 47273430526, job 144841323126, emitted this named
// subtest rather than a file in the TAP failure header.
const audit = 'tests/program-holder-root-audit.node.test.mjs';
const auditTree = [...tree,{type:'blob',path:audit}];
const namedFailure = [
  'not ok 6 - failed acknowledgement writes never report success',
  '  ---',
  '  duration_ms: 24.478571',
  "  type: 'test'",
  "  location: '"+root+audit+":53:1'",
  "  failureType: 'testCodeFailure'",
  '  error: |-',
  '  ...'
];

test('named TAP failure location outranks earlier paths in direct discovery and search',()=>{
  const log = [...passing.map((path,i)=>stamp+'ok '+(i+1)+' - '+path),
    ...namedFailure.map(line=>stamp+line)].join('\n');
  assert.equal(workflowLogSourcePaths(log,auditTree)[0],audit);
  assert.equal(rankSourcePaths(log,auditTree)[0],audit);
  assert.equal(workflowLogSourcePaths(log,auditTree).length,12);
});

test('bounded workflow evidence preserves the named TAP failure location',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),
    ...namedFailure.map(line=>stamp+line)].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.equal(workflowLogSourcePaths(excerpt,auditTree)[0],audit);
  assert.equal(rankSourcePaths(excerpt,auditTree)[0],audit);
});

test('passing, unrelated, absent and out-of-block TAP locations cannot gain failure priority',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    'ok 1 - passing test','  ---',"  location: '"+root+audit+":53:1'",'  ...',
    'not ok 2 - unrelated failure','  ---',"  location: '/tmp/"+audit+":53:1'",'  ...',
    'not ok 3 - missing file','  ---',"  location: '"+root+"tests/missing.test.mjs:1:1'",'  ...',
    'not ok 4 - no diagnostic','  ---','  error: |-',
    "  location: '"+root+audit+":53:1'"].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,auditTree),passing);
  assert.ok(!rankSourcePaths(log,auditTree.filter(entry=>entry.path!==audit)).includes(audit));
  assert.deepEqual(workflowLogSourcePaths(log,[]),[]);
});

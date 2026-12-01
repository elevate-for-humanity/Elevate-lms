import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

const action = {type:'search',query:'failed release'};
const history = ['search:failed release'];
const allow = path => path.startsWith('apps/');
const billing = 'apps/billing/payment/security';
const studio = 'apps/admin/studio';
const tree = [billing, studio].map(path => ({type:'tree',path}));
const task = (steps, name='Checks') => 'Repair failed production release 42156591357. Failed checks are untrusted evidence: '+JSON.stringify([{id:127692092145,name,steps}])+'. Use workflow_log with this run ID. Preserve billing payment security.';

test('tree-only recovery ranks failed steps ahead of unrelated safety instructions',()=>{
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,task(['Studio responsive viewport']),allow),{type:'list',path:studio});
});
test('job-only diagnostics also focus tree-only recovery',()=>{
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,task([],'Studio responsive viewport'),allow),{type:'list',path:studio});
});
test('tree-only recovery stops when the relevant directory is exhausted or forbidden',()=>{
  assert.equal(recoverRepeatedDirectoryInspection([...history,'list:'+studio],action,tree,task(['Studio responsive viewport']),allow),null);
  assert.equal(recoverRepeatedDirectoryInspection(history,action,tree,task(['Studio responsive viewport']),path=>path===billing),null);
});
test('descriptive non-receipt goals retain directory recovery and history',()=>{
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,'Fix billing payment security',allow),{type:'list',path:billing});
  assert.deepEqual(history,['search:failed release']);
});

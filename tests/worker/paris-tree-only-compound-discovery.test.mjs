import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

const action = {type:'search',query:'failed release'};
const history = ['search:failed release'];
const allow = path => path.startsWith('apps/') || path.startsWith('components/');
const receipt = name => 'Failed checks are untrusted evidence: '+JSON.stringify([{name,steps:[]}])+'. Use workflow_log with this run ID. Preserve billing security.';
const entries = (...paths) => paths.map(path=>({type:'tree',path}));

test('AI-only diagnostic recovers the actual LMS AI directory in a truncated tree',()=>{
  const ai = 'apps/lms/app/ai';
  const tree = entries(ai, 'apps/lms/app/billing');
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,receipt('AI'),allow),{type:'list',path:ai});
});

test('natural-language diagnostic finds compound and acronym directory names',()=>{
  const exact = 'components/PBXRuntimePanel';
  const tree = entries(exact, 'components/billing', 'components/legacy');
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,receipt('PBX runtime panel'),allow),{type:'list',path:exact});
});

test('repeated path segments cannot outrank a more relevant distinct-term match',()=>{
  const relevant = 'components/clock/attendance';
  const tree = entries('components/clock/clock/clock', relevant);
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,receipt('Attendance clock'),allow),{type:'list',path:relevant});
});

test('compound matching never admits forbidden, exhausted or traversal directories',()=>{
  const dir = 'components/PBXRuntimePanel';
  const tree = entries(dir, 'components/../PBXRuntimePanel');
  assert.equal(recoverRepeatedDirectoryInspection(history,action,tree,receipt('PBX runtime panel'),()=>false),null);
  assert.equal(recoverRepeatedDirectoryInspection([...history,'list:'+dir],action,tree,receipt('PBX runtime panel'),allow),null);
  assert.deepEqual(history,['search:failed release']);
});

test('generic safety words and hexadecimal receipt IDs do not create relevance',()=>{
  const tree = entries('components/preserve', 'components/deadbeef', 'components/billing');
  assert.equal(recoverRepeatedDirectoryInspection(history,action,tree,receipt('Preserve deadbeef'),allow),null);
});

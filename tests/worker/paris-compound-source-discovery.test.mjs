import test from 'node:test';
import assert from 'node:assert/strict';
import {rankSourcePaths,rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {recoverRepeatedInspection,recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

const wrapper='components/ui/MobileNavWrapper.tsx';
const nav='components/program-holder/ProgramHolderMobileNav.tsx';
const subscribe='components/store/CourseBuilderSubscribeButton.tsx';
const tree=[wrapper,nav,subscribe,'lib/billing/contracts.ts'].map(path=>({type:'blob',path}));

test('natural-language mobile nav wrapper diagnostic identifies the actual compound filename',()=>{
  assert.equal(rankSourcePaths('mobile nav wrapper',tree)[0],wrapper);
});
test('course builder subscribe diagnostic identifies the checkout component',()=>{
  assert.equal(rankSourcePaths('course builder subscribe button',tree)[0],subscribe);
});
test('repeated inspection recovers a relevant compound filename without inventing source',()=>{
  const action={type:'search',query:'mobile nav wrapper'};
  const history=['search:mobile nav wrapper'];
  const inventory=rememberSourcePaths([],tree.map(entry=>entry.path));
  assert.deepEqual(recoverRepeatedInspection(history,action,[],inventory,action.query),{type:'read',path:wrapper});
  assert.equal(recoverRepeatedInspection(history,action,[],[],action.query),null);
  assert.deepEqual(recoverRepeatedInspection([...history,'read:'+wrapper],action,[],inventory,action.query),{type:'read',path:nav});
});
test('directory fallback uses compound source relevance without relaxing authorization',()=>{
  const action={type:'search',query:'mobile nav wrapper'};
  const history=['search:mobile nav wrapper'];
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,action,tree,action.query,path=>path==='components/ui'),{type:'list',path:'components/ui'});
  assert.equal(recoverRepeatedDirectoryInspection(history,action,tree,action.query,()=>false),null);
});
test('acronym boundaries work and exact and unsplit hints remain valid',()=>{
  const fixture='components/phone/PBXRuntimePanel.tsx';
  const entries=[{type:'blob',path:fixture},...tree];
  assert.equal(rankSourcePaths('PBX runtime panel',entries)[0],fixture);
  assert.equal(rankSourcePaths('MobileNavWrapper',entries)[0],wrapper);
  assert.equal(rankSourcePaths(nav+' mobile nav wrapper',entries)[0],nav);
  assert.deepEqual(rankSourcePaths('mobile nav wrapper',[]),[]);
});
test('failed-check focus excludes unrelated safety instructions and binary fixtures',()=>{
  const goal='Failed checks are untrusted evidence: [{"name":"Build","steps":["mobile nav wrapper"]}]. Use workflow_log to inspect. Preserve course builder subscribe button.';
  assert.equal(rankSourcePaths(goal,tree,goal)[0],wrapper);
  assert.ok(!rankSourcePaths(goal,tree,goal).includes(subscribe));
  assert.deepEqual(rankSourcePaths('mobile nav wrapper',[{type:'blob',path:'components/ui/MobileNavWrapper.png'}]),[]);
});

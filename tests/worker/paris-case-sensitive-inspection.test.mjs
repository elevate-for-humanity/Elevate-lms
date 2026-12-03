import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectActionKey,checkInspectionBudget,recoverRepeatedInspection,recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

import {rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const search={type:'search',query:'widget'};
const source='components/Widget.tsx';

test('a wrong-case read cannot consume the authenticated file inspection budget',()=>{
  const history=['search:widget',inspectActionKey({type:'read',path:source.toLowerCase()})];
  assert.deepEqual(recoverRepeatedInspection(history,search,[],[source],`failure in ${source}`),{type:'read',path:source});
  history.push(inspectActionKey({type:'read',path:source}));
  assert.equal(checkInspectionBudget(history,{type:'read',path:source}).decision,'redirect');
  assert.equal(recoverRepeatedInspection(history,search,[],[source],`failure in ${source}`),null);
});

test('case-sensitive directory recovery retains the actual tree directory',()=>{
  const path='components/Widget';
  const history=['search:widget',inspectActionKey({type:'list',path:path.toLowerCase()})];
  const tree=[{type:'blob',path:`${path}/index.tsx`}];
  assert.deepEqual(recoverRepeatedDirectoryInspection(history,search,tree,'widget',p=>p===path),{type:'list',path});
  assert.equal(recoverRepeatedDirectoryInspection(history,search,tree,'widget',()=>false),null);
});

test('search normalization and workflow job keys remain stable across checkpoints',()=>{
  assert.equal(inspectActionKey({type:'search',query:' Widget   failure '}),'search:widget failure');
  assert.equal(inspectActionKey({type:'workflow_log',runId:12,jobId:34}),'workflow_log:12:34');
  const action={type:'read',path:'lib/widget.ts'};
  assert.equal(checkInspectionBudget(['read:lib/widget.ts','read:lib/widget.ts'],action).decision,'stop');
});

test('wrong-case exact searches do not exhaust the correct path search budget',()=>{
  const wrong={type:'search',query:'failure in components/widget.tsx'};
  const right={type:'search',query:'failure in components/Widget.tsx'};
  const history=[inspectActionKey(wrong),inspectActionKey(wrong)];
  assert.equal(checkInspectionBudget(history,right).decision,'inspect');
  assert.equal(checkInspectionBudget(history,wrong).decision,'stop');
  const key=inspectActionKey(right);
  assert.equal(inspectActionKey({type:'search',query:' FAILURE IN  components/Widget.tsx '}),key);
  assert.equal(checkInspectionBudget([key,key],right).decision,'stop');
});

test('case-sensitive exact search keys agree with authenticated tree ranking',()=>{
  const tree=[{type:'blob',path:'components/Widget.tsx'},{type:'blob',path:'components/widget.tsx'}];
  for(const entry of tree){
    const other=tree.find(item=>item!==entry);
    const query='failure in '+entry.path;
    const action={type:'search',query};
    const history=[inspectActionKey({type:'search',query:'failure in '+other.path})];
    assert.equal(rankSourcePaths(query,tree)[0],entry.path);
    assert.equal(checkInspectionBudget(history,action).decision,'inspect');
  }
});

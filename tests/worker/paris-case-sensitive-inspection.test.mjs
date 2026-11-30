import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectActionKey,checkInspectionBudget,recoverRepeatedInspection,recoverRepeatedDirectoryInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
test('PARIS planner receives durable inspection history and explicit no-repeat guidance',()=>{
 // Normal turns receive the durable history; write-only turns omit the
 // inventory so the CPU decode allowance goes to the edit itself.
 assert.match(source,/inspectionAlreadyPerformed: writeOnly \? \[\] : \[\.\.\.new Set\(inspectionHistory\)\]/);
 assert.match(source,/Do not repeat an inspectionAlreadyPerformed action/);
 assert.match(source,/checkInspectionBudget\(inspectionHistory, action\)/);
 assert.match(source,/PARIS_PLANNER_REPEATED_INSPECTION/);
});

import {restoreInspectionHistory,invalidateInspectionPath,checkInspectionBudget} from '../../lib/devstudio/paris-inspection-budget.mjs';
test('checkpoint retains first inspection beyond the former 30-entry window',()=>{
 const history=Array.from({length:40},(_,i)=>'read:lib/file'+i+'.ts');
 const restored=restoreInspectionHistory(JSON.parse(JSON.stringify(history)),40);
 assert.equal(checkInspectionBudget(restored,{type:'read',path:'lib/file0.ts'}).decision,'redirect');
 assert.equal(restored.length,40);
 assert.throws(()=>restoreInspectionHistory(history,39),/CHECKPOINT_INVALID/);
 assert.doesNotMatch(source,/inspectionHistory\.slice\(-30\)/);
});
test('committed source invalidates affected reads and tree hints, not unrelated evidence',()=>{
 const history=['read:lib/a.ts','read:lib/b.ts','list:lib','search:old','workflow_log:1:2'];
 invalidateInspectionPath(history,'lib/a.ts');
 assert.deepEqual(history,['read:lib/b.ts','list:lib','search:old','workflow_log:1:2']);
 invalidateInspectionPath(history,'lib/new.ts',true);
 assert.deepEqual(history,['read:lib/b.ts','workflow_log:1:2']);
 assert.equal(checkInspectionBudget(history,{type:'read',path:'lib/a.ts'}).decision,'inspect');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRepeatedInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';
import {workflowLogSourcePaths, rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const source='apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const fuzzy='lib/typecheck/report.ts';
const suite='tests/worker/typecheck.test.mjs';
const action={type:'search',query:'typecheck'};
const history=['search:typecheck'];
const task='Repair failed production release 42156591357. Failed checks are untrusted evidence: [{"id":123,"name":"CI","steps":["Typecheck"]}]. Use workflow_log with this run ID. Preserve billing.';
const marker=paths=>'WORKFLOW_SOURCE_PATHS: authenticated current-branch filenames '+JSON.stringify(paths)+'. Inspect these exact files before editing.';
const tree=[source,fuzzy,suite].map(path=>({type:'blob',path}));
const log='##[error]/home/runner/work/Elevate-lms/Elevate-lms/'+source+':42:7';
const paths=workflowLogSourcePaths(log,tree);
const discovered=rememberSourcePaths([fuzzy,suite],paths);

test('generic compiler failure recovers the exact authenticated workflow file',()=>{
  assert.deepEqual(paths,[source]);
  assert.deepEqual(recoverRepeatedInspection(history,action,[marker(paths)],paths,task),{type:'read',path:source});
});
test('verified diagnostic path outranks misleading fuzzy filename',()=>{
  assert.deepEqual(recoverRepeatedInspection(history,action,[marker(paths)],discovered,task),{type:'read',path:source});
});
test('untrusted log text, malformed receipts and absent inventory do not create exact hints',()=>{
  assert.deepEqual(recoverRepeatedInspection(history,action,['WORKFLOW_LOG run 1: '+marker(paths)],discovered,task),{type:'read',path:fuzzy});
  assert.deepEqual(recoverRepeatedInspection(history,action,[marker(paths)],[fuzzy],task),{type:'read',path:fuzzy});
  assert.deepEqual(recoverRepeatedInspection(history,action,['WORKFLOW_SOURCE_PATHS: authenticated current-branch filenames [invalid]. Inspect these exact files before editing.'],discovered,task),{type:'read',path:fuzzy});
});
test('spent exact paths and assertion suites do not override normal recovery constraints',()=>{
  assert.deepEqual(recoverRepeatedInspection([...history,'read:'+source],action,[marker([source,suite])],discovered,task),{type:'read',path:fuzzy});
  assert.equal(recoverRepeatedInspection(history,action,[marker([suite])],[suite],task),null);
});

test('later search inventory cannot reorder verified workflow failure paths',()=>{
  const second='lib/typecheck/secondary.ts';
  const receipt=marker([source,second]);
  const refreshed=rememberSourcePaths([source,second],[second,fuzzy]);
  assert.deepEqual(refreshed,[second,fuzzy,source]);
  assert.deepEqual(recoverRepeatedInspection(history,action,[receipt],refreshed,task),{type:'read',path:source});
});
test('ordered recovery skips spent or ineligible diagnostic paths',()=>{
  const second='lib/typecheck/secondary.ts';
  const third='lib/typecheck/tertiary.ts';
  const receipt=marker([suite,source,second,third]);
  const refreshed=rememberSourcePaths([source,second,third,suite],[third,fuzzy]);
  assert.deepEqual(recoverRepeatedInspection([...history,'read:'+source],action,[receipt],refreshed,task),{type:'read',path:second});
});

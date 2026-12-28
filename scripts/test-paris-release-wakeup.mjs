import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../.github/workflows/paris-code-repair.yml',import.meta.url),'utf8');
const verifier=readFileSync(new URL('../.github/workflows/verify-paris-production-authorization.yml',import.meta.url),'utf8');
const monitorBody=source.split(/^  monitor:\s*$/m)[1]?.split(/^  verdict:\s*$/m)[0];
assert.ok(monitorBody,'PARIS monitor job is required');
const condition=monitorBody.match(/^    if: (.+)$/m)?.[1];
assert.ok(condition,'PARIS monitor authority condition is required');
function monitor(eventName,ref='refs/heads/main',workflowRun={}) {
 return vm.runInNewContext(condition,{github:{ref,event_name:eventName,event:{workflow_run:workflowRun}}});
}

test('the monitor wakes only on schedule, PARIS-path pushes, and dispatches',()=>{
 assert.equal(monitor('schedule'),true);
 assert.equal(monitor('push'),true);
 assert.equal(monitor('workflow_dispatch'),true);
 for(const conclusion of ['failure','success','skipped','cancelled'])
  assert.equal(monitor('workflow_run','refs/heads/main',{head_branch:'main',conclusion}),false);
 assert.equal(monitor('workflow_dispatch','refs/heads/feature'),false);
});

test('the monitor is repair-less and the verifier dispatch carries only the runtime SHA',()=>{
 assert.doesNotMatch(source,/inputs:\s*repair_id/);
 assert.match(verifier,/actions: write/);
 const wake=verifier.indexOf('name: Wake the serialized repair monitor');
 assert.ok(wake>0);
 assert.match(verifier.slice(wake),/paris-code-repair\.yml\/dispatches/);
 assert.doesNotMatch(verifier.slice(wake),/repair_id/);
 assert.match(source,/phase':'auth-diagnostic/);
 assert.match(source,/phase':'tick/);
});

test('repairs execute in-process and the monitor has no legacy stage jobs',()=>{
 assert.doesNotMatch(source,/^  (prepare|validate|publish|report):/m);
 assert.doesNotMatch(source,/^concurrency:/m);
 assert.match(source,/name: Tick PARIS and dispatch the claimed repair with workflow-owned identity/);
 assert.match(source,/name: Classify this run honestly/);
});

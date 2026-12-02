import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const workflow = readFileSync(new URL('../../.github/workflows/paris-code-repair.yml', import.meta.url),'utf8');
const monitor = workflow.split(/^  monitor:\s*$/m)[1]?.split(/^  prepare:\s*$/m)[0];
const prepare = workflow.split(/^  prepare:\s*$/m)[1]?.split(/^  validate:\s*$/m)[0];
const verdict = workflow.split(/^  verdict:\s*$/m)[1];

function evaluateVerdict(results) {
 const condition = verdict?.match(/^    if: (.+)$/m)?.[1];
 const expression = condition === '>-' ? verdict.match(/^    if: >-\n((?: {6}.+\n)+)/m)?.[1].trim() : condition;
 assert.ok(expression,'verdict condition exists');
 const needs = Object.fromEntries(['monitor','prepare','validate','publish','report'].map(job=>[job,{result:results[job] ?? 'skipped'}]));
 let alwaysCalled = false;
 // This workflow's condition uses string comparisons and Boolean operators,
 // which share JavaScript semantics for these terminal job-result fixtures.
 const result = runInNewContext(`(${expression})`,{needs,always:()=>{alwaysCalled=true;return true;}});
 assert.equal(alwaysCalled,true,'verdict must override the default success-only condition after failure or cancellation');
 return result;
}

test('workflow-run floods coalesce waiting monitor runs without canceling an active signed tick',()=>{
 assert.ok(monitor,'monitor job exists');
 assert.match(monitor,/\bconcurrency:\s*\n\s+group: paris-code-repair-monitor\s*\n\s+cancel-in-progress: false\s*\n\s+queue: single/);
 assert.match(monitor,/Obtain short-lived PARIS workflow identity/);
 assert.match(monitor,/phase':'tick'/);
});

test('explicit durable repair dispatches retain their own serialized max queue',()=>{
 assert.ok(prepare,'prepare job exists');
 assert.match(prepare,/\bconcurrency:\s*\n\s+group: paris-code-repair-prepare\s*\n\s+cancel-in-progress: false\s*\n\s+queue: max/);
 assert.match(prepare,/inputs\.repair_id != ''/);
 assert.match(prepare,/Stage the PARIS patch/);
 assert.match(workflow,/\n  validate:\s*\n/);
 assert.match(workflow,/\n  publish:\s*\n/);
});

test('monitor events cannot consume repair-id prepare jobs',()=>{
 assert.doesNotMatch(workflow,/\nconcurrency:\s*\n\s+group: paris-code-repair\s*\n/);
 assert.match(monitor,/github\.event_name == 'workflow_dispatch' && inputs\.repair_id == ''/);
 assert.match(prepare,/github\.event_name == 'workflow_dispatch' && inputs\.repair_id != ''/);
 assert.match(workflow,/queue: single/);
 assert.match(workflow,/queue: max/);
});

test('a coalesced monitor with every stage skipped does not request a verdict runner',()=>{
 assert.equal(evaluateVerdict({}),false);
});

test('successful monitor or repair work still receives a verdict',()=>{
 for(const job of ['monitor','prepare','validate','publish','report']) {
  assert.equal(evaluateVerdict({[job]:'success'}),true,job);
 }
 assert.equal(evaluateVerdict({prepare:'success',validate:'success',publish:'success'}),true);
});

test('failed or cancelled monitor and repair stages still receive a verdict',()=>{
 for(const job of ['monitor','prepare','validate','publish','report']) {
  for(const result of ['failure','cancelled']) {
   assert.equal(evaluateVerdict({[job]:result}),true,`${job}: ${result}`);
  }
 }
});

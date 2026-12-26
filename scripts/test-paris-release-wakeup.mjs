import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../.github/workflows/paris-code-repair.yml',import.meta.url),'utf8');
const verifier=readFileSync(new URL('../.github/workflows/verify-paris-production-authorization.yml',import.meta.url),'utf8');
// Parse only the monitor job's authority predicate; fail closed if the
// guard disappears.
const monitorBody=source.split(/^  monitor:\s*$/m)[1]?.split(/^  prepare:\s*$/m)[0];
assert.ok(monitorBody,'PARIS monitor job is required');
const condition=monitorBody.match(/^    if: (.+)$/m)?.[1];
assert.ok(condition,'PARIS monitor authority condition is required');
function monitor(eventName,repairId='',ref='refs/heads/main',workflowRun={}) {
 return vm.runInNewContext(condition,{github:{ref,event_name:eventName,event:{workflow_run:workflowRun}},inputs:{repair_id:repairId}});
}
test('the monitor wakes on schedule, PARIS-path pushes and repair-less dispatch — never on workflow completions',()=>{
 // Owner directive (Dec 25, 2026): the workflow_run wake is abolished.
 // Completion-triggered ticks flooded the queue and superseded each
 // other; the monitor now wakes on its cadence, on pushes to PARIS's
 // own paths, and on explicit repair-less dispatch.
 assert.equal(monitor('schedule'),true);
 assert.equal(monitor('push'),true);
 assert.equal(monitor('workflow_dispatch'),true);
 for(const conclusion of ['failure','success','skipped','cancelled'])
  assert.equal(monitor('workflow_run','','refs/heads/main',{head_branch:'main',conclusion}),false);
});
test('verified live authorization explicitly wakes a monitor without an invented repair ID',()=>{
 assert.equal(monitor('workflow_dispatch'),true);
 assert.equal(monitor('schedule'),true);
 assert.equal(monitor('push'),true);
 assert.match(source,/repair_id:[\s\S]*?required: false/);
 assert.match(verifier,/actions: write/);
 const checked=verifier.indexOf("raise SystemExit('PARIS_GITHUB_CONNECTIVITY_CHECK_FAILED')");
 const wake=verifier.indexOf('name: Wake the serialized repair monitor');
 assert.ok(checked>0 && wake>checked);
 assert.match(verifier.slice(wake),/paris-code-repair\.yml\/dispatches.*-f ref=main/);
 assert.doesNotMatch(verifier.slice(wake),/repair_id/);
});
test('monitor entry cannot impersonate a repair preparation or run outside main',()=>{
 assert.equal(monitor('workflow_dispatch','existing-repair'),false);
 assert.equal(monitor('workflow_dispatch','','refs/heads/feature'),false);
 for(const event of ['pull_request','workflow_run']) assert.equal(monitor(event),false);
 for(const job of ['prepare','report']) {
  const header=source.slice(source.indexOf('  '+job+':'),source.indexOf('    runs-on:',source.indexOf('  '+job+':')));
  assert.ok(header.includes("inputs.repair_id != ''"));
 }
});
test('the update verification bridge cannot recurse from a manually dispatched monitor',()=>{
 const bridge=source.slice(source.indexOf('name: Verify serving authorization after compatible control-plane updates'),source.indexOf('  prepare:'));
 assert.ok(bridge.includes("if: github.event_name == 'push' && steps.tick.outputs.runtime_sha != ''"));
 assert.match(bridge,/verify-paris-production-authorization\.yml\/dispatches/);
});
test('only monitor ticks coalesce, while each repair keeps its own full queue',()=>{
 const prepare=source.split(/^  prepare:\s*$/m)[1]?.split(/^  validate:\s*$/m)[0];
 assert.ok(prepare,'durable PARIS repair prepare job is required');
 const workflowConcurrency=source.match(/^concurrency:/m);
 assert.equal(workflowConcurrency,null,'Workflow-level concurrency must not exist');
 assert.match(monitorBody,/^    concurrency:\s*$/m);
 assert.match(monitorBody,/^      group: paris-code-repair-monitor$/m);
 assert.match(monitorBody,/^      cancel-in-progress: false$/m);
 assert.match(monitorBody,/^      queue: single$/m);
 assert.match(prepare,/^    concurrency:\s*$/m);
 assert.match(prepare,/^      group: paris-code-repair-prepare-\$\{\{ inputs\.repair_id \}\}$/m);
 assert.match(prepare,/^      cancel-in-progress: false$/m);
 assert.match(prepare,/^      queue: max$/m);
 assert.match(prepare,/inputs.repair_id != ''/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runMonitor} from '../helpers/paris-monitor-harness.mjs';

const runtime=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
const endpoint=readFileSync(new URL('../../apps/admin/app/api/cron/paris-code-repair/route.ts',import.meta.url),'utf8');

test('unconfirmed dispatch is recorded without clearing retry attempts',()=>{
 const handler=runtime.slice(runtime.indexOf('export async function reportParisDispatchFailure'),
                            runtime.indexOf('export async function reportParisRepairFailure'));
 assert.match(handler,/status:'blocked'/);
 assert.match(handler,/REPAIR_DISPATCH_FAILED_UNCONFIRMED/);
 assert.match(handler,/\.eq\('status','dispatched'\)/);
 assert.match(handler,/\.is\('workflow_run_id',null\)/);
 assert.doesNotMatch(handler,/attempt_count\s*:/);
 assert.doesNotMatch(handler,/status:'queued'/);
 assert.match(handler,/retryAuthorized:false/);
});

test('failure receipt accepts signed workflow authority, not anonymous requests',()=>{
 assert.match(endpoint,/if\(body.phase==='dispatch-failure'\)/);
 assert.match(endpoint,/withWorkflowGitHubToken\(token/);
 assert.match(endpoint,/reportParisDispatchFailure\(body\.repairId,body\.revision\)/);
});

test('monitor records one failed dispatch receipt using its configured timeout and never replays an ambiguous POST',()=>{
 const result=runMonitor({
  health:{ready:true,agenticExecutorReady:true,commit:'a'.repeat(40)},
  dispatch_required:true,dispatch_error:true,
 });
 assert.equal(result.failure,'HTTPError');
 assert.equal(result.dispatches.length,1);
 assert.deepEqual(result.phases,['auth-diagnostic','tick','dispatch-failure']);
 assert.equal(result.timeouts.at(-1),17);
 assert.ok(result.dispatches[0].includes('"repair_id": "fixture-repair"'));
});

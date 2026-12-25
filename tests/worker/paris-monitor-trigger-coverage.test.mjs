import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from 'js-yaml';

const workflow=readFileSync(new URL('../../.github/workflows/paris-code-repair.yml',import.meta.url),'utf8');
const monitor=workflow.split(/\n  monitor:\n/)[1]?.split(/\n  prepare:\n/)[0]??'';

test('PARIS monitor wakes on schedule, PARIS-code pushes and dispatch — never on other workflows completing',()=>{
 const on=load(workflow).on;
 // The workflow_run trigger was the tick flood: every completion of 13
 // other workflows minted a tick, and the workflow-level concurrency
 // group then superseded each pending tick, so most created ticks
 // never ran. Owner directive (Dec 25, 2026): cure the flood at the
 // source and never discard a created run.
 assert.equal(on.workflow_run,undefined);
 assert.deepEqual(on.schedule,[{cron:'*/10 * * * *'}]);
 assert.deepEqual(on.push.branches,['main']);
 assert.ok(on.workflow_dispatch);
 assert.doesNotMatch(workflow,/^concurrency:/m);
 assert.doesNotMatch(monitor,/workflow_run/);
});

test('PARIS main pushes that update model, planner or recovery migrations trigger a monitor',()=>{
 for(const path of [
  "lib/ai/providers/**",
  "lib/devstudio/paris-inspection-budget.mjs",
  "lib/devstudio/repair-inference-budget.mjs",
  "lib/devstudio/paris-repair-deliverables.mjs",
  "lib/devstudio/paris-workflow-evidence.mjs",
  "lib/paris-workflow-identity.ts",
  "supabase/migrations/*paris*.sql"
 ])assert.ok(workflow.includes("- '"+path+"'"),path);
});

test('PARIS monitor retains signed workflow scope and deferral visibility without failing the run',()=>{
 assert.match(monitor,/github\.ref == 'refs\/heads\/main'/);
 // The source-compatibility fence was removed by owner directive
 // (Dec 25, 2026): the monitor must never stand down over which
 // commit the deployed Admin serves.
 assert.doesNotMatch(monitor,/recovery_blocked=admin_source/);
 assert.doesNotMatch(monitor,/deferred until compatible Admin control-plane source/);
 assert.match(monitor,/recovery_blocked=admin_capability/);
 // A capability deferral is an expected safety stand-down: it
 // stays fully visible (workflow notice + step summary naming the blocker)
 // but must not be reported as an unsuccessful monitor or fail the run.
 assert.match(monitor,/::notice::PARIS recovery did not execute:/);
 assert.match(monitor,/PARIS monitor deferred/);
 assert.doesNotMatch(monitor,/unsuccessful monitor/);
 assert.match(monitor,/PARIS_GITHUB_CONNECTIVITY_CHECK_FAILED/);
});

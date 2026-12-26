import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const workflow=readFileSync(new URL('../.github/workflows/paris-code-repair.yml',import.meta.url),'utf8');
const identityStep=workflow.slice(workflow.indexOf('name: Obtain short-lived PARIS workflow identity'),workflow.indexOf('name: Tick PARIS and dispatch'));
const tickStep=workflow.slice(workflow.indexOf('name: Tick PARIS and dispatch'),workflow.indexOf('name: Report blocked recovery'));

test('PARIS monitor uses the current short-lived workflow identity contract',()=>{
 assert.match(workflow,/name: PARIS verified code repair/);
 assert.match(workflow,/workflow_dispatch: \{\}/);
 assert.match(workflow,/permissions:[\s\S]*contents: read[\s\S]*id-token: write[\s\S]*actions: write/);
 assert.match(identityStep,/ACTIONS_ID_TOKEN_REQUEST_URL/);
 assert.match(identityStep,/PARIS_ID_TOKEN=/);
 assert.match(identityStep,/AbortSignal\.timeout/);
 assert.match(identityStep,/process\.exitCode = 1/);
});

test('PARIS monitor performs an in-process auth diagnostic then a tick',()=>{
 assert.match(tickStep,/phase':'auth-diagnostic/);
 assert.match(tickStep,/phase':'tick/);
 assert.match(tickStep,/X-Paris-GitHub-Token/);
 assert.match(tickStep,/PARIS_GITHUB_CONNECTIVITY_CHECK_FAILED/);
 assert.match(tickStep,/PARIS_ADMIN_NOT_READY/);
 assert.doesNotMatch(tickStep,/repair_id/);
 assert.doesNotMatch(workflow,/Stage the PARIS patch/);
});

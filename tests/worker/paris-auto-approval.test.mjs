import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {PROVIDER_CONFIRMATION_REASON} from '../../lib/devstudio/own-engine/provider-confirmation.mjs';
import {evaluateCorrectiveRepairAutoApproval, PARIS_AUTO_APPROVAL_POLICY} from '../../lib/devstudio/paris-auto-approval.mjs';
import {observeAcceptedOwnEngineRepair, ownEngineRepairPrompt, assertOwnEngineRepairDiff} from '../../lib/devstudio/paris-own-engine-repair.mjs';
import {superviseAcceptedOwnEngineRepair} from '../../lib/devstudio/paris-own-engine-supervision.mjs';
import {certifiedRepairSha} from '../../lib/ai/runtime/repair-certification.mjs';

const blockedSource = readFileSync(new URL('../../lib/devstudio/paris-blocked-path.ts', import.meta.url), 'utf8');
const blockedCode = stripTypeScriptTypes(blockedSource).replace(/^import .*;\n/gm, '').replaceAll('export ', '');
const {blockedPath, blockedPathReason} = new Function(blockedCode + ';return {blockedPath, blockedPathReason};')();

const repairId = '11111111-1111-4111-8111-111111111111', repo = 'elevate-for-humanity/Elevate-lms', goal = 'Repair the confirmed defect.';
const cp = {version: 1, repairId, actorId: 'owner', attempt: 1, runId: 12,
  goalHash: createHash('sha256').update(goal).digest('hex'),
  correlationId: `paris-repair:${repairId}:attempt:1`, branch: `studio/paris-openhands-${repairId}-1`,
  baseSha: 'a'.repeat(40), startedAt: 1, sequence: 1, branchPrepared: true, dispatchRequested: true, taskId: 'task'};
const snapshotTask = () => ({id: 'task', tool_name: 'openhands.execute', user_id: 'owner', tenant_id: null,
  correlation_id: cp.correlationId, command: ownEngineRepairPrompt({...cp, goal}),
  tool_input: {repository: repo, branch: cp.branch}, tool_output: {start_task_id: 'same-start'},
  requires_approval: true, approval_status: 'pending', approval_reason: PROVIDER_CONFIRMATION_REASON,
  status: 'awaiting_approval'});
const observeWith = (task, lifecycle, extra = {}) => observeAcceptedOwnEngineRepair(
  {repairId, actorId: 'owner', attempt: 1, runId: 12, goal, checkpoint: cp},
  {findTask: async () => task, refresh: async () => ({task, lifecycle}),
   readCandidate: async () => { throw Error('must not read candidate'); }, now: () => 1000, ...extra});

test('policy grants a recorded automatic approval only to the provider-generated wait', () => {
  const evidence = evaluateCorrectiveRepairAutoApproval(snapshotTask(), 1000);
  assert.equal(evidence.decision, 'auto_approved');
  assert.equal(evidence.policy, PARIS_AUTO_APPROVAL_POLICY);
  assert.equal(evidence.basis, 'provider-confirmation-wait');
  assert.equal(evidence.taskId, 'task');
  assert.equal(evidence.correlationId, cp.correlationId);
  assert.equal(evidence.decidedAt, new Date(1000).toISOString());
  for (const patch of [
    {approval_status: 'rejected'},
    {approval_reason: 'Human security review required'},
    {approval_reason: undefined},
    {tool_output: {}},
    {tool_name: 'studio.engineering.execute'},
    {tenant_id: 'other'},
    {correlation_id: 'paris-repair:not-a-repair:attempt:1'},
  ]) assert.equal(evaluateCorrectiveRepairAutoApproval({...snapshotTask(), ...patch}, 1000), null);
});

test('an in-policy corrective repair continues executing with the automatic approval recorded, no human step', async () => {
  const lifecycle = {status: 'running', startTaskId: 'same-start', repository: repo, branch: cp.branch};
  const result = await observeWith(snapshotTask(), lifecycle);
  assert.equal(result.state, 'pending');
  assert.equal(result.autoApproval.decision, 'auto_approved');
  assert.equal(result.autoApproval.policy, PARIS_AUTO_APPROVAL_POLICY);
});

test('supervision records the automatic approval as observation evidence', async () => {
  const records = [];
  const repair = {id: repairId, actor_id: 'owner', goal, status: 'blocked',
    error_code: 'PARIS_OWN_ENGINE_APPROVAL_REQUIRED', attempt_count: 1, attempt_history: [],
    workflow_run_id: 12, release_sha: null,
    candidate: {kind: 'openhands-checkpoint', checkpoint: cp}, verification: {}};
  const lifecycle = {status: 'running', startTaskId: 'same-start', repository: repo, branch: cp.branch};
  const result = await superviseAcceptedOwnEngineRepair(repair, {
    now: () => 1000,
    workflow: async () => ({id: 12, path: '.github/workflows/paris-code-repair.yml', event: 'workflow_dispatch', head_branch: 'main', status: 'completed', conclusion: 'failure'}),
    sourceEligible: async () => true,
    observe: () => observeWith(snapshotTask(), lifecycle),
    record: async value => { records.push(value); },
    claim: async () => { throw Error('must not claim'); },
  });
  assert.equal(result.awaitingProvider, true);
  assert.equal(records[0].ownEngineObservation.state, 'pending');
  assert.equal(records[0].ownEngineObservation.autoApproval.decision, 'auto_approved');
});

test('a real human review gate still refuses: any other pending reason is not auto-approved', async () => {
  const task = {...snapshotTask(), approval_reason: 'Human security review required'};
  const lifecycle = {status: 'running', startTaskId: 'same-start', repository: repo, branch: cp.branch};
  await assert.rejects(observeWith(task, lifecycle), /PARIS_OWN_ENGINE_APPROVAL_REQUIRED/);
});

test('the automatic approval never wakes a paused sandbox: resuming paid execution still requires a recorded approval', async () => {
  const resumed = [];
  const lifecycle = {status: 'queued', sandboxStatus: 'PAUSED', sandboxId: 'sandbox-1',
    startTaskId: 'same-start', repository: repo, branch: cp.branch};
  await assert.rejects(
    observeWith(snapshotTask(), lifecycle, {resumeSandbox: async id => { resumed.push(id); }}),
    /PARIS_OWN_ENGINE_APPROVAL_REQUIRED/);
  assert.deepEqual(resumed, []);
});

test('protected-path and secret refusals still refuse candidate diffs', () => {
  const file = (filename) => ({filename, status: 'added', sha: 'b'.repeat(40)});
  const comparison = (files) => ({status: 'ahead', behind_by: 0, total_commits: 1, files});
  assert.equal(blockedPathReason('AGENTS.md'), 'DENIED_PROTECTED');
  assert.equal(blockedPathReason('.env.production'), 'DENIED_SECRET');
  for (const path of ['AGENTS.md', '.env.production', 'lib/devstudio/paris-code-engineer.ts']) {
    assert.throws(() => assertOwnEngineRepairDiff(comparison([file(path)]), blockedPath),
      /PARIS_OWN_ENGINE_PROTECTED_REPAIR_BOUNDARY/);
  }
});

test('completion still cannot certify without verified production evidence, auto-approval or not', () => {
  // Blocked repair carrying an automatic approval record but no production
  // verification: not certifiable.
  assert.equal(certifiedRepairSha({status: 'blocked', release_sha: 'b'.repeat(40),
    verification: {autoApproval: {decision: 'auto_approved'}}}), null);
  // Even a 'verified' status label without the full production evidence
  // (tests, deployments, exact runtime SHA, verified origins) certifies nothing.
  assert.equal(certifiedRepairSha({status: 'verified', release_sha: 'b'.repeat(40),
    verification: {acceptedReleaseSha: 'b'.repeat(40)}}), null);
  assert.equal(certifiedRepairSha({status: 'verified', release_sha: 'b'.repeat(40),
    verification: {acceptedReleaseSha: 'b'.repeat(40), tests: 'passed', deployments: 'passed',
      exactRuntimeSha: true, runtimeVerifiedAt: new Date(1000).toISOString(), runtimeOrigins: []}}), null);
});

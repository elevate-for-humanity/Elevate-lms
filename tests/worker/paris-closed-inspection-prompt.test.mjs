import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as loop from '../../lib/devstudio/paris-action-loop.mjs';
import {repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';
import {PARIS_REPAIR_ACTION_POLICY} from '../../lib/devstudio/paris-repair-action-policy.mjs';
import {budgetRepairMessages, budgetRepairTurn, estimatePromptTokens,
  REPAIR_INFERENCE_TIMEOUT_MS} from '../../lib/devstudio/repair-inference-budget.mjs';

const paths = Array.from({length:6}, (_, index) => `lib/repair-target-${index}.ts`);
const source = (path, excerpt) => ({path, sha:'a'.repeat(40), excerpt});
const sources = [
  source(paths[4], 'export const diagnostic = true;\n' + '// retained source\n'.repeat(125)),
  source(paths[5], 'export function inspectOwnedRecord() { return true; }\n' + '// context\n'.repeat(30)),
];
const closed = 'INSPECTION CLOSED: you have verified 6 source files and committed zero writes. Inspection actions will no longer execute. NEXT action must be replace or create using source text already inspected, or complete with an explicit limitation. Do not invent a fix.';

function checkpoint(forcedWriteTurns = 3) {
  // Reproduce the December 15 checkpoint: six durable verified path identities,
  // only two retained source excerpts, zero writes and exhausted inspection
  // turns. Keep the fixture independent of live repair IDs and source blobs.
  return JSON.parse(JSON.stringify({
    writes:0, verifiedSourceRead:true, verifiedReadPaths:paths,
    verifiedSourceExcerpts:sources, forcedWriteTurns,
    observations:[
      ...sources.map(entry => `READ ${entry.path} (sha ${entry.sha}):\n${entry.excerpt}`),
      ...Array.from({length:forcedWriteTurns}, () => closed),
      'NO_WRITE_PROGRESS: 6 verified source files read, zero writes.',
    ],
  }));
}

test('a closed gate cannot advertise another source read after the excerpt window rolls over', () => {
  const saved = checkpoint();
  const progress = loop.plannerProgressGate({...saved, actionType:'read'});
  assert.deepEqual(progress, {decision:'settle', verifiedReads:6});
  const guidance = loop.nextRepairActionConstraint(true, 0, [], new Set(), sources, progress);
  assert.match(guidance, /INSPECTION CLOSED/);
  assert.match(guidance, /replace or create/);
  assert.match(guidance, /complete with an explicit limitation/);
  assert.doesNotMatch(guidance, /or read|read only one|read one exact|read exact file again/);
});

test('planner action state mirrors inspection enforcement while preserving the final write opportunity', () => {
  for (const forcedWriteTurns of [0, 1, 2, 3]) {
    const saved = checkpoint(forcedWriteTurns);
    const state = loop.repairPlannerActionState(saved);
    assert.equal(state.decision, forcedWriteTurns === 3 ? 'settle' : 'force-write');
    assert.equal(state.verifiedReads, 6);
    assert.equal(state.forcedWriteTurns, forcedWriteTurns);
    assert.equal(state.remainingForcedWriteTurns, 3 - forcedWriteTurns);
    assert.deepEqual(state.allowedActions, ['replace', 'create', 'complete']);
    for (const actionType of ['search', 'list', 'read', 'workflow_log']) {
      assert.notEqual(loop.plannerProgressGate({...saved, actionType}).decision, 'inspect');
    }
    for (const actionType of state.allowedActions) {
      assert.equal(loop.plannerProgressGate({...saved, actionType}).decision, 'inspect');
    }
  }
});

test('a resumed repair below the cap or after a verified write keeps inspection available', () => {
  for (const saved of [
    {...checkpoint(), verifiedReadPaths:paths.slice(0, 5), verifiedSourceExcerpts:sources.slice(0, 1)},
    {...checkpoint(), writes:1, forcedWriteTurns:0},
  ]) {
    const state = loop.repairPlannerActionState(saved);
    assert.equal(state.decision, 'inspect');
    assert.ok(state.allowedActions.includes('read'));
    assert.ok(state.allowedActions.includes('complete'));
  }
});

test('CPU prompt compaction cannot drop checkpoint action state or reintroduce closed inspection hints', () => {
  const saved = checkpoint();
  const before = JSON.stringify(saved);
  const actionState = loop.repairPlannerActionState(saved);
  const identity = readFileSync(new URL('../../lib/ai/paris-identity.ts', import.meta.url), 'utf8')
    .match(/export const PARIS_SYSTEM_IDENTITY = `([^`]+)`;/)[1];
  const task = 'Fix the verified release failure while preserving student records and ownership. ' + 'x'.repeat(1225);
  const system = {role:'system', content:identity + '\n' + PARIS_REPAIR_ACTION_POLICY};
  const input = {
    task, sourceEvidence:null, turn:14, writes:0, maximumWrites:100, actionState,
    observations:repairPlannerObservations(saved.observations, sources, actionState),
    discoveredFiles:paths, changedFiles:[],
    inspectionAlreadyPerformed:paths.map(path => 'read:' + path),
    blockedEditsAlreadyAttempted:[], refusedEditsAlreadyAttempted:[],
    nextActionConstraint:loop.nextRepairActionConstraint(true, 0, [], new Set(), sources, actionState),
  };
  const output = budgetRepairMessages([system, {role:'user', content:JSON.stringify(input)}], 8192, 1536, 'cpu');
  const compact = JSON.parse(output[1].content);
  assert.deepEqual(compact.actionState, actionState);
  assert.equal(compact.nextActionConstraint, input.nextActionConstraint);
  assert.equal(compact.task, task);
  assert.equal(output[0], system);
  assert.match(compact.nextActionConstraint, /INSPECTION CLOSED/);
  assert.ok(compact.observations.some(entry => entry.startsWith('VERIFIED_SOURCE ')));
  assert.doesNotMatch(compact.observations.join('\n'), /read exact file again|read the exact source before editing/);
  assert.equal(JSON.stringify(saved), before, 'prompt rendering must not mutate the checkpoint');
  assert.equal(budgetRepairTurn({messages:output, maxTokens:1536,
    deadlineMs:REPAIR_INFERENCE_TIMEOUT_MS, tier:'cpu'}).fits, true,
  'the action state must fit the existing time budget: ' + estimatePromptTokens(output));
});

test('closed source excerpts remain explicitly partial and never imply new edit authority', () => {
  const state = loop.repairPlannerActionState(checkpoint());
  const output = repairPlannerObservations([], sources, state);
  assert.equal(output.length, 2);
  for (const observation of output) {
    assert.match(observation, /truncated excerpt/);
    assert.match(observation, /inspection is closed/);
    assert.doesNotMatch(observation, /read exact file again/);
  }
  assert.equal(loop.nextRepairActionConstraint(true, 0, [], new Set(), sources, state)
    .includes('Do not invent a fix'), true);
});

test('an oversized immutable action/task envelope fails closed instead of truncating state', () => {
  const actionState = loop.repairPlannerActionState(checkpoint());
  const messages = [{role:'system', content:PARIS_REPAIR_ACTION_POLICY},
    {role:'user', content:JSON.stringify({task:'x'.repeat(40000), actionState, observations:[]})}];
  assert.throws(() => budgetRepairMessages(messages, 8192, 1536, 'cpu'),
    /PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT/);
});

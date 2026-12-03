import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';
import {budgetRepairTurn} from '../../lib/devstudio/repair-inference-time-budget.mjs';
import {rememberVerifiedRepairSource,repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const task = 'Fix REPAIR_PRODUCER_UNCHANGED';
const sourceEvidence = {latestFailedGate:{findings:[{code:'PREMIUM_NARRATION_SILENT_GAP',message:'Narration gap'}]}};
const path = 'lib/example.ts';
const sha = 'a'.repeat(40);
const source = 'h'.repeat(1100) + "\nthrow Error('PREMIUM_NARRATION_SILENT_GAP'); actualProducer();\n" + 't'.repeat(900) + '\nreturn finalProducer();';
function budget(observations, evidence = sourceEvidence, goal = task) {
  const input = {task:goal,sourceEvidence:evidence,observations};
  const messages = [{role:'system',content:'r'.repeat(4200)},{role:'user',content:JSON.stringify(input)}];
  const output = budgetRepairMessages(messages,8192,768,'cpu');
  const parsed = JSON.parse(output[1].content);
  assert.equal(output[0],messages[0]);
  assert.equal(parsed.task,goal);
  assert.deepEqual(parsed.sourceEvidence,evidence);
  assert.ok(budgetRepairTurn({messages:output,maxTokens:768,tier:'cpu'}).fits);
  assert.match(parsed.observations[0],/Partial diagnostic excerpt/);
  return parsed.observations[0];
}
test('CPU rolling READ retains the current course gate source instead of the stale task diagnostic',()=>{
  assert.match(budget(['READ '+path+':\n'+source]),/actualProducer\(\)/);
});
test('CPU restored verified source retains the current course gate source',()=>{
  const restored=JSON.parse(JSON.stringify(rememberVerifiedRepairSource([],{path,sha,excerpt:source})));
  const observation=budget(repairPlannerObservations([],restored));
  assert.ok(observation.startsWith('VERIFIED_SOURCE '+path+' (blob '+sha+')'));
  assert.match(observation,/actualProducer\(\)/);
});
test('CPU read without a current failed gate still focuses the original task diagnostic',()=>{
  const observation=budget(['READ '+path+':\n'+source],{},'Fix PREMIUM_NARRATION_SILENT_GAP');
  assert.match(observation,/actualProducer\(\)/);
});

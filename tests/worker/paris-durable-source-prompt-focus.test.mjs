import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';
import {rememberVerifiedRepairSource,repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const task = 'Fix REPAIR_SOURCE_FAILURE';
const path = 'lib/example.ts';
const sha = 'a'.repeat(40);
const excerpt = 'h'.repeat(1100) + "\nthrow Error('REPAIR_SOURCE_FAILURE'); actualProducer();\n" +
  't'.repeat(900) + '\nreturn finalProducer();';
function messagesFor(systemLength, observations) {
  return [{role:'system',content:'r'.repeat(systemLength)},
    {role:'user',content:JSON.stringify({task,observations})}];
}
function durable() {
  const saved = JSON.parse(JSON.stringify(rememberVerifiedRepairSource([], {path,sha,excerpt})));
  return repairPlannerObservations([],saved);
}
test('CPU budget preserves the middle diagnostic from a restored verified source',()=>{
  const messages = messagesFor(4200,durable());
  const output = budgetRepairMessages(messages,8192,768,'cpu');
  const input = JSON.parse(output[1].content);
  assert.equal(output[0].content,messages[0].content);
  assert.equal(input.task,task);
  assert.match(input.observations[0],/actualProducer\(\)/);
  assert.ok(input.observations[0].startsWith('VERIFIED_SOURCE '+path+' (blob '+sha+')'));
  assert.match(input.observations[0],/Partial diagnostic excerpt/);
});
test('CPU budget retains the final source statements when durable evidence is shortened',()=>{
  const output=budgetRepairMessages(messagesFor(3500,durable()),8192,768,'cpu');
  assert.match(JSON.parse(output[1].content).observations[0],/finalProducer\(\)/);
});
test('untruncated durable evidence and ordinary diagnostic strings remain unchanged',()=>{
  const observations=['SEARCH short',...durable()];
  const output=budgetRepairMessages(messagesFor(200,observations),8192,768,'cpu');
  assert.deepEqual(JSON.parse(output[1].content).observations,observations);
});

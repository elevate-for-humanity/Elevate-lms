import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetRepairMessages, REPAIR_INFERENCE_TIMEOUT_MS} from '../../lib/devstudio/repair-inference-budget.mjs';
import {budgetRepairTurn} from '../../lib/devstudio/repair-inference-time-budget.mjs';
import {rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const source = 'lib/ultimate-course-builder/core/production-handlers.ts';
const inventory = rememberSourcePaths([], [source, ...Array.from({length:63}, (_,i) =>
  'lib/modules/' + i + '/' + 'authenticated-feature-'.repeat(8) + 'component.ts')]);
const system = {role:'system',content:'Preserve authorization and independent review. '.repeat(70)};
const task = 'Fix REPAIR_PRODUCER_UNCHANGED without altering student records or access controls.';
const base = {
  task, sourceEvidence:{blockedStep:'synchronization'}, turn:5, writes:0, maximumWrites:100,
  observations:[], discoveredFiles:inventory, changedFiles:['lib/previous.ts'],
  inspectionAlreadyPerformed:['search:producer','read:lib/previous.ts'],
  nextActionConstraint:'Do not repeat inspection. Require independent commit readback.'
};
function messages(input) { return [system,{role:'user',content:JSON.stringify(input)}]; }
function admitted(output,maxTokens) {
  const result=budgetRepairTurn({messages:output,maxTokens,deadlineMs:REPAIR_INFERENCE_TIMEOUT_MS,tier:'cpu'});
  assert.ok(result.fits, 'CPU admission failed: '+result.reason);
}
function authority(output,input) {
  assert.equal(output[0],system);
  const actual=JSON.parse(output[1].content);
  const {observations,discoveredFiles,...immutable}=actual;
  const {observations:old,discoveredFiles:all,...expected}=input;
  assert.deepEqual(immutable,expected);
  assert.deepEqual(discoveredFiles,all.slice(0,discoveredFiles.length));
  assert.equal(inventory.length,64);
  return actual;
}
test('large durable inventory does not block a CPU discovery turn',()=>{
  const input=messages(base);
  const output=budgetRepairMessages(input,8192,384,'cpu');
  admitted(output,384);
  const actual=authority(output,base);
  assert.equal(actual.discoveredFiles[0],source);
  assert.ok(actual.discoveredFiles.length<inventory.length);
  assert.deepEqual(JSON.parse(input[1].content).discoveredFiles,inventory);
});
test('CPU edit retains current exact source and inspection authority before old candidate paths',()=>{
  const input={...base,observations:['READ '+source+':\n'+
    "throw Error('REPAIR_PRODUCER_UNCHANGED'); actualProducer();\n"+'source line\n'.repeat(500)]};
  const output=budgetRepairMessages(messages(input),8192,1536,'cpu');
  admitted(output,1536);
  const actual=authority(output,input);
  assert.equal(actual.discoveredFiles[0],source);
  assert.match(actual.observations.join('\n'),/actualProducer\(\)/);
  assert.match(actual.observations.join('\n'),/Partial diagnostic excerpt/);
});
test('configured small CPU context is not exhausted by optional candidate inventory',()=>{
  const output=budgetRepairMessages(messages(base),3072,384,'cpu');
  admitted(output,384);
  const actual=authority(output,base);
  assert.equal(actual.discoveredFiles[0],source);
});
test('GPU inventory and immutable CPU fail-closed behavior remain unchanged',()=>{
  const actual=authority(budgetRepairMessages(messages(base),16384,2400,'gpu'),base);
  assert.deepEqual(actual.discoveredFiles,inventory);
  assert.throws(()=>budgetRepairMessages(messages({...base,task:'x'.repeat(40000)}),8192,384,'cpu'),
    /PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT/);
});

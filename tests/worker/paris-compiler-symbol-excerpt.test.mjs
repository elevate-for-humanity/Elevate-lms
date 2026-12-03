import test from 'node:test';
import assert from 'node:assert/strict';
import {focusedSourceExcerpt} from '../../lib/devstudio/paris-source-discovery.mjs';
import {budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';

const prefix = 'a'.repeat(22000);
const suffix = 'b'.repeat(22000);
const diagnostic = "apps/admin/app/programs/page.tsx(400,12): error TS2304: Cannot find name 'programCourseMap'.";
const failingBlock = 'const href = programCourseMap[program.id];';

test('missing camel-case compiler identifier survives the first and CPU prompt budgets', () => {
  const source = prefix + '\n' + failingBlock + '\n' + suffix;
  const excerpt = focusedSourceExcerpt(source, diagnostic);
  assert.ok(excerpt.includes(failingBlock));
  assert.ok(excerpt.length <= 16000);
  const input = {task: diagnostic, observations: ['READ apps/admin/app/programs/page.tsx:\n' + excerpt]};
  const messages = budgetRepairMessages([{role:'system',content:'rule '.repeat(300)},
    {role:'user',content:JSON.stringify(input)}], 8192, 768, 'cpu');
  assert.ok(JSON.parse(messages[1].content).observations.join('\n').includes(failingBlock));
  assert.equal(JSON.parse(messages[1].content).task, diagnostic);
});

test('property diagnostics focus exact identifiers, not longer substring lookalikes', () => {
  const actual = 'return row.courseId;';
  const source = 'const courseIdSuffix = 1;\n' + prefix + '\n' + actual + '\n' + suffix;
  const excerpt = focusedSourceExcerpt(source, "error TS2339: Property 'courseId' does not exist on type 'Row'.");
  assert.ok(excerpt.includes(actual));
  assert.ok(excerpt.length <= 16000);
});

test('dollar-prefixed identifier is matched literally', () => {
  const actual = 'return $missing;';
  const source = prefix + '\n' + actual + '\n' + suffix;
  assert.ok(focusedSourceExcerpt(source, "error TS2552: Cannot find name '$missing'.").includes(actual));
});

test('ordinary quoted prose and absent diagnostic identifiers retain the original fallback', () => {
  const source = prefix + '\n' + failingBlock + '\n' + suffix;
  const fallback = focusedSourceExcerpt(source, '');
  assert.equal(focusedSourceExcerpt(source, "Please inspect 'programCourseMap'"), fallback);
  assert.equal(focusedSourceExcerpt(source, "TS2304: Cannot find name 'notPresent'."), fallback);
  assert.equal(focusedSourceExcerpt('small', diagnostic), 'small');
});


test('head declaration cannot hide a diagnostic use in the middle', () => {
  const source = 'const programCourseMap = {};\n' + prefix + '\n' + failingBlock + '\n' + suffix;
  const excerpt = focusedSourceExcerpt(source, diagnostic);
  assert.ok(excerpt.includes(failingBlock));
  assert.ok(excerpt.length <= 16000);
});
test('visible compiler hint cannot suppress a middle error-code anchor', () => {
  const actual = 'throw new Error("SOURCE_DEPENDENCY_EVIDENCE_REQUIRED");';
  const source = 'const programCourseMap = {};\n' + prefix + '\n' + actual + '\n' + suffix;
  const excerpt = focusedSourceExcerpt(source, diagnostic + ' SOURCE_DEPENDENCY_EVIDENCE_REQUIRED');
  assert.ok(excerpt.includes(actual));
  assert.ok(excerpt.length <= 16000);
});
test('compiler hints are bounded to sixteen unique identifiers', () => {
  const extra = 'return seventeenthHint;';
  const source = prefix + '\n' + extra + '\n' + suffix;
  const task = Array.from({length: 16}, (_, i) => "TS2304: Cannot find name 'absentHint" + i + "'.")
    .concat("TS2304: Cannot find name 'seventeenthHint'.").join('\n');
  assert.equal(focusedSourceExcerpt(source, task), focusedSourceExcerpt(source, ''));
});
test('a hint crossing the compact head boundary remains in a focused excerpt', () => {
  const marker = '\n…[source excerpt omitted]…\n';
  const boundary = 8000 - marker.length;
  const source = ' '.repeat(boundary-3) + 'programCourseMap;\n' + suffix + suffix;
  assert.ok(focusedSourceExcerpt(source, diagnostic).includes('programCourseMap'));
});

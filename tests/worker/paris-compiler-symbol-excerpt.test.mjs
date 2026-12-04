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

test('missing exported member survives initial source and CPU prompt budgets', () => {
  const block = 'import { resolveEnrollment } from "./enrollment";';
  const source = prefix + '\n' + block + '\n' + suffix;
  const task = "error TS2305: Module '\"./enrollment\"' has no exported member 'resolveEnrollment'.";
  const excerpt = focusedSourceExcerpt(source, task);
  assert.ok(excerpt.includes(block));
  const input = {task, observations: ['READ lib/enrollment/route.ts:\n' + excerpt]};
  const messages = budgetRepairMessages([{role:'system',content:'rule '.repeat(300)},
    {role:'user',content:JSON.stringify(input)}], 8192, 768, 'cpu');
  assert.ok(JSON.parse(messages[1].content).observations.join('\n').includes(block));
});
test('suggested exported member uses the missing exact identifier', () => {
  const block = 'return resolveEnrollment(row);';
  const source = 'const resolveEnrollmentSuffix = 1;\n' + prefix + '\n' + block + '\n' + suffix;
  assert.ok(focusedSourceExcerpt(source, "error TS2724: Module '\"./enrollment\"' has no exported member 'resolveEnrollment'. Did you mean 'resolveEnrollments'?").includes(block));
});
test('non-exported local declaration survives source budgeting', () => {
  const block = 'const $resolveEnrollment = () => null;';
  const source = prefix + '\n' + block + '\n' + suffix;
  const task = "error TS2459: Module '\"./enrollment\"' declares '$resolveEnrollment' locally, but it is not exported.";
  const excerpt = focusedSourceExcerpt(source, task);
  assert.ok(excerpt.includes(block));
  assert.ok(excerpt.length <= 16000);
});
test('unrecognized export prose does not change fallback', () => {
  const source = prefix + '\nconst resolveEnrollment = 1;\n' + suffix;
  assert.equal(focusedSourceExcerpt(source, "Module './enrollment' has no exported member 'resolveEnrollment'."), focusedSourceExcerpt(source, ''));
});

test('actual TypeScript TS2724 named-member diagnostic retains exact source', () => {
  const block = 'import { resolveEnrollment } from "./enrollment";';
  const source = 'const resolveEnrollmentSuffix = 1;\n' + prefix + '\n' + block + '\n' + suffix;
  const task = "route.ts(1,10): error TS2724: '\"./enrollment\"' has no exported member named 'resolveEnrollment'. Did you mean 'resolveEnrollments'?";
  const excerpt = focusedSourceExcerpt(source, task);
  assert.ok(excerpt.includes(block));
  assert.ok(excerpt.length <= 16000);
});
test('actual TS2724 diagnostic survives the independent CPU prompt reduction', () => {
  const block = 'import { resolveEnrollment } from "./enrollment";';
  const source = prefix + '\n' + block + '\n' + suffix;
  const task = "error TS2724: '\"./enrollment\"' has no exported member named 'resolveEnrollment'. Did you mean 'resolveEnrollments'?";
  const input = {task, observations: ['READ lib/enrollment/route.ts:\n' + source]};
  const messages = budgetRepairMessages([{role:'system',content:'rule '.repeat(300)},
    {role:'user',content:JSON.stringify(input)}], 8192, 768, 'cpu');
  assert.ok(JSON.parse(messages[1].content).observations.join('\n').includes(block));
  assert.equal(JSON.parse(messages[1].content).task, task);
});

test('actual TS2614 default-export suggestion preserves the missing named import', () => {
  const block = 'import { resolveEnrollment } from "./enrollment";';
  const source = 'const resolveEnrollmentSuffix = 1;\n' + prefix + '\n' + block + '\n' + suffix;
  const task = "route.ts(1,10): error TS2614: Module '\"./enrollment\"' has no exported member 'resolveEnrollment'. Did you mean to use 'import resolveEnrollment from \"./enrollment\"' instead?";
  const excerpt = focusedSourceExcerpt(source, task);
  assert.ok(excerpt.includes(block));
  assert.ok(excerpt.length <= 16000);
});
test('actual TS2614 diagnostic retains the source in the CPU prompt', () => {
  const block = 'import { resolveEnrollment } from "./enrollment";';
  const source = prefix + '\n' + block + '\n' + suffix;
  const task = "error TS2614: Module '\"./enrollment\"' has no exported member 'resolveEnrollment'. Did you mean to use 'import resolveEnrollment from \"./enrollment\"' instead?";
  const input = {task, observations: ['READ lib/enrollment/route.ts:\n' + source]};
  const messages = budgetRepairMessages([{role:'system',content:'rule '.repeat(300)},
    {role:'user',content:JSON.stringify(input)}], 8192, 768, 'cpu');
  assert.ok(JSON.parse(messages[1].content).observations.join('\n').includes(block));
  assert.equal(JSON.parse(messages[1].content).task, task);
});

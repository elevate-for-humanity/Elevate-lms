import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const route = 'apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/';
test('saving uses the same authorized lesson endpoint and navigates only after a matching receipt', () => {
  const c = read(route + 'LessonProgressClient.tsx');
  assert.match(c, /data\.completed !== true \|\| data\.lessonId !== lessonId/);
  assert.ok(c.indexOf("data.completed !== true") < c.indexOf('window.location.assign(continueAfterSave.href)'));
  assert.match(c, /continueAfterSave \? 'Save & continue'/);
  assert.match(c, /api\/courses\/\$\{courseId\}\/lessons\/\$\{lessonId\}\/complete/);
});
test('the learner sees server-saved progress and the workspace stays equal or stacks', () => {
  const page = read(route + 'page.tsx');
  const css = read('components/lms/LearningWorkspace.module.css');
  assert.match(page, /Course progress: \{completedCount\} of \{lessonList.length\}/);
  assert.match(page, /completionFragment=\{hvacLearner \? 'lesson-completion'/);
  assert.match(css, /repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.doesNotMatch(css, /1\.25fr/);
});

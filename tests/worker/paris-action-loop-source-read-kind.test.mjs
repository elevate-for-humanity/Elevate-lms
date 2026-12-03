import test from 'node:test';
import assert from 'node:assert/strict';
import {nextRepairActionConstraint} from '../../lib/devstudio/paris-action-loop.mjs';

const evidence = path => ({path, sha: 'a'.repeat(40), excerpt: 'verified source'});
const guidance = paths => nextRepairActionConstraint(true, 0, [], new Set(), paths.map(evidence));

test('assertion-only evidence does not trigger source edit guidance', () => {
  assert.match(guidance(['tests/worker/fail.test.mjs', 'lib/foo.spec.ts']), /Discover the most relevant application source file/);
});
test('one application file plus an assertion is still one source read', () => {
  assert.match(guidance(['tests/worker/fail.test.mjs', 'lib/foo.ts']), /NEXT JSON action should be replace/);
});
test('fixture-only evidence does not count as application source', () => {
  assert.match(guidance(['tests/fixtures/data.ts']), /Discover the most relevant application source file/);
});
test('shared executable helpers count as application source', () => {
  assert.match(guidance(['tests/e2e/helpers/guard.ts']), /NEXT JSON action should be replace/);
});
test('two application paths retain narrow next-action guidance', () => {
  assert.match(guidance(['lib/foo.ts', 'lib/bar.ts']), /already read source files/);
});
test('legacy checkpoints without structured reads retain fallback', () => {
  assert.match(guidance([]), /NEXT JSON action should be replace/);
});

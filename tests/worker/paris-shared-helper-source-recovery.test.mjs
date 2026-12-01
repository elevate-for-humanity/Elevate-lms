import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRepeatedInspection} from '../../lib/devstudio/paris-inspection-budget.mjs';

const action = {type:'search',query:'browser runtime guard'};
const history = ['search:browser runtime guard'];
const recover = (paths, goal, prior = history) =>
  recoverRepeatedInspection(prior, action, [], paths, goal);

test('recovery selects a named shared browser helper instead of an unrelated application file', () => {
  const helper = 'tests/e2e/helpers/browser-runtime-errors.ts';
  assert.deepEqual(recover([helper,'lib/billing/contracts.ts','tests/e2e/browser-runtime-errors.spec.ts'],
    'Fix browser runtime error guard at '+helper), {type:'read',path:helper});
});

test('recovery recognizes shared non-e2e test support as an application source', () => {
  const helper = 'tests/helpers/browser-runtime-guard.ts';
  assert.deepEqual(recover([helper], 'Failure in '+helper), {type:'read',path:helper});
});

test('assertions, unrelated helpers and exhausted helper reads remain excluded', () => {
  const helper = 'tests/e2e/helpers/browser-runtime-errors.ts';
  const assertions = ['tests/e2e/helpers/browser-runtime-errors.spec.ts',
    'tests/helpers/browser-runtime-errors.test.mjs','lib/browser-runtime-errors.test.ts',
    'tests/e2e/helpers/__tests__/browser-runtime-errors.ts'];
  assert.equal(recover(assertions,'Fix browser runtime errors'),null);
  assert.equal(recover([helper],'Fix payroll settlement'),null);
  assert.equal(recover([helper],'Failure in '+helper,[...history,'read:'+helper]),null);
});

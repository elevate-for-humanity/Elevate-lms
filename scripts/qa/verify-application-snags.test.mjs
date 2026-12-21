import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyApplicationSnags} from './verify-application-snags.mjs';

function report() {
  const specs = ['apprentice', 'learner', 'program holder', 'host shop'].map(role => ({
    title: role + ': intake',
    tests: [{projectName: 'desktop-chrome', expectedStatus: 'passed', status: 'expected', results: [{status:'passed'}]}],
  }));
  return {stats: {expected:4, skipped:0, unexpected:0, flaky:0}, suites: [{suites:[{specs}]}]};
}
test('accepts one successful attempt per role', () => {
  assert.match(verifyApplicationSnags(report()), /host shop — passed/);
});
test('aggregate counts cannot conceal missing, duplicated, skipped, retried or expected-failure roles', () => {
  for (const mutate of [
    specs => specs.pop(),
    specs => { specs[1] = specs[0]; },
    specs => { specs[1].tests[0].results[0].status = 'skipped'; },
    specs => specs[2].tests[0].results.push({status:'passed'}),
    specs => { specs[3].tests[0].expectedStatus = 'failed'; },
  ]) {
    const data = report();
    mutate(data.suites[0].suites[0].specs);
    assert.throws(() => verifyApplicationSnags(data));
  }
});

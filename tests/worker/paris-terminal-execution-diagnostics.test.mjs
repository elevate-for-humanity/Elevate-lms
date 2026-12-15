import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyParisPhaseError,describeParisPhaseFailure} from '../../lib/devstudio/paris-phase-error.mjs';

for (const code of ['PARIS_PLANNER_NO_WRITE_PROGRESS','PARIS_PROTECTED_QA_LEARNER_ATTESTATION_FAILED']) {
  test(`${code} reaches the workflow as a terminal diagnostic instead of a gateway failure`, () => {
    const error = new Error(`PARIS_PATCH_FAILED: ${code}`);
    assert.deepEqual(classifyParisPhaseError(error), {errorCode:code,status:422});
    assert.equal(describeParisPhaseFailure(error).status, 422);
    assert.equal(describeParisPhaseFailure(error).errorCode, code);
  });
  test(`${code} cannot promote arbitrary error text into a trusted diagnostic`, () => {
    for (const message of [`untrusted ${code}`,`PARIS_PATCH_FAILED: ${code}_EXTRA`,`PARIS_PATCH_FAILED: ${code}: private provider response`]) {
      assert.deepEqual(classifyParisPhaseError(new Error(message)), {errorCode:'PARIS_REPAIR_PHASE_FAILED',status:502});
    }
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { attestApprenticeshipCleanupOwner, requireApprenticeshipQaRunId } from '../../scripts/qa/exact-apprenticeship-cleanup-owner.mjs';

function fixture() {
  const run = '100-2-4';
  const marker = `qa-e2e-${run}`;
  const email = `${marker}-apprentice@qa.invalid`;
  const state = { runId: run, marker, apprentice: { id: 'fixture-a', email, password: 'not-used' } };
  const auth = { id: 'fixture-a', email, app_metadata: { qa_e2e: true, qa_run_id: run, role: 'apprentice' } };
  return { state, auth, run };
}

test('accepts a live identity only with all exact Auth attributes', async () => {
  const { state, auth, run } = fixture();
  await attestApprenticeshipCleanupOwner({
    state, expectedRunId: run, getUser: async (id) => {
      assert.equal(id, auth.id);
      return { data: { user: auth } };
    },
  });
});
test('rejects foreign or missing execution identity before lookups', async () => {
  const { state } = fixture();
  for (const expectedRunId of ['100-1-4', undefined]) {
    await assert.rejects(attestApprenticeshipCleanupOwner({
      state, expectedRunId, getUser: async () => assert.fail('must not look up a foreign receipt'),
    }), /exact execution/);
  }
});
test('fails closed on missing, revoked, foreign or mis-scoped Auth records', async () => {
  const { state, auth, run } = fixture();
  for (const user of [
    null, { ...auth, deleted_at: 'already deleted' }, { ...auth, id: 'unexpected' },
    { ...auth, app_metadata: { ...auth.app_metadata, qa_e2e: false } },
    { ...auth, app_metadata: { ...auth.app_metadata, qa_run_id: 'other' } },
    { ...auth, app_metadata: { ...auth.app_metadata, role: 'admin' } },
  ]) {
    await assert.rejects(attestApprenticeshipCleanupOwner({
      state, expectedRunId: run, getUser: async () => ({ data: { user } }),
    }), /could not attest/);
  }
});

test('rejects incomplete receipts with unanchored resources', async () => {
  const { state, run } = fixture();
  await assert.rejects(attestApprenticeshipCleanupOwner({
    state: { ...state, apprentice: null, enrollmentId: 'fixture-enrollment' },
    expectedRunId: run, getUser: async () => assert.fail('receipt has no owner'),
  }), /missing its resource owner/);
});

test('requires an explicit reusable execution identity before local provisioning', () => {
  assert.throws(() => requireApprenticeshipQaRunId({}), /same unique run ID/);
  assert.throws(() => requireApprenticeshipQaRunId({ QA_PORTAL_E2E_RUN_ID: '../other' }), /same unique run ID/);
  assert.equal(requireApprenticeshipQaRunId({ QA_PORTAL_E2E_RUN_ID: '100-2-4', GITHUB_RUN_ID: '100' }), '100-2-4');
  assert.equal(requireApprenticeshipQaRunId({ GITHUB_RUN_ID: '100' }), '100');
});

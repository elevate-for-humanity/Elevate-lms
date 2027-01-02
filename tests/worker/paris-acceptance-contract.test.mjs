import test from 'node:test';
import assert from 'node:assert/strict';
import {
  protectedMainPolicyVerified, requiredMainChecks, requiredMainReviewCount,
} from '../../lib/devstudio/paris-acceptance-contract.mjs';

// The repository's live policy state (verified by API read, Jan 2, 2027):
// no branch rulesets on main and no classic branch protection. Both
// surfaces are positively read — the rules endpoint returns an empty
// array and the classic endpoint answers the verified 'Branch not
// protected' 404, which the readers convert to null. Protection on this
// repository is platform-carried by owner ruling (no PR flow), so the
// verified-absent policy must verify as zero required reviews plus the
// platform's own required gate — the state that refused every merge
// before the Jan 2, 2027 contract fix (repair bf8bcf5a).
test('positively-read empty policy verifies as zero reviews plus the platform gate', () => {
  const state = { rules: [], classic: null };
  assert.equal(requiredMainReviewCount(state), 0);
  assert.deepEqual(requiredMainChecks(state), [{ context: 'CI Required Gate', app_id: 15368 }]);
  assert.equal(protectedMainPolicyVerified(state), true);
});

test('a classic object carrying no policy fields is also a verified zero', () => {
  const state = { rules: [], classic: { enforce_admins: { enabled: false } } };
  assert.equal(requiredMainReviewCount(state), 0);
  assert.equal(protectedMainPolicyVerified(state), true);
});

test('never-read policy stays unknown and unverified', () => {
  const state = { rules: null, classic: null };
  assert.equal(requiredMainReviewCount(state), null);
  assert.deepEqual(requiredMainChecks(state), []);
  assert.equal(protectedMainPolicyVerified(state), false);
});

test('malformed rules surface stays unknown', () => {
  assert.equal(requiredMainReviewCount({ rules: { unexpected: true }, classic: null }), null);
  assert.equal(protectedMainPolicyVerified({ rules: { unexpected: true }, classic: null }), false);
});

test('an invalid stated review count stays unknown, never a verified zero', () => {
  for (const bad of ['0', null, -1, 1.5]) {
    const state = { rules: [], classic: { required_pull_request_reviews: { required_approving_review_count: bad } } };
    assert.equal(requiredMainReviewCount(state), null, JSON.stringify(bad));
    assert.equal(protectedMainPolicyVerified(state), false, JSON.stringify(bad));
  }
});

test('GitHub-named policy governs unchanged and suppresses the platform fallback', () => {
  const state = {
    rules: [
      { type: 'pull_request', parameters: { required_approving_review_count: 2 } },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'Named Gate', app_id: 42 }] } },
    ],
    classic: null,
  };
  assert.equal(requiredMainReviewCount(state), 2);
  assert.deepEqual(requiredMainChecks(state), [{ context: 'Named Gate', app_id: 42 }]);
  assert.equal(protectedMainPolicyVerified(state), true);
});

test('a stated review requirement with no named checks still carries the platform gate', () => {
  const state = {
    rules: [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }],
    classic: null,
  };
  assert.equal(requiredMainReviewCount(state), 1);
  assert.deepEqual(requiredMainChecks(state), [{ context: 'CI Required Gate', app_id: 15368 }]);
  assert.equal(protectedMainPolicyVerified(state), true);
});

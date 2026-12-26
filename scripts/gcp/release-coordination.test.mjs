import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RELEASE_LOCK_TAG,
  classifyCandidate,
  supersededError,
  isSupersededError,
  toSupersededResult,
  readEnvironmentReleaseLock,
  claimEnvironmentReleaseLock,
  releaseEnvironmentReleaseLock,
} from './release-coordination.mjs';

const sha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const token = 'test-token';
const reply = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => value });

// Fake GitHub Git-Data API holding at most one annotated lock tag.
function lockFixture() {
  const state = { tagObject: null, refSha: null };
  const request = async (url, init = {}) => {
    const path = new URL(url).pathname;
    const method = init.method || 'GET';
    assert.equal(init.headers.Authorization, 'Bearer ' + token);
    if (path.endsWith('/git/refs/tags/' + RELEASE_LOCK_TAG) && method === 'DELETE') {
      state.tagObject = null; state.refSha = null; return reply(null, 204);
    }
    if (path.includes('/actions/runs/') && method === 'GET') {
      const runId = Number(path.split('/').pop());
      return reply({ status: runId === 101 ? 'in_progress' : 'completed', conclusion: runId === 101 ? null : 'failure' });
    }
    if (path.endsWith('/git/ref/tags/' + RELEASE_LOCK_TAG)) {
      if (!state.refSha) return reply({}, 404);
      return reply({ ref: 'refs/tags/' + RELEASE_LOCK_TAG, object: { type: 'tag', sha: state.refSha } });
    }
    if (path.includes('/git/tags/') && method === 'GET') {
      if (!state.tagObject || !path.endsWith(state.tagObject.sha)) return reply({}, 404);
      return reply(state.tagObject);
    }
    if (path.endsWith('/git/tags') && method === 'POST') {
      const body = JSON.parse(init.body);
      state.tagObject = { sha: 'c'.repeat(40), tag: body.tag, message: body.message, object: { sha: body.object, type: 'commit' } };
      return reply({ sha: state.tagObject.sha }, 201);
    }
    if (path.endsWith('/git/refs') && method === 'POST') {
      if (state.refSha) return reply({}, 422);
      state.refSha = JSON.parse(init.body).sha;
      return reply({}, 201);
    }
    throw Error('Unexpected request: ' + method + ' ' + path);
  };
  return { request, state };
}

test('candidate classification pins the dispatched SHA and names a successor', () => {
  assert.deepEqual(classifyCandidate({ pinnedSha: sha, currentMainSha: sha }), { status: 'current', pinnedSha: sha });
  const moved = classifyCandidate({ pinnedSha: sha, currentMainSha: otherSha });
  assert.equal(moved.status, 'superseded');
  assert.equal(moved.successorSha, otherSha);
  assert.equal(moved.reason, 'RELEASE_SUPERSEDED_BY_MAIN:' + otherSha);
  assert.throws(() => classifyCandidate({ pinnedSha: 'short', currentMainSha: sha }), /IDENTITY_REQUIRED/);
});

test('superseded is a named terminal state, distinct from a real failure', () => {
  const error = supersededError({ pinnedSha: sha, successorSha: otherSha });
  assert.equal(error.code, 'RELEASE_SUPERSEDED');
  assert.equal(isSupersededError(error), true);
  assert.deepEqual(toSupersededResult(error), {
    status: 'superseded', pinnedSha: sha, successorSha: otherSha,
    reason: 'RELEASE_SUPERSEDED_BY_MAIN:' + otherSha, deploymentVerified: false,
  });
  // Legacy current-main errors reconcile to superseded; real failures do not.
  assert.equal(isSupersededError(new Error('LMS_RELEASE_MAIN_CHANGED')), true);
  assert.equal(toSupersededResult(new Error('LMS_RELEASE_MAIN_CHANGED'), { pinnedSha: sha })?.status, 'superseded');
  assert.equal(isSupersededError(new Error('LMS_RELEASE_REQUIRED_CI_FAILED:123')), false);
  assert.equal(toSupersededResult(new Error('ACCEPTANCE_LIVE_REVISION_MISMATCH')), null);
});

test('environment lock is absent before any claim', async () => {
  const { request } = lockFixture();
  assert.equal(await readEnvironmentReleaseLock({ token, request }), null);
});

test('a terminal owner run cannot leave the environment lock deadlocked', async () => {
  const { request } = lockFixture();
  await claimEnvironmentReleaseLock({ sha, token, runId: '202', runAttempt: '1', request });
  const next = await claimEnvironmentReleaseLock({ sha: otherSha, token, runId: '303', runAttempt: '1', request });
  assert.equal(next.owner, true);
  assert.equal(next.sha, otherSha);
});

test('only one run holds the environment lock, whatever candidate it pins', async () => {
  const { request } = lockFixture();
  const first = await claimEnvironmentReleaseLock({ sha, token, runId: '101', runAttempt: '1', request });
  assert.equal(first.owner, true);
  assert.equal(first.sha, sha);
  // Same run re-entering is idempotent.
  const again = await claimEnvironmentReleaseLock({ sha, token, runId: '101', runAttempt: '1', request });
  assert.equal(again.owner, true);
  assert.equal(again.createdThisCall, false);
  // A second run is refused even for a DIFFERENT candidate SHA: the lock is
  // per-environment, not per-candidate like the release claim tags.
  await assert.rejects(
    claimEnvironmentReleaseLock({ sha: otherSha, token, runId: '202', runAttempt: '1', request }),
    (error) => error.code === 'RELEASE_LOCK_HELD' && error.heldByRunId === 101 && error.heldBySha === sha,
  );
});

test('only the holding run can release the lock, and release is repeatable', async () => {
  const { request } = lockFixture();
  await claimEnvironmentReleaseLock({ sha, token, runId: '101', runAttempt: '1', request });
  await assert.rejects(
    releaseEnvironmentReleaseLock({ sha, token, runAttempt: '1', runId: '202', request }),
    (error) => error.code === 'RELEASE_LOCK_HELD',
  );
  assert.deepEqual(await releaseEnvironmentReleaseLock({ sha, token, runAttempt: '1', runId: '101', request }), { released: true, sha, runId: 101 });
  assert.equal(await readEnvironmentReleaseLock({ token, request }), null);
  assert.deepEqual(await releaseEnvironmentReleaseLock({ sha, token, runAttempt: '1', runId: '101', request }), { released: false, reason: 'RELEASE_LOCK_NOT_HELD' });
  // After release, a new candidate may claim the lock.
  const next = await claimEnvironmentReleaseLock({ sha: otherSha, token, runId: '303', runAttempt: '1', request });
  assert.equal(next.owner, true);
  assert.equal(next.sha, otherSha);
});

test('lock claims fail closed on malformed identity', async () => {
  const { request } = lockFixture();
  await assert.rejects(claimEnvironmentReleaseLock({ sha: 'nope', token, runId: '1', runAttempt: '1', request }), /IDENTITY_REQUIRED/);
  await assert.rejects(claimEnvironmentReleaseLock({ sha, token: '', runId: '1', runAttempt: '1', request }), /IDENTITY_REQUIRED/);
  await assert.rejects(claimEnvironmentReleaseLock({ sha, token, runId: '0', runAttempt: '1', request }), /IDENTITY_REQUIRED/);
});

test('same run cannot claim or release using another candidate or attempt', async () => {
  const { request } = lockFixture();
  await claimEnvironmentReleaseLock({ sha, token, runId: '101', runAttempt: '1', request });
  for (const identity of [{ sha: otherSha, runAttempt: '1' }, { sha, runAttempt: '2' }]) {
    await assert.rejects(claimEnvironmentReleaseLock({ ...identity, token, runId: '101', request }), /RELEASE_LOCK_HELD/);
    await assert.rejects(releaseEnvironmentReleaseLock({ ...identity, token, runId: '101', request }), /RELEASE_LOCK_HELD/);
  }
  assert.equal((await readEnvironmentReleaseLock({ token, request })).creationAttempt, 1);
});

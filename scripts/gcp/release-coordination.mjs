import { pathToFileURL } from 'node:url';

// Canonical release coordination for the protected Google web release.
//
// Root defect this module addresses (audit 2026-12-09, Block 1+4):
// the only durable release claim in the release path was PER-CANDIDATE
// (claim-approved-release.mjs tags efh-approved-release-claim-<sha>), and the
// only cross-dispatch serialization was the workflow `concurrency` queue,
// which QUEUES a second dispatch instead of refusing it. Two different
// candidates could therefore each hold a valid claim and run back-to-back,
// and a candidate superseded mid-release was reported as an acceptance
// FAILURE (LMS_RELEASE_MAIN_CHANGED) instead of as superseded.
//
// This module adds, inside the release path's own code:
//  (i)   a durable, ENVIRONMENT-scoped release lock (one active release for
//        production, regardless of candidate SHA), implemented with the same
//        annotated-tag create-if-absent mechanism claim-approved-release.mjs
//        already uses for per-candidate claims;
//  (ii)  an immutable-candidate vocabulary: a release is pinned to the SHA it
//        was dispatched for, and "main moved" is a named SUPERSEDED state
//        (RELEASE_SUPERSEDED_BY_MAIN:<successorSha>), never a silent
//        retarget and never an unnamed failure;
//  (iii) helpers for automatic reconciliation: any leg that discovers its
//        pinned candidate is no longer current main can classify the outcome
//        as superseded (terminal, non-failure) via toSupersededResult().

export const RELEASE_REPOSITORY = 'elevate-for-humanity/Elevate-lms';
export const RELEASE_ENVIRONMENT = 'production';
export const RELEASE_LOCK_TAG = 'efh-production-release-lock';
export const RELEASE_LOCK_MESSAGE_PATTERN =
  /^elevate-production-release-lock:v1:([a-f0-9]{40}):([1-9]\d{0,14}):([1-9]\d{0,14})\n?$/;

const shaPattern = /^[a-f0-9]{40}$/;
const validId = (id) => /^[1-9]\d{0,14}$/.test(String(id ?? ''));

export function isReleaseSha(value) {
  return shaPattern.test(value || '');
}

// (ii) Immutable candidate classification. A pinned candidate is either
// exactly current main, or it is superseded BY a named successor. There is
// no third state in which a release may quietly switch candidates.
export function classifyCandidate({ pinnedSha, currentMainSha } = {}) {
  if (!isReleaseSha(pinnedSha) || !isReleaseSha(currentMainSha)) {
    throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  }
  if (pinnedSha === currentMainSha) return { status: 'current', pinnedSha };
  return {
    status: 'superseded',
    pinnedSha,
    successorSha: currentMainSha,
    reason: 'RELEASE_SUPERSEDED_BY_MAIN:' + currentMainSha,
  };
}

export function supersededError({ pinnedSha, successorSha } = {}) {
  const classified = classifyCandidate({ pinnedSha, currentMainSha: successorSha });
  if (classified.status !== 'superseded') throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  const error = new Error(classified.reason);
  error.code = 'RELEASE_SUPERSEDED';
  error.superseded = true;
  error.pinnedSha = pinnedSha;
  error.successorSha = successorSha;
  return error;
}

// True for the superseded condition however a leg surfaced it: the new named
// error, or the legacy *_MAIN_CHANGED errors thrown by require-exact-lms-ci,
// require-reviewed-schema-release and the marketing-reader current-main check.
export function isSupersededError(error) {
  if (!error) return false;
  if (error.superseded === true || error.code === 'RELEASE_SUPERSEDED') return true;
  const message = String(error.message || '');
  return message.includes('RELEASE_SUPERSEDED_BY_MAIN') || /_MAIN_CHANGED(?::|$)/.test(message);
}

// (iii) Automatic reconciliation: convert a discovered supersession into a
// structured terminal result a caller can record INSTEAD of failing. Returns
// null when the error is a real failure, which must keep failing.
export function toSupersededResult(error, { pinnedSha } = {}) {
  if (!isSupersededError(error)) return null;
  const message = String(error?.message || '');
  const named = message.match(/RELEASE_SUPERSEDED_BY_MAIN:([a-f0-9]{40})/);
  const successorSha = error?.successorSha || (named ? named[1] : null);
  return {
    status: 'superseded',
    pinnedSha: error?.pinnedSha || pinnedSha || null,
    successorSha,
    reason: successorSha ? 'RELEASE_SUPERSEDED_BY_MAIN:' + successorSha : 'RELEASE_SUPERSEDED_BY_MAIN',
    deploymentVerified: false,
  };
}

const headers = (token) => ({
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
});

async function requestGit(path, { token, request, method = 'GET', body }) {
  return request('https://api.github.com/repos/' + RELEASE_REPOSITORY + '/' + path, {
    method,
    headers: headers(token),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function parseLockTag(body, tagObjectSha) {
  const match = body?.message?.match(RELEASE_LOCK_MESSAGE_PATTERN);
  if (!match || body.sha !== tagObjectSha || body.tag !== RELEASE_LOCK_TAG ||
      body.object?.type !== 'commit' || !isReleaseSha(body.object?.sha) ||
      body.object.sha !== match[1]) {
    throw Error('RELEASE_LOCK_TAG_INVALID');
  }
  return { sha: match[1], runId: Number(match[2]), creationAttempt: Number(match[3]), tagObjectSha };
}

// Read the single environment lock, or null when production is unlocked.
export async function readEnvironmentReleaseLock({ token, request = fetch } = {}) {
  if (!token?.trim()) throw Error('RELEASE_LOCK_IDENTITY_REQUIRED');
  const refResponse = await requestGit('git/ref/tags/' + RELEASE_LOCK_TAG, { token, request });
  if (refResponse.status === 404) return null;
  if (!refResponse.ok) throw Error('RELEASE_LOCK_REFERENCE_READ_FAILED');
  const ref = await refResponse.json();
  if (ref.ref !== 'refs/tags/' + RELEASE_LOCK_TAG || ref.object?.type !== 'tag' || !isReleaseSha(ref.object?.sha)) {
    throw Error('RELEASE_LOCK_REFERENCE_INVALID');
  }
  const tagResponse = await requestGit('git/tags/' + ref.object.sha, { token, request });
  if (!tagResponse.ok) throw Error('RELEASE_LOCK_TAG_READ_FAILED');
  return parseLockTag(await tagResponse.json(), ref.object.sha);
}

const ownsLock = (lock, { sha, runId, runAttempt }) =>
  lock.sha === sha && lock.runId === Number(runId) && lock.creationAttempt === Number(runAttempt);

// A cancelled release cleanup can leave the durable tag behind even though
// the owning Actions run is already terminal. Reconcile that provider state
// before refusing a new release, while failing closed when the run cannot be
// read or is still active.
async function releaseRunIsTerminal({ runId, token, request = fetch } = {}) {
  const response = await requestGit('actions/runs/' + runId, { token, request });
  if (!response.ok) return false;
  const run = await response.json();
  return run?.status === 'completed';
}

async function reclaimCompletedLock({ lock, token, request = fetch } = {}) {
  if (!lock || !(await releaseRunIsTerminal({ runId: lock.runId, token, request }))) return false;
  const removed = await requestGit('git/refs/tags/' + RELEASE_LOCK_TAG, {
    token, request, method: 'DELETE',
  });
  return removed.status === 204 || removed.status === 404;
}

function lockHeldError(lock) {
  const error = new Error('RELEASE_LOCK_HELD:' + lock.runId + ':' + lock.sha);
  error.code = 'RELEASE_LOCK_HELD';
  error.heldByRunId = lock.runId;
  error.heldBySha = lock.sha;
  return error;
}

// (i) Claim the environment lock. Exactly one run can hold it: the annotated
// tag ref is created at most once, so a second claimant — for ANY candidate
// SHA — is refused with RELEASE_LOCK_HELD naming the holding run and SHA.
// Re-entry by the holding run itself is idempotent (owner: true).
export async function claimEnvironmentReleaseLock({ sha, token, runId, runAttempt, request = fetch } = {}) {
  if (!isReleaseSha(sha) || !token?.trim() || !validId(runId) || !validId(runAttempt)) {
    throw Error('RELEASE_LOCK_IDENTITY_REQUIRED');
  }
  let existing = await readEnvironmentReleaseLock({ token, request });
  if (existing) {
    if (ownsLock(existing, { sha, runId, runAttempt })) return { ...existing, owner: true, createdThisCall: false };
    if (await reclaimCompletedLock({ lock: existing, token, request })) {
      existing = await readEnvironmentReleaseLock({ token, request });
    }
    if (existing) throw lockHeldError(existing);
  }
  const created = await requestGit('git/tags', {
    token, request, method: 'POST',
    body: {
      tag: RELEASE_LOCK_TAG,
      message: `elevate-production-release-lock:v1:${sha}:${runId}:${runAttempt}`,
      object: sha,
      type: 'commit',
      tagger: { name: 'Elevate release controller', email: 'release-controller@users.noreply.github.com', date: '2026-01-01T00:00:00Z' },
    },
  });
  if (created.status !== 201) throw Error('RELEASE_LOCK_TAG_NOT_CREATED');
  const object = (await created.json()).sha;
  if (!isReleaseSha(object)) throw Error('RELEASE_LOCK_TAG_INVALID');
  let createdThisCall = false;
  try {
    const committed = await requestGit('git/refs', {
      token, request, method: 'POST',
      body: { ref: 'refs/tags/' + RELEASE_LOCK_TAG, sha: object },
    });
    createdThisCall = committed.status === 201;
  } catch {
    // Uncertain provider outcome; only the independent readback names the owner.
  }
  const pointer = await readEnvironmentReleaseLock({ token, request });
  if (!pointer) throw Error('RELEASE_LOCK_UNCERTAIN');
  if (createdThisCall && pointer.tagObjectSha === object && ownsLock(pointer, { sha, runId, runAttempt })) {
    return { ...pointer, owner: true, createdThisCall: true };
  }
  if (ownsLock(pointer, { sha, runId, runAttempt })) return { ...pointer, owner: true, createdThisCall: false };
  throw lockHeldError(pointer);
}

// Release the environment lock. Only the holding run may release it; a
// missing lock is a no-op so an always() cleanup step is safe to run.
export async function releaseEnvironmentReleaseLock({ sha, token, runId, runAttempt, request = fetch } = {}) {
  if (!isReleaseSha(sha) || !token?.trim() || !validId(runId) || !validId(runAttempt)) throw Error('RELEASE_LOCK_IDENTITY_REQUIRED');
  const existing = await readEnvironmentReleaseLock({ token, request });
  if (!existing) return { released: false, reason: 'RELEASE_LOCK_NOT_HELD' };
  if (!ownsLock(existing, { sha, runId, runAttempt })) throw lockHeldError(existing);
  const removed = await requestGit('git/refs/tags/' + RELEASE_LOCK_TAG, { token, request, method: 'DELETE' });
  if (removed.status !== 204 && removed.status !== 404) throw Error('RELEASE_LOCK_RELEASE_FAILED');
  return { released: removed.status === 204, sha: existing.sha, runId: existing.runId };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];
  const env = process.env;
  const identity = {
    sha: env.REQUESTED_SHA,
    token: env.GH_TOKEN || env.GITHUB_TOKEN,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
  };
  try {
    if (command === 'claim-lock' || command === 'release-lock') {
      if (env.GITHUB_REPOSITORY !== RELEASE_REPOSITORY || env.GITHUB_REF !== 'refs/heads/main' ||
          env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || (env.RELEASE_PINNED_SHA ?? env.GITHUB_SHA) !== env.REQUESTED_SHA) {
        throw Error('RELEASE_LOCK_IDENTITY_REQUIRED');
      }
      console.log(JSON.stringify(await (command === 'claim-lock' ? claimEnvironmentReleaseLock(identity) : releaseEnvironmentReleaseLock(identity))));
    } else if (command === 'status') {
      console.log(JSON.stringify(await readEnvironmentReleaseLock(identity) ?? { status: 'unlocked' }));
    } else {
      throw Error('RELEASE_LOCK_COMMAND_REQUIRED');
    }
  } catch (error) {
    console.error(error?.message || 'RELEASE_LOCK_FAILED');
    process.exitCode = 1;
  }
}

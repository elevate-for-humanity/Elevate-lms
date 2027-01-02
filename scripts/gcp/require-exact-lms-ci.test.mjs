import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectExactMainCI, inspectSurfaceMainCI, requireExactLmsCI, validateLmsReleaseIdentity } from './require-exact-lms-ci.mjs';
import { readFileSync } from 'node:fs';

const sha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const token = 'test-token';
const env = { GITHUB_REPOSITORY: 'elevate-for-humanity/Elevate-lms', GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: sha, GH_TOKEN: token };
const ci = { id: 123, status: 'completed', conclusion: 'success', head_sha: sha,
  name: 'CI', event: 'push', path: '.github/workflows/ci.yml', head_branch: 'main', head_repository: { full_name: env.GITHUB_REPOSITORY } };
const job = { name: 'CI Required Gate', status: 'completed', conclusion: 'success' };
const reply = value => ({ ok: true, status: 200, json: async () => value });
function fixture({ head = sha, runs = [ci], jobs = [job] } = {}) {
  const calls = [];
  const request = async (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    if (url.endsWith('/git/ref/heads/main')) return reply({ object: { sha: head } });
    if (url.includes('/actions/workflows/ci.yml/runs?')) return reply({ workflow_runs: runs });
    if (url.includes('/actions/runs/123/jobs?')) return reply({ jobs });
    throw new Error('Unexpected GitHub API request: ' + url);
  };
  return { request, calls };
}

test('only an authorized exact-main trusted workflow can proceed', () => {
  assert.equal(validateLmsReleaseIdentity(env), sha);
  for (const patch of [{ GITHUB_REF: 'refs/heads/work' }, { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_SHA: otherSha.slice(0, 10) }, { GH_TOKEN: '' }, { GITHUB_REPOSITORY: 'other/repo' }]) {
    assert.throws(() => validateLmsReleaseIdentity({ ...env, ...patch }), /IDENTITY_REQUIRED/);
  }
});

test('a pinned LMS release validates against its requested SHA, not the run head', () => {
  assert.equal(validateLmsReleaseIdentity({ ...env, GITHUB_SHA: otherSha, REQUESTED_SHA: sha, RELEASE_PINNED_SHA: sha }), sha);
  assert.throws(() => validateLmsReleaseIdentity({ ...env, GITHUB_SHA: otherSha, REQUESTED_SHA: sha, RELEASE_PINNED_SHA: otherSha }), /IDENTITY_REQUIRED/);
});

test('passes only after same exact SHA push workflow and successful required gate readback', async () => {
  const { request, calls } = fixture();
  const result = await inspectExactMainCI({ sha, token, request });
  assert.deepEqual(result, { status: 'verified', sha, runId: 123, gate: 'CI Required Gate' });
  // The pinned SHA's CI is judged on its own record; current main is
  // never re-read (owner order, Dec 25, 2026).
  assert.equal(calls.filter(url => url.endsWith('/git/ref/heads/main')).length, 0);
});

test('retries a transient GitHub failure instead of failing verification', async () => {
  const { request } = fixture();
  let failed = false;
  const flaky = async (url, options) => {
    if (!failed && url.includes('/actions/workflows/ci.yml/runs?')) { failed = true; return { ok: false, status: 503, json: async () => ({}) }; }
    return request(url, options);
  };
  const result = await inspectExactMainCI({ sha, token, request: flaky });
  assert.equal(result.status, 'verified');
  assert.equal(failed, true);
});

test('rejects failing CI even if build and deployment workflow succeeded', async () => {
  const { request } = fixture({ runs: [{ ...ci, conclusion: 'failure' }] });
  await assert.rejects(inspectExactMainCI({ sha, token, request }), /REQUIRED_CI_FAILED/);
});

test('fails closed for required gate failure and missing gate', async () => {
  for (const jobs of [[{ ...job, conclusion: 'failure' }], [{ name: 'Lint', status: 'completed', conclusion: 'success' }]]) {
    await assert.rejects(inspectExactMainCI({ sha, token, request: fixture({ jobs }).request }),
      /GATE_(FAILED|MISSING)/);
  }
});

test('does not substitute a successful PR, other SHA, branch or unrelated workflow', async () => {
  const runs = [
    { ...ci, id: 124, event: 'pull_request' },
    { ...ci, id: 125, head_sha: otherSha },
    { ...ci, id: 126, head_branch: 'work' },
    { ...ci, id: 127, name: 'Other CI' },
  ];
  const result = await inspectExactMainCI({ sha, token, request: fixture({ runs }).request });
  assert.equal(result.status, 'pending');
});

test('main advancing before or after the CI check does not invalidate the pinned SHA', async () => {
  // The LMS deploys the release controller's pinned revision so all
  // services land on the same SHA; a mid-release merge supersedes the
  // NEXT release, not this one (owner order, Dec 25, 2026). The exact
  // SHA's own green CI + Required Gate remain mandatory.
  const moved = await inspectExactMainCI({ sha, token, request: fixture({ head: otherSha }).request });
  assert.equal(moved.status, 'verified');
  const { request } = fixture();
  let reads = 0;
  const movedMidCheck = await inspectExactMainCI({ sha, token, request: (url, opts) => {
    if (url.endsWith('/git/ref/heads/main') && ++reads === 2) return Promise.resolve(reply({ object: { sha: otherSha } }));
    return request(url, opts);
  } });
  assert.equal(movedMidCheck.status, 'verified');
});

test('a cancelled CI run is pending evidence, never a failure', async () => {
  const cancelled = { ...ci, id: 130, conclusion: 'cancelled' };
  const result = await inspectExactMainCI({ sha, token, request: fixture({ runs: [cancelled] }).request });
  assert.equal(result.status, 'pending');
  assert.equal(result.reason, 'LMS_RELEASE_CI_CANCELLED');
  assert.equal(result.cancelledRunId, 130);
});

test('an older success stands when a newer re-attempt was cancelled', async () => {
  const cancelled = { ...ci, id: 131, conclusion: 'cancelled' };
  const result = await inspectExactMainCI({ sha, token, request: fixture({ runs: [cancelled, ci] }).request });
  assert.equal(result.status, 'verified');
  assert.equal(result.runId, 123);
});

test('a failure newer than the success still fails closed', async () => {
  const failed = { ...ci, id: 132, conclusion: 'failure' };
  await assert.rejects(inspectExactMainCI({ sha, token, request: fixture({ runs: [failed, ci] }).request }),
    /REQUIRED_CI_FAILED:132/);
});

test('the waiter re-runs a cancelled exact-SHA CI run once and then verifies', async () => {
  const cancelled = { ...ci, id: 133, conclusion: 'cancelled' };
  let posts = 0, polls = 0;
  const request = async (url, options) => {
    if (options.method === 'POST') {
      posts += 1;
      assert.ok(url.endsWith('/actions/runs/133/rerun'));
      return reply({});
    }
    polls += 1;
    if (url.includes('/actions/workflows/ci.yml/runs?')) return reply({ workflow_runs: polls < 3 ? [cancelled] : [{ ...ci, id: 133 }] });
    if (url.includes('/actions/runs/133/jobs?')) return reply({ jobs: [job] });
    throw new Error('Unexpected GitHub API request: ' + url);
  };
  const result = await requireExactLmsCI(env, { request, attempts: 5, intervalMs: 1, sleep: async () => {} });
  assert.equal(result.status, 'verified');
  assert.equal(posts, 1);
});

test('waits for pending CI and times out closed without dispatching any release', async () => {
  let sleeps = 0;
  const result = await requireExactLmsCI(env, { request: fixture({ runs: [{ ...ci, status: 'in_progress', conclusion: null }] }).request,
    attempts: 2, intervalMs: 1, sleep: async () => { sleeps += 1; } }).catch(error => error.message);
  assert.equal(result, 'LMS_RELEASE_REQUIRED_CI_TIMEOUT');
  assert.equal(sleeps, 1);
});

test('release workflow requires exact main gate before build and deploy', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-google-lms-trigger.yml', import.meta.url), 'utf8');
  const gateStart = workflow.indexOf('  ci-required:');
  const buildStart = workflow.indexOf('  build:');
  assert.ok(gateStart > 0 && buildStart > gateStart);
  assert.match(workflow.slice(gateStart, buildStart), /node scripts\/gcp\/require-exact-lms-ci\.mjs/);
  assert.match(workflow.slice(buildStart, workflow.indexOf('  deploy:')), /needs: \[validate, ci-required\]/);
  assert.match(workflow.slice(workflow.indexOf('  release-result:')), /needs: \[validate, ci-required, build, deploy, acceptance, isolation-acceptance, bookkeeping-acceptance\]/);
});

test('the same full CI dispatched on exact repository main satisfies release after a workflow-token merge', async () => {
  const r = await inspectExactMainCI({ sha, token, request: fixture({ runs: [{ ...ci, event: 'workflow_dispatch' }] }).request });
  assert.equal(r.status, 'verified');
});
test('a newer failed dispatch cannot be replaced by an older green push CI', async () => {
  await assert.rejects(inspectExactMainCI({ sha, token, request: fixture({ runs: [ci, { ...ci, id: 124, event: 'workflow_dispatch', conclusion: 'failure' }] }).request }), /REQUIRED_CI_FAILED:124/);
});
test('fork, missing workflow path and untrusted event runs cannot establish exact-main CI', async () => {
  for (const patch of [{ head_repository: { full_name: 'attacker/fork' } }, { path: undefined }, { event: 'pull_request_target' }]) {
    const r = await inspectExactMainCI({ sha, token, request: fixture({ runs: [{ ...ci, ...patch }] }).request });
    assert.equal(r.status, 'pending');
  }
});

// ---------------------------------------------------------------------------
// Per-surface judging (owner ruling, Dec 30, 2026): a failed CI run is
// classified per surface instead of failing every surface closed. A
// surface is red only when its own app check failed; a red ADVISORY
// shared check quarantines (promotable, registered) rather than
// holding; a red BLOCKING shared check (security/privacy/functional —
// owner scrutiny, Dec 30, 2026) blocks every surface.
const surfaceJobs = (overrides = {}) => [
  { name: 'CI Preflight', status: 'completed', conclusion: overrides.preflight ?? 'success' },
  { name: 'TypeScript — marketing', status: 'completed', conclusion: overrides.marketing ?? 'success' },
  { name: 'TypeScript — admin', status: 'completed', conclusion: overrides.admin ?? 'success' },
  { name: 'TypeScript — lms', status: 'completed', conclusion: overrides.lms ?? 'success' },
  { name: 'Lint', status: 'completed', conclusion: overrides.lint ?? 'success' },
  { name: 'Functional Tests & Repo Hygiene', status: 'completed', conclusion: overrides.functional ?? 'success' },
  { name: 'Canonical Enrollment Database', status: 'completed', conclusion: 'success' },
  { name: 'Website edit transactions', status: 'completed', conclusion: 'success' },
  { name: 'Schema Contract Gate', status: 'completed', conclusion: 'success' },
  { name: 'CI Required Gate', status: 'completed', conclusion: overrides.gate ?? 'success' },
];

test('surface judge: a fully green run leaves every surface green', async () => {
  const result = await inspectSurfaceMainCI({ sha, token, request: fixture({ jobs: surfaceJobs() }).request });
  assert.equal(result.status, 'judged');
  assert.equal(result.conclusion, 'success');
  for (const surface of ['marketing', 'admin', 'lms', 'store']) assert.equal(result.surfaces[surface].state, 'green');
});

test('surface judge: one app red fails only that surface; an advisory shared red quarantines the rest', async () => {
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ admin: 'failure', lint: 'failure', gate: 'failure' });
  const result = await inspectSurfaceMainCI({ sha, token, request: fixture({ runs: [failed], jobs }).request });
  assert.equal(result.status, 'judged');
  assert.equal(result.surfaces.admin.state, 'red');
  assert.deepEqual(result.surfaces.admin.failedAppJobs, ['TypeScript — admin']);
  assert.equal(result.surfaces.lms.state, 'quarantined');
  assert.equal(result.surfaces.marketing.state, 'quarantined');
  assert.equal(result.surfaces.store.state, 'quarantined');
  assert.deepEqual(result.sharedFailures.map(f => f.name), ['Lint']);
  assert.deepEqual(result.sharedFailures.map(f => f.blocking), [false]);
});

test('surface judge: a red security-bearing shared check (CI Preflight) blocks EVERY surface', async () => {
  // Owner scrutiny, Dec 30, 2026: CI Preflight carries the dependency
  // security audit and the release security gate contracts. No
  // surface may promote over it — not even the store, which has no
  // app check of its own.
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ preflight: 'failure', gate: 'failure' });
  const result = await inspectSurfaceMainCI({ sha, token, request: fixture({ runs: [failed], jobs }).request });
  assert.equal(result.status, 'judged');
  for (const surface of ['marketing', 'admin', 'lms', 'store']) {
    assert.equal(result.surfaces[surface].state, 'blocked');
    assert.deepEqual(result.surfaces[surface].blockingSharedFailures, ['CI Preflight']);
  }
  assert.deepEqual(result.sharedFailures.map(f => f.blocking), [true]);
  assert.deepEqual(result.failingJobs.find(f => f.name === 'CI Preflight').blocking, true);
});

test('surface judge: a red functional shared check blocks every surface', async () => {
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ functional: 'failure', gate: 'failure' });
  const result = await inspectSurfaceMainCI({ sha, token, request: fixture({ runs: [failed], jobs }).request });
  for (const surface of ['marketing', 'admin', 'lms', 'store']) {
    assert.equal(result.surfaces[surface].state, 'blocked');
    assert.deepEqual(result.surfaces[surface].blockingSharedFailures, ['Functional Tests & Repo Hygiene']);
  }
});

test('surface waiter: RELEASE_SURFACE=lms fails closed when a blocking shared check is red', async () => {
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ preflight: 'failure', gate: 'failure' });
  await assert.rejects(
    requireExactLmsCI({ ...env, RELEASE_SURFACE: 'lms' },
      { request: fixture({ runs: [failed], jobs }).request, attempts: 2, intervalMs: 1, sleep: async () => {} }),
    /LMS_RELEASE_SURFACE_CI_FAILED:123/);
});

test('surface waiter: RELEASE_SURFACE=lms verifies on a run where another app is red', async () => {
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ admin: 'failure', gate: 'failure' });
  const result = await requireExactLmsCI({ ...env, RELEASE_SURFACE: 'lms' },
    { request: fixture({ runs: [failed], jobs }).request, attempts: 2, intervalMs: 1, sleep: async () => {} });
  assert.equal(result.status, 'verified');
  assert.equal(result.surface, 'lms');
  assert.equal(result.surfaceState, 'green');
});

test('surface waiter: RELEASE_SURFACE=lms fails closed when the lms check itself is red', async () => {
  const failed = { ...ci, conclusion: 'failure' };
  const jobs = surfaceJobs({ lms: 'failure', gate: 'failure' });
  await assert.rejects(
    requireExactLmsCI({ ...env, RELEASE_SURFACE: 'lms' },
      { request: fixture({ runs: [failed], jobs }).request, attempts: 2, intervalMs: 1, sleep: async () => {} }),
    /LMS_RELEASE_SURFACE_CI_FAILED:123/);
});

test('the lms deploy workflow gates its own surface only (RELEASE_SURFACE=lms)', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-google-lms-trigger.yml', import.meta.url), 'utf8');
  assert.match(workflow, /RELEASE_SURFACE: 'lms'/);
});

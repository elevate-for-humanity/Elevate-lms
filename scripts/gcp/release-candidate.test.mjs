import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  selectNewestGreenCandidate,
  findNewerGreenCandidate,
  inspectQuarantineAdmission,
  validateQuarantineEntry,
  evaluateQuarantine,
  loadReleaseQuarantine,
} from './release-candidate.mjs';

// Admission + named quarantine (owner rulings, Dec 28, 2026): a build
// whose CI fails ONLY inside a named quarantine entry is admissible
// with the red area recorded and set aside; any failure outside the
// registry fails the SHA closed, exactly as before. Quarantine
// entries must carry an investigation, a fix in motion or a named
// blocker, and a movement timestamp — an aging, unmoving entry is
// itself a defect. Refinement (owner scrutiny, Dec 30, 2026): a
// BLOCKING shared check (security/privacy/functional — CI Preflight,
// Functional Tests, Schema Contract Gate, the database contract
// jobs) can never be registry-covered on any admission path, so the
// covered-area fixture below names an app check, not a shared gate.

const SHA_GREEN = 'a'.repeat(40);
const SHA_RED = 'b'.repeat(40);
const SHA_OLD = 'd'.repeat(40);
const REPO = 'elevate-for-humanity/Elevate-lms';

const ENTRY = {
  id: 'course-builder-worked-example',
  area: 'Course Builder source-teaching — worked-example family (ULTIMATE_SOURCE_WORKED_EXAMPLE_REQUIRED)',
  job: 'TypeScript — lms',
  failureSignature: 'ULTIMATE_SOURCE_WORKED_EXAMPLE_REQUIRED',
  since: '2026-12-28T17:55:43Z',
  provedRedBy: { runId: 52352475201, sha: 'c83bcb53cb87d7759a887ef2d223ba12ea8178ff' },
  investigation: { name: 'Course-builder red disposition', ref: 'gate-train/course-builder-red-disposition-20261228.md' },
  fix: { state: 'in-motion', detail: 'Disposition lane reconciling rule, tests, or fixtures at the root.', lastMovementAt: '2026-12-28T19:57:00Z' },
  maxAgeHoursWithoutMovement: 24,
};

function ciRun(id, sha, conclusion) {
  return {
    id, head_sha: sha, event: 'push', name: 'CI',
    path: '.github/workflows/ci.yml', head_branch: 'main',
    head_repository: { full_name: REPO },
    status: 'completed', conclusion, run_attempt: 1,
  };
}

function makeRequest({ commits, runsBySha, jobsByRun, annotationsByJob }) {
  return async (url) => {
    const respond = (payload) => ({ ok: true, status: 200, json: async () => payload });
    if (url.includes('/commits?sha=main')) return respond(commits.map(sha => ({ sha })));
    const runsMatch = /actions\/workflows\/ci\.yml\/runs\?head_sha=([a-f0-9]{40})/.exec(url);
    if (runsMatch) return respond({ workflow_runs: runsBySha[runsMatch[1]] || [] });
    const jobsMatch = /actions\/runs\/(\d+)\/jobs/.exec(url);
    if (jobsMatch) return respond({ jobs: jobsByRun[Number(jobsMatch[1])] || [] });
    const annMatch = /check-runs\/(\d+)\/annotations/.exec(url);
    if (annMatch) return respond(annotationsByJob[Number(annMatch[1])] || []);
    throw new Error('UNEXPECTED_URL ' + url);
  };
}

const GREEN_JOBS = [{ name: 'CI Required Gate', status: 'completed', conclusion: 'success' }];
const RED_JOBS = [
  { id: 501, name: 'TypeScript — lms', status: 'completed', conclusion: 'failure' },
  { id: 502, name: 'CI Required Gate', status: 'completed', conclusion: 'failure' },
  { id: 503, name: 'Lint', status: 'completed', conclusion: 'success' },
];
const SIGNATURE_ANNOTATIONS = [
  { annotation_level: 'failure', title: '', message: 'Process completed with exit code 1.' },
  { annotation_level: 'failure', title: 'tests/unit/ultimate-draft-materialization.test.ts', message: 'Error: ULTIMATE_SOURCE_WORKED_EXAMPLE_REQUIRED\n at sourceTeaching' },
  { annotation_level: 'failure', title: 'tests/unit/registered-beauty-production.test.ts', message: 'Error: ULTIMATE_SOURCE_WORKED_EXAMPLE_REQUIRED\n at sourceTeaching' },
];

function world({ redAnnotations = SIGNATURE_ANNOTATIONS, redJobs = RED_JOBS } = {}) {
  return makeRequest({
    commits: [SHA_RED, SHA_GREEN],
    runsBySha: {
      [SHA_RED]: [ciRun(9001, SHA_RED, 'failure')],
      [SHA_GREEN]: [ciRun(9002, SHA_GREEN, 'success')],
    },
    jobsByRun: { 9001: redJobs, 9002: GREEN_JOBS },
    annotationsByJob: { 501: redAnnotations },
  });
}

test('a fully green newest commit is selected with no quarantine record', async () => {
  const request = makeRequest({
    commits: [SHA_GREEN, SHA_OLD],
    runsBySha: { [SHA_GREEN]: [ciRun(9002, SHA_GREEN, 'success')], [SHA_OLD]: [ciRun(9003, SHA_OLD, 'success')] },
    jobsByRun: { 9002: GREEN_JOBS, 9003: GREEN_JOBS },
    annotationsByJob: {},
  });
  const candidate = await selectNewestGreenCandidate({ token: 't', request, quarantine: [ENTRY] });
  assert.equal(candidate.sha, SHA_GREEN);
  assert.equal(candidate.quarantine, undefined);
});

test('a commit red ONLY inside a named quarantine is admissible, with the area recorded', async () => {
  const candidate = await selectNewestGreenCandidate({ token: 't', request: world(), quarantine: [ENTRY] });
  assert.equal(candidate.sha, SHA_RED);
  assert.equal(candidate.ciRunId, 9001);
  assert.equal(candidate.quarantine.admitted.length, 1);
  assert.equal(candidate.quarantine.admitted[0].entryId, 'course-builder-worked-example');
  assert.equal(candidate.quarantine.admitted[0].job, 'TypeScript — lms');
});

test('a blocking shared check is never quarantine-admissible, even with a matching registry entry', async () => {
  // Owner scrutiny, Dec 30, 2026: a registry entry naming a
  // security/privacy/functional gate (here: Functional Tests) with
  // the exact failure signature still admits NOTHING — the legacy
  // path refuses coverage for blocking jobs outright.
  const blockingEntry = { ...ENTRY, id: 'functional-gate-entry', job: 'Functional Tests & Repo Hygiene' };
  const request = world({
    redJobs: [
      { id: 501, name: 'Functional Tests & Repo Hygiene', status: 'completed', conclusion: 'failure' },
      { id: 502, name: 'CI Required Gate', status: 'completed', conclusion: 'failure' },
    ],
  });
  assert.equal(await inspectQuarantineAdmission({ runId: 9001, token: 't', request, quarantine: [blockingEntry] }), null);
  const candidate = await selectNewestGreenCandidate({ token: 't', request, quarantine: [blockingEntry] });
  assert.equal(candidate.sha, SHA_GREEN);
  assert.equal(candidate.quarantine, undefined);
});

test('a second, uncovered failure signature inside the same job fails the SHA closed', async () => {
  const request = world({
    redAnnotations: [
      ...SIGNATURE_ANNOTATIONS,
      { annotation_level: 'failure', title: 'tests/unit/other.test.ts', message: 'Error: SOME_OTHER_FAILURE' },
    ],
  });
  const candidate = await selectNewestGreenCandidate({ token: 't', request, quarantine: [ENTRY] });
  assert.equal(candidate.sha, SHA_GREEN);
  assert.equal(candidate.quarantine, undefined);
});

test('a failure in a job the registry does not name fails the SHA closed', async () => {
  const request = world({
    redJobs: [
      { id: 601, name: 'Lint', status: 'completed', conclusion: 'failure' },
      { id: 602, name: 'CI Required Gate', status: 'completed', conclusion: 'failure' },
    ],
  });
  const candidate = await selectNewestGreenCandidate({ token: 't', request, quarantine: [ENTRY] });
  assert.equal(candidate.sha, SHA_GREEN);
});

test('a gate-only failure (no failing area job) is never quarantine-admissible', async () => {
  const request = world({
    redJobs: [{ id: 702, name: 'CI Required Gate', status: 'completed', conclusion: 'failure' }],
  });
  assert.equal(await inspectQuarantineAdmission({ runId: 9001, token: 't', request, quarantine: [ENTRY] }), null);
  const candidate = await selectNewestGreenCandidate({ token: 't', request, quarantine: [ENTRY] });
  assert.equal(candidate.sha, SHA_GREEN);
});

test('an empty registry admits nothing — quarantine is never implicit', async () => {
  const candidate = await selectNewestGreenCandidate({ token: 't', request: world(), quarantine: [] });
  assert.equal(candidate.sha, SHA_GREEN);
});

test('findNewerGreenCandidate treats a quarantine-admissible newer commit as a candidate', async () => {
  const found = await findNewerGreenCandidate({ token: 't', request: world(), sha: SHA_GREEN, quarantine: [ENTRY] });
  assert.equal(found.sha, SHA_RED);
  assert.equal(found.quarantine.admitted[0].entryId, 'course-builder-worked-example');
});

test('validateQuarantineEntry names every missing companion-rule field', () => {
  assert.deepEqual(validateQuarantineEntry(ENTRY), []);
  assert.ok(validateQuarantineEntry({ ...ENTRY, investigation: {} }).includes('RELEASE_QUARANTINE_INVESTIGATION_MISSING'));
  assert.ok(validateQuarantineEntry({ ...ENTRY, provedRedBy: {} }).includes('RELEASE_QUARANTINE_PROOF_MISSING'));
  assert.ok(validateQuarantineEntry({ ...ENTRY, fix: { state: 'blocked' } }).includes('RELEASE_QUARANTINE_BLOCKER_UNNAMED'));
  assert.ok(validateQuarantineEntry({ ...ENTRY, fix: { state: 'in-motion' } }).includes('RELEASE_QUARANTINE_FIX_UNNAMED'));
  assert.deepEqual(
    validateQuarantineEntry({ ...ENTRY, fix: { state: 'blocked', blocker: 'Owner decision on X', lastMovementAt: ENTRY.fix.lastMovementAt } }),
    [],
  );
});

test('evaluateQuarantine surfaces an entry aging without fix movement as a defect', () => {
  const fresh = evaluateQuarantine([ENTRY], new Date('2026-12-28T20:30:00Z'));
  assert.deepEqual(fresh[0].defects, []);
  assert.equal(fresh[0].id, 'course-builder-worked-example');
  const stale = evaluateQuarantine([ENTRY], new Date('2026-12-30T00:00:00Z'));
  assert.ok(stale[0].defects.includes('RELEASE_QUARANTINE_STALE_NO_FIX_MOVEMENT'));
  assert.ok(stale[0].hoursSinceMovement > 24);
});

test('the shipped registry parses, and every entry is a lawful, visible quarantine', () => {
  const entries = loadReleaseQuarantine();
  for (const entry of entries) assert.deepEqual(validateQuarantineEntry(entry), []);
  for (const entry of entries) {
    const health = evaluateQuarantine([entry], new Date(Date.parse(entry.fix.lastMovementAt) + 3600000));
    assert.deepEqual(health[0].defects, []);
  }
});

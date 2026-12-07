import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {certifiedRepairSha} from './repair-certification.mjs';
import {
  planReleaseShaLink, linkVerifiedRepairsToRelease, repairInclusionSha,
  RELEASE_LINK_CORE_ORIGINS,
} from './repair-release-link.mjs';

const RELEASE = 'd'.repeat(40);
const CANDIDATE = 'a'.repeat(40);
const verifiedRow = (overrides = {}) => ({
  id: '22222222-2222-4222-8222-222222222222',
  status: 'verified', release_sha: null, source_job_id: null,
  candidate: {kind: 'planner-checkpoint', branch: {sha: CANDIDATE, name: 'studio/x'}},
  verification: {}, ledger_revision: 0,
  ...overrides,
});
const proof = (overrides = {}) => ({
  releaseSha: RELEASE,
  inclusion: {status: 'ahead'},
  runtimeOrigins: RELEASE_LINK_CORE_ORIGINS.map((origin) => ({origin, verified: true, commit: RELEASE})),
  runtimeVerifiedAt: '2026-12-07T12:00:00.000Z',
  tests: 'passed', deployments: 'passed',
  ...overrides,
});

test('inclusion anchor prefers the candidate branch, then checkpoint head, then PR head', () => {
  assert.equal(repairInclusionSha(verifiedRow()), CANDIDATE);
  assert.equal(repairInclusionSha(verifiedRow({candidate: {kind: 'planner-checkpoint',
    checkpoint: {headSha: 'b'.repeat(40), baseSha: 'c'.repeat(40)}}})), 'b'.repeat(40));
  assert.equal(repairInclusionSha(verifiedRow({candidate: null,
    verification: {pullRequest: {headSha: 'e'.repeat(40)}}})), 'e'.repeat(40));
  assert.equal(repairInclusionSha(verifiedRow({candidate: null})), null);
});

test('an eligible plan stamps column + acceptedReleaseSha together and passes certification', () => {
  const repair = verifiedRow();
  const plan = planReleaseShaLink(repair, proof());
  assert.equal(plan.eligible, true);
  const stamped = {...repair, ...plan.values};
  assert.equal(stamped.release_sha, RELEASE);
  assert.equal(certifiedRepairSha(stamped), RELEASE);
});

test('protected-merge rows require the store origin too', () => {
  const repair = verifiedRow({verification: {protectedMerge: true}});
  const plan = planReleaseShaLink(repair, proof());
  assert.equal(plan.eligible, false);
  assert.equal(plan.reasonCode, 'RUNTIME_ORIGIN_SET_MISMATCH');
  const withStore = proof({runtimeOrigins: [
    ...RELEASE_LINK_CORE_ORIGINS.map((origin) => ({origin, verified: true, commit: RELEASE})),
    {origin: 'https://store.elevateforhumanity.org', verified: true, commit: RELEASE},
  ]});
  assert.equal(planReleaseShaLink(repair, withStore).eligible, true);
});

test('incomplete proof is skipped with a named reason, never partially stamped', () => {
  const repair = verifiedRow();
  assert.equal(planReleaseShaLink(repair, proof({inclusion: {status: 'behind'}})).reasonCode, 'INCLUSION_NOT_PROVEN');
  assert.equal(planReleaseShaLink(repair, proof({inclusion: null})).reasonCode, 'INCLUSION_NOT_PROVEN');
  assert.equal(planReleaseShaLink(verifiedRow({candidate: null}), proof()).reasonCode, 'INCLUSION_ANCHOR_MISSING');
  assert.equal(planReleaseShaLink(repair, proof({tests: 'unknown'})).reasonCode, 'RELEASE_EVIDENCE_INCOMPLETE');
  const badOrigin = proof({runtimeOrigins: RELEASE_LINK_CORE_ORIGINS.map((origin, i) =>
    ({origin, verified: true, commit: i === 0 ? 'f'.repeat(40) : RELEASE}))});
  assert.equal(planReleaseShaLink(repair, badOrigin).reasonCode, 'RUNTIME_ORIGIN_UNVERIFIED');
  assert.equal(planReleaseShaLink(verifiedRow({release_sha: RELEASE}), proof()).reasonCode, 'RELEASE_SHA_ALREADY_SET');
  assert.equal(planReleaseShaLink(verifiedRow({status: 'blocked'}), proof()).reasonCode, 'ROW_NOT_VERIFIED');
});

test('course-linked rows still require their own courseExecution pass', () => {
  const repair = verifiedRow({source_job_id: 'job-1'});
  assert.equal(planReleaseShaLink(repair, proof()).reasonCode, 'COURSE_EXECUTION_EVIDENCE_REQUIRED');
  const passed = verifiedRow({source_job_id: 'job-1', verification: {courseExecution: {state: 'passed'}}});
  assert.equal(planReleaseShaLink(passed, proof()).eligible, true);
});

function fakeDb(store) {
  const chain = (mode, values) => {
    const filters = [];
    const self = {
      eq(k, v) { filters.push((r) => r[k] === v); return self; },
      is(k, v) { filters.push((r) => r[k] === v); return self; },
      select() { return self; },
      async maybeSingle() {
        const target = store.find((r) => filters.every((f) => f(r)));
        if (!target) return {data: null, error: null};
        if (mode === 'update') { Object.assign(target, values); target.ledger_revision++; return {data: {id: target.id}, error: null}; }
        return {data: {...target}, error: null};
      },
    };
    return self;
  };
  return {from() { return {
    update: (values) => chain('update', values),
    select: () => chain('select'),
  }; }};
}

test('code-repair.ts wires the one-action post-deploy link entry point', () => {
  const source = readFileSync(new URL('./code-repair.ts', import.meta.url), 'utf8');
  assert.match(source, /export async function linkVerifiedParisRepairsToRelease\(releaseSha:string\)/);
  assert.match(source, /linkVerifiedRepairsToRelease\(db,rows\?\?\[\],proofForRow\)/);
});

test('the applier links, read-back-certifies, and is idempotent', async () => {
  const store = [verifiedRow(), verifiedRow({id: 'no-anchor', candidate: null})];
  const db = fakeDb(store);
  const first = await linkVerifiedRepairsToRelease(db, store.map((r) => ({...r})), proof());
  assert.equal(first.linked, 1);
  assert.equal(first.skipped.length, 1);
  assert.equal(first.skipped[0].reasonCode, 'INCLUSION_ANCHOR_MISSING');
  assert.equal(store[0].release_sha, RELEASE);
  assert.equal(certifiedRepairSha(store[0]), RELEASE);

  const second = await linkVerifiedRepairsToRelease(db, store.map((r) => ({...r})), proof());
  assert.equal(second.linked, 0);
  assert.equal(second.skipped.length, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {certifiedRepairSha} from './repair-certification.server.mjs';
import {readCourseOutcome} from './course-repair-policy.mjs';
import {
  planReleaseShaLink, linkVerifiedRepairsToRelease, repairInclusionSha,
  RELEASE_LINK_CORE_ORIGINS,
} from './repair-release-link.mjs';

const ID = '22222222-2222-4222-8222-222222222222';
const RELEASE = 'd'.repeat(40);
const CANDIDATE = 'a'.repeat(40);
const verifiedRow = (overrides = {}) => ({
  id: ID,
  status: 'verified', release_sha: null, source_job_id: 'source-1',
  candidate: {kind: 'planner-checkpoint', branch: {sha: CANDIDATE, name: 'studio/x'}},
  verification: {}, ledger_revision: 0,
  ...overrides,
});
const proof = (overrides = {}) => ({
  releaseSha: RELEASE,
  inclusion: {status: 'ahead', baseSha: CANDIDATE, headSha: RELEASE},
  originalOutcome: {kind: 'course-job', repairId: ID, sourceJobId: 'source-1', releaseSha: RELEASE, state: 'passed', executionGeneration: 2},
  courseDeploymentEvidence: {state: 'passed', approvedSha: RELEASE, controllerRunId: 100, jobId: 102},
  webDeploymentEvidence: {state: 'verified', sha: RELEASE, parentRunId: 100, productionJobIds: [1,2,3,4,5],
    components: ['admin','lms','marketing'].map((component, i) => ({component, jobIds: [1,2,3,4].map(n => n + 10 * (i + 1))}))},
  runtimeOrigins: RELEASE_LINK_CORE_ORIGINS.map((origin) => ({origin, verified: true, commit: RELEASE})),
  runtimeVerifiedAt: '2026-12-07T12:00:00.000Z',
  tests: 'passed', ciRunId: 90, ciGateJobId: 91, deployments: 'passed',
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
  const web = proof().webDeploymentEvidence;
  const withStore = proof({webDeploymentEvidence: {...web, components: [...web.components,{component:'store',jobIds:[41,42,43,44]}]},runtimeOrigins: [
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

test('a release, generic tests or a past outcome cannot certify a historical symptom', () => {
  const repair = verifiedRow({verification: {courseExecution: {state: 'passed'}}});
  assert.equal(planReleaseShaLink(verifiedRow({source_job_id: null}), proof()).reasonCode, 'ORIGINAL_OUTCOME_REQUIRED');
  const receipt = proof().originalOutcome;
  for (const outcome of [null, {...receipt, state: 'pending'}, {...receipt, repairId: 'different'},
    {...receipt, sourceJobId: 'other'}, {...receipt, releaseSha: CANDIDATE}, {...receipt, executionGeneration: 1}]) {
    assert.equal(planReleaseShaLink(repair, proof({originalOutcome: outcome})).reasonCode, 'ORIGINAL_OUTCOME_REQUIRED');
  }
});

test('mismatched compare and incomplete controller receipts fail before a write', async () => {
  const db = {from() {throw Error('unexpected update');}};
  const p = proof();
  for (const [override, reason] of [
    [{inclusion: {...p.inclusion, headSha: CANDIDATE}}, 'INCLUSION_NOT_PROVEN'],
    [{inclusion: {...p.inclusion, baseSha: RELEASE}}, 'INCLUSION_NOT_PROVEN'],
    [{webDeploymentEvidence: null}, 'CONTROLLER_EVIDENCE_REQUIRED'],
    [{webDeploymentEvidence: {...p.webDeploymentEvidence, productionJobIds: []}}, 'CONTROLLER_EVIDENCE_INVALID'],
    [{courseDeploymentEvidence: {...p.courseDeploymentEvidence, controllerRunId: 200}}, 'CONTROLLER_EVIDENCE_REQUIRED'],
    [{courseDeploymentEvidence: {...p.courseDeploymentEvidence, jobId: null}}, 'CONTROLLER_EVIDENCE_REQUIRED'],
  ]) {
    const result = await linkVerifiedRepairsToRelease(db, [verifiedRow()], proof(override));
    assert.equal(result.linked, 0);
    assert.equal(result.skipped[0].reasonCode, reason);
  }
  assert.equal(planReleaseShaLink(verifiedRow({ledger_revision: null}), p).reasonCode, 'LEDGER_REVISION_REQUIRED');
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
        if (mode === 'update') { Object.assign(target, values); target.ledger_revision++; return {data: {id: target.id, ledger_revision: target.ledger_revision}, error: null}; }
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

test('code-repair.ts wires the read-only source and controller observations for historical eligibility', () => {
  const source = readFileSync(new URL('./code-repair.ts', import.meta.url), 'utf8');
  assert.match(source, /export async function linkVerifiedParisRepairsToRelease\(releaseSha:string\)/);
  const observer = source.slice(source.indexOf('export async function linkVerifiedParisRepairsToRelease'), source.indexOf('/** Transitions originating'));
  assert.match(observer, /readOriginalJobInventory/);
  assert.match(observer, /readCourseOutcome\(db,repair,releaseSha,source.data,build.data\)/);
  assert.doesNotMatch(observer, /requestCourseWorker|resumeRepairedJob|\.update\(/);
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

test('original learner and publication evidence are read from their exact course and competency', async () => {
  const repair = verifiedRow();
  const source = {id: repair.source_job_id, build_id: 'build', status: 'completed', execution_generation: 2,
    payload: {codeRepairId: repair.id, codeRepairSha: RELEASE, codeRepairSourceGeneration: 1, autopilot: {competencyId: 'comp'}}};
  const build = {id: 'build', course_id: 'course', profile: {canonicalLessonIds: {comp: 'lesson'}}, status: 'published'};
  const tables = {
    course_lessons: [{id: 'lesson', course_id: 'course', status: 'published', is_published: true, video_status: 'complete', video_url: '/video'}],
    ultimate_lesson_builds: [{id: 'built-lesson', build_id: 'build', competency_id: 'comp'}],
    ultimate_lesson_steps: [{lesson_build_id: 'other', step: 'learner_runthrough', state: 'passed'}],
  };
  const db = {from(table) {
    let rows = tables[table];
    const query = {select() {return query;}, eq(key, value) {rows = rows.filter(row => row[key] === value); return query;},
      async maybeSingle() {return {data: rows[0] ?? null, error: null};}};
    return query;
  }};
  assert.equal((await readCourseOutcome(db, repair, RELEASE, source, build)).state, 'pending');
  tables.ultimate_lesson_steps.push({lesson_build_id: 'built-lesson', step: 'learner_runthrough', state: 'passed'});
  assert.equal((await readCourseOutcome(db, repair, RELEASE, source, build)).state, 'passed');
  assert.equal((await readCourseOutcome(db, repair, CANDIDATE, source, build)).state, 'pending');
  tables.course_lessons[0].is_published = false;
  assert.equal((await readCourseOutcome(db, repair, RELEASE, source, build)).state, 'pending');
});

test('failed evidence observation does not prevent independent certification', async () => {
  const failing = verifiedRow({id: 'unavailable'});
  const valid = verifiedRow();
  const store = [failing, valid];
  const result = await linkVerifiedRepairsToRelease(fakeDb(store), store.map(r => ({...r})), async row => {
    if (row.id === failing.id) throw Error('private provider details');
    return proof();
  });
  assert.equal(result.linked, 1);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].reasonCode, 'REPAIR_EVIDENCE_READ_FAILED');
  assert.equal(result.skipped[0].id, failing.id);
  assert.doesNotMatch(JSON.stringify(result), /private provider details/);
  assert.equal(failing.release_sha, null);
  assert.equal(failing.ledger_revision, 0);
  assert.equal(certifiedRepairSha(valid), RELEASE);
});

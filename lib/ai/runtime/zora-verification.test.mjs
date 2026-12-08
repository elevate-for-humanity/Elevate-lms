import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  verifyRepairCandidate,
  verifyProducedOutput,
  zoraCertificationGate,
  zoraSignatureValid,
  zoraTaskFinality,
} from './zora-verification.mjs';

const SECRET = 'zora-test-signing-secret';
const CANDIDATE = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const RELEASE = 'c'.repeat(40);
const NOW = Date.parse('2026-12-07T12:00:00Z');

const GOAL = [
  'Fix the widget defect so queued widgets are inspected instead of re-rendered.',
  '',
  'FIX (bounded):',
  '1. lib/widget/engine.ts: add the inspectWidgetBranch branch at the top of runWidget so a claimed widget that already carries a result is inspected in place.',
  '2. Tests: add regression coverage for the inspection branch.',
].join('\n');

// A diff that addresses both declared parts and both deliverables.
const GOOD_FILES = [
  {
    filename: 'lib/widget/engine.ts', sha: '1'.repeat(40),
    status: 'modified',
    patch: '@@ -10,3 +10,6 @@ export function runWidget(job) {\n context\n+export function inspectWidgetBranch(job) { return job; }\n context',
  },
  {
    filename: 'tests/widget-engine.test.mjs', sha: '2'.repeat(40),
    status: 'added',
    patch: '@@ -0,0 +1,3 @@\n+import test from "node:test";\n+import {inspectWidgetBranch} from "../lib/widget/engine.ts";\n+test("inspection branch", () => { inspectWidgetBranch({}); });',
  },
];

// A diff the producer could claim is done: it changes a source file and
// adds a test, but neither declared part is addressed — the named file is
// untouched and the named symbol never appears.
const LYING_FILES = [
  {
    filename: 'lib/widget/unrelated.ts',
    status: 'modified',
    patch: '@@ -1,2 +1,3 @@\n context\n+export const unrelatedHelper = 1;\n context',
  },
  {
    filename: 'tests/unrelated.test.mjs',
    status: 'added',
    patch: '@@ -0,0 +1,1 @@\n+import test from "node:test";',
  },
];

function verifiedRecord() {
  return verifyRepairCandidate({
    repairId: 'repair-1', goal: GOAL, candidateSha: CANDIDATE, baseSha: BASE,
    files: GOOD_FILES, releaseFiles: GOOD_FILES, acceptedReleaseSha: RELEASE, secret: SECRET, now: NOW,
  });
}

test('(1) certification without a Zora record is refused, fail closed', () => {
  for (const verification of [{}, {tests: 'passed', deployments: 'passed'}, undefined]) {
    const gate = zoraCertificationGate({
      verification, repairId: 'repair-1', candidateSha: CANDIDATE,
      acceptedReleaseSha: RELEASE, secret: SECRET,
    });
    assert.equal(gate.allowed, false);
    assert.equal(gate.code, 'ZORA_VERIFICATION_REQUIRED');
  }
});

test('(2) certification with a Zora verified verdict is allowed', () => {
  const record = verifiedRecord();
  assert.equal(record.verdict, 'verified');
  assert.equal(record.verifier, 'ZORA');
  assert.equal(zoraSignatureValid(record, SECRET), true);
  const gate = zoraCertificationGate({
    verification: {zoraVerification: record}, repairId: 'repair-1',
    candidateSha: CANDIDATE, acceptedReleaseSha: RELEASE, secret: SECRET,
  });
  assert.equal(gate.allowed, true);
});

test('(3) certification with a Zora rejected verdict is refused with her reasons', () => {
  const record = verifyRepairCandidate({
    repairId: 'repair-1', goal: GOAL, candidateSha: CANDIDATE, baseSha: BASE,
    files: LYING_FILES, acceptedReleaseSha: RELEASE, secret: SECRET, now: NOW,
  });
  assert.equal(record.verdict, 'rejected');
  const gate = zoraCertificationGate({
    verification: {zoraVerification: record}, repairId: 'repair-1',
    candidateSha: CANDIDATE, acceptedReleaseSha: RELEASE, secret: SECRET,
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.code, 'ZORA_VERIFICATION_REJECTED');
  assert.ok(gate.reasons.some(reason => reason.includes('GOAL_PART_1_UNADDRESSED')),
    `expected her goal-part reason to surface, got: ${gate.reasons.join(', ')}`);
});

test('(4) Zora rejects a fixture repair whose diff does not address its declared goal parts', () => {
  const record = verifyRepairCandidate({
    repairId: 'repair-2', goal: GOAL, candidateSha: CANDIDATE, baseSha: BASE,
    files: LYING_FILES, acceptedReleaseSha: RELEASE, secret: SECRET, now: NOW,
  });
  assert.equal(record.verdict, 'rejected');
  assert.deepEqual(record.unaddressedParts, [1, 2]);
  assert.ok(record.reasons.includes('GOAL_PART_1_UNADDRESSED'));
  assert.ok(record.reasons.includes('GOAL_PART_2_UNADDRESSED'));
  // The same fixture with the honest diff verifies: the accounting is
  // re-derived from the artifacts, not from who produced them.
  const honest = verifiedRecord();
  assert.deepEqual(honest.unaddressedParts, []);
  assert.equal(honest.deliverablesMissing, false);
});

test('a verdict cannot be forged, retargeted, or replayed onto another release', () => {
  const record = verifiedRecord();
  // Tampered verdict field: signature no longer authenticates.
  const forged = {...record, reasons: []};
  assert.equal(zoraSignatureValid(forged, SECRET), true); // control: untouched copy verifies
  const tampered = {...record, verdict: 'verified', declaredParts: 99};
  assert.equal(zoraSignatureValid(tampered, SECRET), false);
  assert.equal(zoraCertificationGate({
    verification: {zoraVerification: tampered}, repairId: 'repair-1',
    candidateSha: CANDIDATE, acceptedReleaseSha: RELEASE, secret: SECRET,
  }).code, 'ZORA_VERIFICATION_SIGNATURE_INVALID');
  // Bound to the candidate and release it was issued for.
  assert.equal(zoraCertificationGate({
    verification: {zoraVerification: record}, repairId: 'repair-1',
    candidateSha: 'd'.repeat(40), acceptedReleaseSha: RELEASE, secret: SECRET,
  }).code, 'ZORA_VERIFICATION_BINDING_MISMATCH');
  assert.equal(zoraCertificationGate({
    verification: {zoraVerification: record}, repairId: 'repair-1',
    candidateSha: CANDIDATE, acceptedReleaseSha: 'e'.repeat(40), secret: SECRET,
  }).code, 'ZORA_VERIFICATION_BINDING_MISMATCH');
  // No secret at gate time: fail closed, never wave through.
  assert.equal(zoraCertificationGate({
    verification: {zoraVerification: record}, repairId: 'repair-1',
    candidateSha: CANDIDATE, acceptedReleaseSha: RELEASE, secret: undefined,
  }).allowed, false);
  // No secret at issue time: Zora cannot sign, so she cannot verify.
  assert.throws(() => verifyRepairCandidate({
    repairId: 'repair-1', goal: GOAL, candidateSha: CANDIDATE, baseSha: BASE,
    files: GOOD_FILES, acceptedReleaseSha: RELEASE, secret: undefined, now: NOW,
  }), /ZORA_SIGNING_SECRET_REQUIRED/);
});

test('(5) the ai_tasks gate: producer completion is pending until Zora verifies it', () => {
  // A LIZZY row the producer marked completed, with no Zora record, is
  // NOT final — including every pre-Zora historical completion.
  assert.deepEqual(
    zoraTaskFinality({id: 'task-1', status: 'completed', result_json: {ok: true}}, SECRET),
    {final: false, state: 'pending_verification',
     reasons: ['No Zora verification record exists for this task.']},
  );
  // Zora verifies a produced output with a real artifact: now final.
  const verdict = verifyProducedOutput({
    taskId: 'task-1', goal: 'Summarize the enrollment report for the owner.',
    output: {summary: 'Report ready', pages: 3}, secret: SECRET, now: NOW,
  });
  assert.equal(verdict.verdict, 'verified');
  assert.deepEqual(
    zoraTaskFinality({id: 'task-1', command: 'Summarize the enrollment report for the owner.',
      status: 'completed', tool_output: {pages: 3, summary: 'Report ready'},
      result_json: {ok: true, zoraVerification: verdict}}, SECRET),
    {final: true, state: 'final', reasons: []},
  );
  // Empty output is rejected by Zora herself, with the reason recorded.
  const rejected = verifyProducedOutput({
    taskId: 'task-2', goal: 'Summarize the enrollment report for the owner.',
    output: null, secret: SECRET, now: NOW,
  });
  assert.equal(rejected.verdict, 'rejected');
  assert.ok(rejected.reasons.includes('PRODUCED_OUTPUT_MISSING'));
  assert.equal(zoraTaskFinality({id: 'task-2', command: 'Summarize the enrollment report for the owner.', status: 'completed',
    result_json: {zoraVerification: rejected}}, SECRET).state, 'rejected');
  // A goal declaring bounded parts with no file artifact is unverifiable.
  const unverifiable = verifyProducedOutput({
    taskId: 'task-3', goal: GOAL, output: {claimed: 'done'}, secret: SECRET, now: NOW,
  });
  assert.equal(unverifiable.verdict, 'rejected');
  assert.ok(unverifiable.reasons.includes('GOAL_PARTS_UNVERIFIABLE_NO_ARTIFACT'));
});

test('wiring: certifyVerifiedRepair consults the Zora gate before marking verified', () => {
  const source = readFileSync(new URL('./code-repair.ts', import.meta.url), 'utf8');
  const certify = source.slice(source.indexOf('async function certifyVerifiedRepair'),
    source.indexOf('/** Transitions originating in a signed repair run'));
  assert.ok(certify.includes('zoraCertificationGate'), 'certifyVerifiedRepair must consult the Zora gate');
  assert.ok(certify.indexOf('zoraCertificationGate') < certify.indexOf("status:'verified'"),
    'the gate must run before the verified write');
  assert.ok(source.includes('verifyRepairCandidate'), 'the tick must run Zora before certification');
});

test('wiring: the task runner records pending verification for LIZZY completions', () => {
  const source = readFileSync(new URL('../../devstudio/os/task-runner.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('verifyProducedOutput'), 'task runner must run Zora on LIZZY output');
  assert.ok(source.includes('ZORA_VERIFICATION_REJECTED'), 'a rejected LIZZY output must not complete as final');
});

test('a task verdict belongs to the saved artifact and the current goal', () => {
  const goal = 'Prepare the workbook summary';
  const output = { pages: ['attendance', 'certification'] };
  const receipt = verifyProducedOutput({ taskId: 'task', goal, output, secret: SECRET });
  const row = { id: 'task', command: goal, status: 'completed', tool_output: output,
    result_json: { executed: true, zoraVerification: receipt } };
  assert.equal(zoraTaskFinality(row, SECRET).final, true);
  assert.equal(zoraTaskFinality({ ...row, tool_output: { pages: [] } }, SECRET).final, false);
  assert.equal(zoraTaskFinality({ ...row, command: 'Prepare another workbook' }, SECRET).final, false);
});

test('rejection reasons are disclosed only for an authenticated verdict', () => {
  const goal = 'Create a workbook';
  const receipt = verifyProducedOutput({ taskId: 'task', goal, output: null, secret: SECRET });
  const row = { id: 'task', command: goal, status: 'blocked', tool_output: null,
    result_json: { executed: true, zoraVerification: receipt } };
  assert.equal(zoraTaskFinality(row, SECRET).state, 'rejected');
  assert.notEqual(zoraTaskFinality(row, '').state, 'rejected');
  assert.notEqual(zoraTaskFinality(row, 'unrelated-key').state, 'rejected');
});

test('an empty collection is not a produced artifact', () => {
  const r = verifyProducedOutput({ taskId: 'task', goal: 'List the chapters', output: [], secret: SECRET });
  assert.equal(r.verdict, 'rejected');
});

test('a successor release must preserve every candidate file before it can certify the repair', () => {
  const request = {repairId: 'repair', goal: GOAL, baseSha: BASE, candidateSha: CANDIDATE,
    acceptedReleaseSha: RELEASE, files: GOOD_FILES, secret: SECRET};
  assert.equal(verifyRepairCandidate({...request, releaseFiles: GOOD_FILES}).verdict, 'verified');
  for (const releaseFiles of [undefined, GOOD_FILES.slice(1),
    [{...GOOD_FILES[0], sha: '9'.repeat(40)}, GOOD_FILES[1]]]) {
    assert.ok(verifyRepairCandidate({...request, releaseFiles}).reasons.includes('ACCEPTED_RELEASE_REPAIR_CONTENT_UNVERIFIED'));
  }
});

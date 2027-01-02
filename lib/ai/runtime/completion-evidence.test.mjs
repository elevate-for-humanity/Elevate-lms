import test from 'node:test';
import assert from 'node:assert/strict';
import { certifiedRepairSha } from './repair-certification.server.mjs';
import {
  COMPLETION_EVIDENCE_MISSING as M,
  evaluateCompletionEvidence,
  evaluateRepairCompletion,
  isProductionChangeTask,
  linkedRepairId,
} from './completion-evidence.mjs';

const SHA = 'a'.repeat(40); // accepted / merge / production commit
const SRC = 'b'.repeat(40); // candidate source commit
const OTHER = 'c'.repeat(40);

const ORIGINS = [
  'https://admin.elevateforhumanity.org',
  'https://app.elevateforhumanity.org',
  'https://www.elevateforhumanity.org',
].map((origin) => ({ origin, ok: true, commit: SHA, expectedSha: SHA, verified: true }));

function fullItems() {
  return {
    sourceCommitSha: SRC,
    pullRequest: { number: 3210, mergeCommitSha: SHA, via: 'pull-request' },
    ciRun: { runId: 48061261511, sha: SHA, conclusion: 'success' },
    productionCommit: SHA,
    liveVerification: { kind: 'runtime-verification', passed: true },
  };
}

function fullRepair() {
  return {
    snapshot: {
      id: 'repair-1', status: 'verifying', release_sha: SHA, source_job_id: null,
      candidate: { branch: { sha: SRC } },
    },
    verification: {
      tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
      runtimeVerifiedAt: '2026-12-08T01:00:00.000Z', runtimeOrigins: ORIGINS,
      symptom: 'The orientation page loads for a signed-in learner.',
      pullRequest: { number: 3210, headSha: SRC },
      protectedMergeResult: { merged: true, mergeCommitSha: SHA, headSha: SRC, prNumber: 3210 },
      webDeploymentEvidence: {
        sha: SHA, parentRunId: 23, productionJobIds: [1,2,3,4,5],
        components: ['admin','lms','marketing'].map((component,index)=>({
          component, jobIds: [1,2,3,4].map(n=>10*index+n),
        })),
      },
      releaseAcceptance: [
        {workflow:'e2e-desktop-chrome.yml',sha:SHA,runId:24,attempt:1,jobIds:[1,2,3,4,5,6,7,8,9]},
        {workflow:'accessibility-monitor.yml',sha:SHA,runId:25,attempt:1,jobIds:[9]},
      ],
      ciEvidence: { runId: 48061261511, sha: SHA, workflow: 'ci.yml', conclusion: 'success' },
    },
    acceptedSha: SHA,
  };
}

test('completion accepted when all five evidence items are present', () => {
  const result = evaluateCompletionEvidence(fullItems());
  assert.equal(result.complete, true);
  assert.deepEqual(result.missing, []);
  assert.equal(result.evidence.sourceCommitSha, SRC);
  assert.equal(result.evidence.pullRequest.mergeCommitSha, SHA);
  assert.equal(result.evidence.productionCommit, SHA);
});

for (const [slot, code] of Object.entries(M)) {
  test(`completion refused when ${slot} is missing`, () => {
    const items = fullItems();
    items[slot] = null;
    const result = evaluateCompletionEvidence(items);
    assert.equal(result.complete, false);
    assert.deepEqual(result.missing, [code]);
    assert.equal(result.evidence.complete, false);
  });
}

test('completion refused when production serves a different commit than the merge', () => {
  const items = fullItems();
  items.productionCommit = OTHER;
  const result = evaluateCompletionEvidence(items);
  assert.equal(result.complete, false);
  assert.ok(result.missing.includes(M.productionCommit));
});

test('repair evaluation: full protected-merge evidence certifies', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  const result = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(result.complete, true, JSON.stringify(result.missing));
  assert.equal(result.evidence.pullRequest.via, 'pull-request');
  assert.equal(result.evidence.pullRequest.number, 3210);
});

test('repair evaluation: no green CI receipt for the exact commit refuses', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  delete verification.ciEvidence;
  const result = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(result.complete, false);
  assert.deepEqual(result.missing, [M.ciRun]);
});

test('repair evaluation: CI green for a DIFFERENT commit refuses', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  verification.ciEvidence = { ...verification.ciEvidence, sha: OTHER };
  const result = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(result.complete, false);
  assert.ok(result.missing.includes(M.ciRun));
});

test('repair evaluation: production serving another commit refuses', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  verification.runtimeOrigins = ORIGINS.map((probe) => ({ ...probe, commit: OTHER }));
  const result = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(result.complete, false);
  assert.ok(result.missing.includes(M.productionCommit));
});

test('repair evaluation: an unmerged protected-merge receipt proves nothing', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  verification.protectedMergeResult = { merged: false, mergeCommitSha: OTHER };
  snapshot.release_sha = null;
  snapshot.candidate = null;
  const result = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(result.complete, false);
  assert.ok(result.missing.includes(M.sourceCommitSha));
});

test('repair evaluation: release-landed repairs certify on release evidence', () => {
  const snapshot = { id: 'repair-2', status: 'verifying', release_sha: SHA, source_job_id: null, candidate: null };
  const verification = {
    tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
    runtimeVerifiedAt: '2026-12-08T01:00:00.000Z', runtimeOrigins: ORIGINS,
    symptom: 'Independent regression tests and exact production runtime verified.',
    releaseLink: { ciRunId: 48000000001 },
  };
  const result = evaluateRepairCompletion(snapshot, verification, SHA);
  assert.equal(result.complete, true, JSON.stringify(result.missing));
  assert.equal(result.evidence.pullRequest.via, 'release');
  assert.equal(result.evidence.pullRequest.number, null);
  assert.equal(result.evidence.ciRun.via, 'release-link');
});

test('repair evaluation: release path without passed receipts refuses', () => {
  const snapshot = { id: 'repair-2', status: 'verifying', release_sha: SHA, source_job_id: null, candidate: null };
  const verification = {
    tests: 'pending', deployments: 'pending', exactRuntimeSha: false,
    runtimeOrigins: [], symptom: '',
  };
  const result = evaluateRepairCompletion(snapshot, verification, SHA);
  assert.equal(result.complete, false);
  assert.ok(result.missing.includes(M.pullRequest));
  assert.ok(result.missing.includes(M.liveVerification));
});

test('repair evaluation: course repairs require the course-execution outcome', () => {
  const { snapshot, verification, acceptedSha } = fullRepair();
  snapshot.source_job_id = 'job-1';
  const refused = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(refused.complete, false);
  assert.deepEqual(refused.missing, [M.liveVerification]);
  verification.courseExecution = { state: 'passed', reason: 'Course completed.' };
  const accepted = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  assert.equal(accepted.complete, true, JSON.stringify(accepted.missing));
  assert.equal(accepted.evidence.liveVerification.kind, 'course-execution');
});

test('production-change subjects are exactly the repair-linked tasks', () => {
  assert.equal(isProductionChangeTask({ tool_output: { repairId: 'r1' } }), true);
  assert.equal(isProductionChangeTask({ dispatch_recovery: { repair_id: 'r2' } }), true);
  assert.equal(isProductionChangeTask({ tool_name: 'studio.engineering.execute' }), false);
  assert.equal(isProductionChangeTask({ tool_name: 'system.health' }), false);
  assert.equal(isProductionChangeTask(null), false);
  assert.equal(linkedRepairId({ tool_output: { repairId: 'r1' } }), 'r1');
  assert.equal(linkedRepairId({ dispatch_recovery: { repair_id: 'r2' } }), 'r2');
  assert.equal(linkedRepairId({}), null);
});

test('gate evidence carries an integrity checkpoint that seals its items', async () => {
  const { verifyEvidenceCheckpoint } = await import('./completion-evidence.mjs');
  const { evidence } = evaluateCompletionEvidence(fullItems());
  assert.equal(typeof evidence.checkpoint, 'string');
  assert.equal(verifyEvidenceCheckpoint(evidence), true);
  const tampered = { ...evidence, productionCommit: OTHER };
  assert.equal(verifyEvidenceCheckpoint(tampered), false);
  const stripped = { ...evidence };
  delete stripped.checkpoint;
  assert.equal(verifyEvidenceCheckpoint(stripped), false);
});

function sealedRow() {
  const { snapshot, verification, acceptedSha } = fullRepair();
  const { evidence } = evaluateRepairCompletion(snapshot, verification, acceptedSha);
  return {
    ...snapshot, status: 'verified',
    verification: { ...verification, acceptedReleaseSha: acceptedSha, completionEvidence: evidence },
  };
}

test('a JSONB round trip can reorder every nested object without invalidating a real receipt', () => {
  const original = sealedRow();
  assert.equal(certifiedRepairSha(original), SHA);
  const roundTrip = JSON.parse(JSON.stringify(original), (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).reverse());
  });
  assert.equal(certifiedRepairSha(roundTrip), SHA);
  roundTrip.verification.completionEvidence.ciRun.runId++;
  assert.equal(certifiedRepairSha(roundTrip), null);
});

test('a present but empty or malformed checkpoint is never a legacy receipt', () => {
  for (const checkpoint of [null, '', false, 0, [], 'invalid']) {
    const row = sealedRow();
    row.verification.completionEvidence.checkpoint = checkpoint;
    assert.equal(certifiedRepairSha(row), null, JSON.stringify(checkpoint));
  }
});

test('removing a seal or its entire gate cannot downgrade a checked row to legacy', () => {
  const row = sealedRow();
  row.verification.completionCheckedAt = row.verification.completionEvidence.checkedAt;
  delete row.verification.completionEvidence.checkpoint;
  assert.equal(certifiedRepairSha(row), null);
  delete row.verification.completionEvidence;
  assert.equal(certifiedRepairSha(row), null);
  delete row.verification.completionCheckedAt;
  assert.equal(certifiedRepairSha(row), null);
});

test('a seal for another release cannot certify this row even when its digest is intact', () => {
  const row = sealedRow();
  row.release_sha = OTHER;
  row.verification.acceptedReleaseSha = OTHER;
  row.verification.runtimeOrigins = ORIGINS.map(probe => ({ ...probe, commit: OTHER, expectedSha: OTHER }));
  assert.equal(certifiedRepairSha(row), null);
});

test('a separately validated successor keeps the original merge and binds CI to the serving SHA', () => {
  const { snapshot, verification } = fullRepair();
  verification.acceptedReleaseSha = OTHER;
  verification.releaseReconciliation = {
    state: 'validated-newer-target', currentMainSha: OTHER,
    immutableReleaseSha: SHA, independentlyValidated: true,
  };
  verification.runtimeOrigins = ORIGINS.map(probe => ({ ...probe, commit: OTHER, expectedSha: OTHER }));
  verification.ciEvidence.sha = OTHER;
  verification.webDeploymentEvidence.sha = OTHER;
  for (const receipt of verification.releaseAcceptance) receipt.sha = OTHER;
  verification.completionEvidence = evaluateRepairCompletion(snapshot, verification, OTHER).evidence;
  const row = { ...snapshot, status: 'verified', verification };
  assert.equal(certifiedRepairSha(row), OTHER);
  verification.completionEvidence = evaluateCompletionEvidence({
    ...fullItems(), productionCommit: OTHER, ciRun: { ...fullItems().ciRun, sha: OTHER },
    pullRequest: { ...fullItems().pullRequest, mergeCommitSha: OTHER },
  }).evidence;
  assert.equal(certifiedRepairSha(row), null);
});

test('a green CI receipt on a different SHA cannot certify an otherwise matching release', () => {
  const input = fullItems();
  input.ciRun.sha = OTHER;
  const gate = evaluateCompletionEvidence(input);
  assert.equal(gate.complete, false);
  assert.ok(gate.missing.includes(M.ciRun));
});

test('run-produced evidence: a bare success report completes nothing', async () => {
  const { evaluateRunProducedEvidence, RUN_EVIDENCE_MISSING: R } = await import('./completion-evidence.mjs');
  const bare = evaluateRunProducedEvidence({ ok: true, status: 'completed', summary: 'Done.' });
  assert.equal(bare.complete, false);
  assert.ok(bare.missing.includes(R.branchCommit));
  assert.ok(bare.missing.includes(R.changedFiles));
  assert.ok(bare.missing.includes(R.commitReceipt));
  assert.equal(evaluateRunProducedEvidence(null).complete, false);
  assert.equal(evaluateRunProducedEvidence(undefined).complete, false);
});

test('run-produced evidence: branch head must differ from base and be receipted by the run commits', async () => {
  const { evaluateRunProducedEvidence, RUN_EVIDENCE_MISSING: R } = await import('./completion-evidence.mjs');
  const payload = {
    branch: { name: 'studio/abc', sha: SRC }, base_sha: SHA,
    changed_files: ['lib/example.ts', 'tests/unit/example.test.ts'],
    commits: [{ sha: SRC }],
  };
  const ok = evaluateRunProducedEvidence(payload);
  assert.equal(ok.complete, true, JSON.stringify(ok.missing));
  assert.equal(ok.evidence.headCommit, SRC);
  // Head equal to base: no change happened.
  const noChange = evaluateRunProducedEvidence({ ...payload, branch: { name: 'studio/abc', sha: SHA }, commits: [{ sha: SHA }] });
  assert.equal(noChange.complete, false);
  assert.ok(noChange.missing.includes(R.branchCommit));
  // Shortened SHA is not evidence.
  const short = evaluateRunProducedEvidence({ ...payload, branch: { name: 'studio/abc', sha: SRC.slice(0, 7) } });
  assert.equal(short.complete, false);
  // Commits that do not include the branch head are another run's receipts.
  const foreign = evaluateRunProducedEvidence({ ...payload, commits: [{ sha: OTHER }] });
  assert.equal(foreign.complete, false);
  assert.ok(foreign.missing.includes(R.commitReceipt));
  // No changed files: nothing was repaired.
  const empty = evaluateRunProducedEvidence({ ...payload, changed_files: [] });
  assert.equal(empty.complete, false);
  assert.ok(empty.missing.includes(R.changedFiles));
});

test('run evidence rejects missing or malformed base and seals every repository receipt', async () => {
  const {evaluateRunProducedEvidence, verifyEvidenceCheckpoint} = await import('./completion-evidence.mjs');
  const payload = {branch:{name:'studio/abc',sha:SRC},base_sha:SHA,changed_files:['lib/example.ts'],commits:[SRC]};
  for (const base_sha of [undefined, 'bad', SRC]) {
    assert.equal(evaluateRunProducedEvidence({...payload,base_sha}).complete,false);
  }
  const {evidence} = evaluateRunProducedEvidence(payload);
  assert.equal(verifyEvidenceCheckpoint(evidence),true);
  for (const patch of [{branch:{name:'studio/other',sha:SRC}}, {baseSha:OTHER}, {changedFiles:['lib/other.ts']}, {headCommit:OTHER}, {commitShas:[OTHER]}]) {
    assert.equal(verifyEvidenceCheckpoint({...evidence,...patch}),false);
  }
});

test('green CI and live probes cannot substitute for successor validation', () => {
  const { snapshot, verification } = fullRepair();
  verification.runtimeOrigins = ORIGINS.map(p => ({ ...p, commit: OTHER, expectedSha: OTHER }));
  verification.ciEvidence.sha = OTHER;
  for (const receipt of [undefined, { state: 'validated-newer-target', currentMainSha: OTHER,
    immutableReleaseSha: SRC, independentlyValidated: true }]) {
    verification.releaseReconciliation = receipt;
    const result = evaluateRepairCompletion(snapshot, verification, OTHER);
    assert.equal(result.complete, false);
    assert.ok(result.missing.includes(M.productionCommit));
  }
});

test('a release link cannot relabel the original CI run for a successor or override failing CI', () => {
  const { snapshot, verification } = fullRepair();
  verification.releaseLink = { ciRunId: 12 };
  verification.ciEvidence.conclusion = 'failure';
  assert.ok(evaluateRepairCompletion(snapshot, verification, SHA).missing.includes(M.ciRun));
  delete verification.ciEvidence;
  verification.runtimeOrigins = ORIGINS.map(p => ({ ...p, commit: OTHER, expectedSha: OTHER }));
  verification.releaseReconciliation = { state: 'validated-newer-target', currentMainSha: OTHER,
    immutableReleaseSha: SHA, independentlyValidated: true };
  assert.ok(evaluateRepairCompletion(snapshot, verification, OTHER).missing.includes(M.ciRun));
});

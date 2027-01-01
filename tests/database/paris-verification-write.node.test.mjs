import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { evaluateRepairCompletion } from '../../lib/ai/runtime/completion-evidence.mjs';
import { buildVerifiedWrite, resolveCertificationReleaseSha } from '../../lib/ai/runtime/repair-certification-write.mjs';

/**
 * Item 8 harness (Dec 28, 2026): drive a repair in 'verifying' through
 * the certification write machinery against an in-memory ledger and
 * prove the two writes that never landed in production now land —
 * release_sha (resolved from the repair's deploy-claim governance
 * event) and verification.completionEvidence.complete=true (computed
 * by the real completion-evidence gate from the evidence elements) —
 * and that removing one evidence element refuses the write.
 */

const SHA = 'a'.repeat(40); // merge / accepted / production commit
const SRC = 'b'.repeat(40); // candidate branch head
const REPAIR = '00000000-0000-4000-8000-0000000000aa';

const ORIGINS = [
  'https://admin.elevateforhumanity.org',
  'https://app.elevateforhumanity.org',
  'https://www.elevateforhumanity.org',
].map((origin) => ({ origin, verified: true, commit: SHA }));

function fullVerification() {
  return {
    protectedMergeResult: { merged: true, mergeCommitSha: SHA, headSha: SRC, prNumber: 3210 },
    pullRequest: { number: 3210, headSha: SRC },
    tests: 'passed',
    deployments: 'passed',
    ciEvidence: { runId: 48061261511, sha: SHA, conclusion: 'success' },
    exactRuntimeSha: true,
    runtimeOrigins: ORIGINS.map((o) => ({ ...o })),
    runtimeVerifiedAt: '2026-12-28T12:00:00.000Z',
    symptom: 'Independent regression tests and exact production runtime verified.',
  };
}

const DEPLOY_CLAIM_EVENTS = [
  { event: 'test-gate-result', payload: { passed: true } },
  { event: 'deploy-claimed', payload: { releaseSha: SHA, claimedAt: '2026-12-28T11:00:00.000Z' } },
];

async function setupRow(db, verification) {
  await db.exec(`
    create table public.paris_code_repairs (
      id uuid primary key, status text not null, release_sha text,
      verification jsonb, candidate jsonb, source_job_id uuid,
      ledger_revision integer not null default 0, updated_at timestamptz not null default now()
    );`);
  await db.query(
    `insert into public.paris_code_repairs (id,status,release_sha,verification,candidate,ledger_revision)
     values ($1,'verifying',null,$2::jsonb,$3::jsonb,7)`,
    [REPAIR, JSON.stringify(verification), JSON.stringify({ branch: { sha: SRC } })],
  );
}

async function readRow(db) {
  const { rows } = await db.query(
    `select status, release_sha, verification->'completionEvidence'->>'complete' as complete,
            verification->>'acceptedReleaseSha' as accepted
     from public.paris_code_repairs where id=$1`, [REPAIR]);
  return rows[0];
}

test('verified write lands release_sha (from the deploy claim) and completionEvidence.complete=true', async () => {
  const db = new PGlite();
  try {
    const verification = { ...fullVerification(), acceptedReleaseSha: SHA };
    await setupRow(db, verification);
    const snapshot = { id: REPAIR, status: 'verifying', release_sha: null, candidate: { branch: { sha: SRC } }, source_job_id: null, ledger_revision: 7 };

    const gate = evaluateRepairCompletion(snapshot, verification, SHA);
    assert.equal(gate.complete, true, `gate must pass on full evidence, missing: ${gate.missing}`);

    const resolution = resolveCertificationReleaseSha({ snapshot, verification, events: DEPLOY_CLAIM_EVENTS });
    assert.deepEqual(resolution, { releaseSha: SHA, source: 'deploy-claim' });

    const write = buildVerifiedWrite({ snapshot, verification, gate, releaseSha: resolution.releaseSha });
    assert.equal(write.ok, true);
    assert.equal(write.values.release_sha, SHA);
    assert.equal(write.values.verification.completionEvidence.complete, true);

    // Apply exactly the built values, CAS-guarded like update() in code-repair.ts.
    const { rows } = await db.query(
      `update public.paris_code_repairs set status=$2, release_sha=$3, verification=$4::jsonb, ledger_revision=ledger_revision+1
       where id=$1 and status='verifying' and ledger_revision=7 returning id`,
      [REPAIR, write.values.status, write.values.release_sha, JSON.stringify(write.values.verification)]);
    assert.equal(rows.length, 1);

    const row = await readRow(db);
    assert.equal(row.status, 'verified');
    assert.equal(row.release_sha, SHA);
    assert.equal(row.complete, 'true');
    assert.equal(row.accepted, SHA);
  } finally { await db.close(); }
});

test('negative: one missing evidence element -> gate incomplete -> no verified write, row unchanged', async () => {
  const db = new PGlite();
  try {
    const verification = { ...fullVerification(), acceptedReleaseSha: SHA };
    verification.runtimeOrigins = ORIGINS.slice(0, 2).map((o) => ({ ...o })); // production-commit evidence element missing
    await setupRow(db, verification);
    const snapshot = { id: REPAIR, status: 'verifying', release_sha: null, candidate: { branch: { sha: SRC } }, source_job_id: null, ledger_revision: 7 };

    const gate = evaluateRepairCompletion(snapshot, verification, SHA);
    assert.equal(gate.complete, false);
    assert.ok(gate.missing.includes('PRODUCTION_COMMIT_MATCH'), `missing: ${gate.missing}`);

    const resolution = resolveCertificationReleaseSha({ snapshot, verification, events: DEPLOY_CLAIM_EVENTS });
    const write = buildVerifiedWrite({ snapshot, verification, gate, releaseSha: resolution.releaseSha });
    assert.equal(write.ok, false);
    assert.equal(write.reason, 'COMPLETION_EVIDENCE_INCOMPLETE');

    const row = await readRow(db);
    assert.equal(row.status, 'verifying');
    assert.equal(row.release_sha, null);
    assert.equal(row.complete, null);
  } finally { await db.close(); }
});

test('negative: no deploy claim and no column SHA -> release SHA unresolved, write refused', async () => {
  const verification = { ...fullVerification(), acceptedReleaseSha: SHA };
  const snapshot = { id: REPAIR, status: 'verifying', release_sha: null, candidate: { branch: { sha: SRC } }, source_job_id: null, ledger_revision: 7 };
  const gate = evaluateRepairCompletion(snapshot, verification, SHA);
  assert.equal(gate.complete, true);
  const resolution = resolveCertificationReleaseSha({ snapshot, verification, events: [] });
  assert.equal(resolution.releaseSha, null);
  assert.equal(resolution.reason, 'RELEASE_SHA_UNRESOLVED_NO_DEPLOY_CLAIM');
  const write = buildVerifiedWrite({ snapshot, verification, gate, releaseSha: resolution.releaseSha });
  assert.equal(write.ok, false);
  assert.equal(write.reason, 'RELEASE_SHA_UNRESOLVED');
});

test('deploy claim that disagrees with the protected merge receipt is refused', async () => {
  const verification = fullVerification();
  const snapshot = { release_sha: null };
  const resolution = resolveCertificationReleaseSha({
    snapshot, verification,
    events: [{ event: 'deploy-claimed', payload: { releaseSha: 'c'.repeat(40) } }],
  });
  assert.equal(resolution.releaseSha, null);
  assert.equal(resolution.reason, 'DEPLOY_CLAIM_SHA_MISMATCH');
});

test('an existing release_sha column is never overwritten', async () => {
  const verification = { ...fullVerification(), acceptedReleaseSha: SHA };
  const snapshot = { id: REPAIR, status: 'verifying', release_sha: SHA, candidate: { branch: { sha: SRC } }, source_job_id: null, ledger_revision: 7 };
  const gate = evaluateRepairCompletion(snapshot, verification, SHA);
  const resolution = resolveCertificationReleaseSha({ snapshot, verification, events: [] });
  assert.deepEqual(resolution, { releaseSha: SHA, source: 'column' });
  const write = buildVerifiedWrite({ snapshot, verification, gate, releaseSha: resolution.releaseSha });
  assert.equal(write.ok, true);
  assert.equal('release_sha' in write.values, false);
});

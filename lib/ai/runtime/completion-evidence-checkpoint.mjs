/**
 * Completion-evidence integrity checkpoint — SERVER-ONLY.
 *
 * This module is the one place the SHA-256 checkpoint over a gate
 * record's canonical evidence items is computed and verified, and it
 * is deliberately the only module in the certification chain that
 * imports node:crypto. It must never be imported from a client
 * component or from any module a client component imports: webpack
 * cannot bundle node:crypto for the browser (UnhandledSchemeError),
 * which is exactly the admin build break that split this module out
 * of completion-evidence.mjs (2026-12-10).
 *
 * The guarantee this carries (2026-12-10): every evaluated gate record
 * carries a checkpoint over its evidence items, and the digest is
 * recomputed wherever a record is READ as certified on the server
 * (repair-certification.server.mjs), so a record whose evidence was
 * edited after evaluation cannot pass verification with the old digest.
 * The digest detects changes to the evidence. The source receipts and
 * identity of the accepted release are checked separately.
 *
 * Zora's verdict is NOT an input here either — see
 * completion-evidence.mjs for the NO-BOTTLENECK rule.
 */
import { createHash } from 'node:crypto';

// paris_code_repairs.verification is JSONB. A readback may reorder keys
// at any depth, including inside the PR, CI and live verification objects.
// Preserve array order and scalar types, sorting only object keys.
function orderedObject(_key, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

function canonicalEvidence(evidence) {
  if (evidence?.evidenceVersion === 'run-v1') {
    return JSON.stringify({
      evidenceVersion: 'run-v1',
      complete: evidence.complete === true,
      branch: evidence.branch ?? null,
      baseSha: evidence.baseSha ?? null,
      changedFiles: evidence.changedFiles ?? [],
      headCommit: evidence.headCommit ?? null,
      commitShas: evidence.commitShas ?? [],
    }, orderedObject);
  }
  return JSON.stringify({
    complete: evidence?.complete === true,
    sourceCommitSha: evidence?.sourceCommitSha ?? null,
    pullRequest: evidence?.pullRequest ?? null,
    ciRun: evidence?.ciRun ?? null,
    productionCommit: evidence?.productionCommit ?? null,
    liveVerification: evidence?.liveVerification ?? null,
  }, orderedObject);
}

export function evidenceCheckpoint(evidence) {
  return createHash('sha256').update(canonicalEvidence(evidence)).digest('hex');
}

export function verifyEvidenceCheckpoint(evidence) {
  if (!evidence || typeof evidence.checkpoint !== 'string') return false;
  return evidence.checkpoint === evidenceCheckpoint(evidence);
}

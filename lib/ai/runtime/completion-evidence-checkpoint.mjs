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
 * edited after evaluation — by a buggy writer, a manual patch, or a
 * replayed stale payload — cannot read as complete: the checkpoint no
 * longer matches the items it claims to seal. Records evaluated
 * before checkpoints existed carry no checkpoint and keep their prior
 * semantics; a present-but-invalid checkpoint is a hard refusal
 * (verifyEvidenceCheckpoint returns false for a missing checkpoint;
 * callers decide presence separately).
 *
 * Zora's verdict is NOT an input here either — see
 * completion-evidence.mjs for the NO-BOTTLENECK rule.
 */
import { createHash } from 'node:crypto';

function canonicalEvidence(evidence) {
  return JSON.stringify({
    complete: evidence?.complete === true,
    sourceCommitSha: evidence?.sourceCommitSha ?? null,
    pullRequest: evidence?.pullRequest ?? null,
    ciRun: evidence?.ciRun ?? null,
    productionCommit: evidence?.productionCommit ?? null,
    liveVerification: evidence?.liveVerification ?? null,
  });
}

export function evidenceCheckpoint(evidence) {
  return createHash('sha256').update(canonicalEvidence(evidence)).digest('hex');
}

export function verifyEvidenceCheckpoint(evidence) {
  if (!evidence || typeof evidence.checkpoint !== 'string') return false;
  return evidence.checkpoint === evidenceCheckpoint(evidence);
}

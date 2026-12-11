/**
 * Certified-repair reader for SERVER code — the full guarantee.
 *
 * Every server-side certified read goes through this module: the
 * repair tick's certification and incident reconciliation
 * (code-repair.ts), the Dev Studio task runner, the workflow-repair
 * approval path, the supervision route's certified counts, the repair
 * dashboard, the release link, and the ledger deletion guard.
 *
 * It applies the integrity checkpoint FIRST (2026-12-10): a gate
 * record that carries a checkpoint must still seal its own evidence
 * items. A record edited after evaluation — by a buggy writer, a
 * manual patch, or a replayed stale payload — fails the recomputation
 * and cannot read as certified, exactly as the monolithic reader did
 * before the split. Legacy rows with no completion gate retain the
 * existing core checks. A gated row must retain its complete receipt
 * and the sealed merge and serving commits must still match this row.
 *
 * This module imports completion-evidence-checkpoint.mjs and
 * therefore node:crypto: never import it from a client component.
 */
import { certifiedRepairSha as certifiedRepairShaCore } from './repair-certification.mjs';
import { verifyEvidenceCheckpoint } from './completion-evidence-checkpoint.mjs';

export function certifiedRepairSha(row) {
  const verification = row?.verification;
  if (verification && (Object.hasOwn(verification, 'completionEvidence') ||
      Object.hasOwn(verification, 'completionCheckedAt'))) {
    const evidence = verification.completionEvidence;
    if (!verifyEvidenceCheckpoint(evidence) || evidence.complete !== true ||
        evidence.pullRequest?.mergeCommitSha !== row.release_sha ||
        evidence.productionCommit !== verification.acceptedReleaseSha ||
        evidence.ciRun?.sha !== verification.acceptedReleaseSha ||
        evidence.ciRun?.conclusion !== 'success' || evidence.liveVerification?.passed !== true) return null;
  }
  return certifiedRepairShaCore(row);
}

export function hasCertifiedRepair(row) {
  return certifiedRepairSha(row) !== null;
}

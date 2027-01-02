/**
 * The verified-write builder for PARIS repairs (Item 8, Dec 28, 2026).
 *
 * The missing writes this closes, traced in code-repair.ts:
 *  1. `certifyVerifiedRepair` — the only path that sets
 *     status='verified' — never wrote the `release_sha` column. It
 *     wrote `verification.acceptedReleaseSha` and then read-back-
 *     checked `certifiedRepairSha(row) === acceptedSha`, and
 *     certifiedRepairSha returns null unless the row's release_sha
 *     column is ALREADY a full SHA. Certification therefore only ever
 *     succeeded for rows that had passed through the monitor's
 *     validating -> deploying transition (the column's only writer)
 *     in an earlier tick with the row reloaded since. Any repair
 *     reaching certification without that exact history — an
 *     in-process run, a reconciled successor, a row whose deploying
 *     write landed in the same tick's stale snapshot — threw
 *     PARIS_ACCEPTED_SHA_EVIDENCE_REQUIRED at the pre-check, after the
 *     completion gate had already passed.
 *  2. `verification.completionEvidence` was set on the in-memory
 *     verification object, but because the write in (1) threw before
 *     `update(..., {status:'verified', verification})` ran, the
 *     evaluated evidence (including completionEvidence.complete) never
 *     landed on any row that took the failing path.
 *
 * The fix reconciles with the record that already exists — the
 * per-repair deploy claim in paris_repair_events
 * (claimRepairDeployment, repair-governance.ts): the release SHA a
 * repair certifies under is the SHA its ONE deployment was claimed
 * with. No parallel record is created; the claim event is read, the
 * SHA is cross-checked against the protected merge receipt, and only
 * then written to the column as part of the verified write itself.
 *
 * Nothing here asserts evidence: buildVerifiedWrite refuses unless
 * the caller's evaluated gate (completion-evidence.mjs) is complete,
 * and it copies the gate's own evaluated evidence record — complete
 * is computed from the five evidence elements, never hard-coded.
 */

const fullSha = /^[a-f0-9]{40}$/;

/** The release SHA recorded by this repair's deploy claim, if any. */
export function deployClaimedReleaseSha(events) {
  const claim = (events ?? []).find((event) => event?.event === 'deploy-claimed');
  const sha = claim?.payload?.releaseSha;
  return typeof sha === 'string' && fullSha.test(sha) ? sha : null;
}

/**
 * Resolve the release_sha the verified write must carry.
 * Order: the column itself (never overwritten) -> the deploy-claim
 * event, cross-checked against the protected merge receipt when one
 * is present. Returns {releaseSha, source} or {releaseSha: null,
 * reason} naming exactly why no SHA can be written.
 */
export function resolveCertificationReleaseSha({ snapshot, verification, events } = {}) {
  if (typeof snapshot?.release_sha === 'string' && fullSha.test(snapshot.release_sha)) {
    return { releaseSha: snapshot.release_sha, source: 'column' };
  }
  const claimed = deployClaimedReleaseSha(events);
  if (!claimed) return { releaseSha: null, source: null, reason: 'RELEASE_SHA_UNRESOLVED_NO_DEPLOY_CLAIM' };
  const mergeSha = verification?.protectedMergeResult?.mergeCommitSha;
  if (typeof mergeSha === 'string' && fullSha.test(mergeSha) && mergeSha !== claimed) {
    return { releaseSha: null, source: null, reason: 'DEPLOY_CLAIM_SHA_MISMATCH' };
  }
  return { releaseSha: claimed, source: 'deploy-claim' };
}

/**
 * Build the one verified write. Refuses ({ok:false}) unless the
 * evaluated completion gate is complete AND a release SHA resolved;
 * the refusal names the missing piece instead of writing a partial
 * verified row. On success, `values` is the exact update payload:
 * status verified, the gate's evaluated completionEvidence (with its
 * checkpoint), completionBlocked cleared, and release_sha when the
 * column does not already carry it.
 */
export function buildVerifiedWrite({ snapshot, verification, gate, releaseSha } = {}) {
  if (!gate || gate.complete !== true || !gate.evidence || gate.evidence.complete !== true) {
    return { ok: false, reason: 'COMPLETION_EVIDENCE_INCOMPLETE', missing: gate?.missing ?? ['COMPLETION_EVIDENCE'] };
  }
  if (typeof releaseSha !== 'string' || !fullSha.test(releaseSha)) {
    return { ok: false, reason: 'RELEASE_SHA_UNRESOLVED', missing: ['RELEASE_SHA'] };
  }
  const values = {
    status: 'verified',
    verification: {
      ...(verification ?? {}),
      completionEvidence: gate.evidence,
      completionBlocked: [],
      completionCheckedAt: gate.evidence.checkedAt,
    },
  };
  if (snapshot?.release_sha !== releaseSha) values.release_sha = releaseSha;
  return { ok: true, values };
}

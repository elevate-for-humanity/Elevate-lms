import {certifiedRepairSha} from './repair-certification.server.mjs';

/**
 * Release-SHA linking for verified PARIS repairs.
 *
 * Why 0 of 102 verified repairs carry a release_sha (root cause, proven
 * from code + git history):
 *
 *  1. The `release_sha` COLUMN is written in exactly one place in the
 *     current code: the monitor tick's validating -> deploying transition
 *     (lib/ai/runtime/code-repair.ts, `update(repair, {status:'deploying',
 *     release_sha: sha, ...})`), where `sha` is the protected merge's
 *     merge-commit SHA proven by infrastructureMergeEvidence.
 *  2. `certifyVerifiedRepair` — the only path that sets status='verified'
 *     in the current code — never writes the column. It writes
 *     `verification.acceptedReleaseSha` and then READ-BACK-CHECKS that
 *     `certifiedRepairSha(row) === acceptedSha`, and certifiedRepairSha
 *     returns null unless the row's `release_sha` column is already a
 *     full SHA (equal to accepted, or reconciled from it). Certification
 *     therefore only ever succeeds for rows that already passed through
 *     the deploying transition in (1).
 *  3. The certification path is new: certifyVerifiedRepair /
 *     repair-certification.mjs were introduced Dec 1–4 2026
 *     (cb221a665d, 0a2aeebbd9). The 102 verified rows in production date
 *     Oct 22 – Nov 23 2026 (live baseline §6) — every one of them was
 *     marked verified by the predecessor flow, which set status='verified'
 *     without writing release_sha and without the acceptedReleaseSha /
 *     tests / deployments / exact-runtime evidence certifiedRepairSha
 *     now demands.
 *  4. No backfill or linking mechanism existed anywhere: nothing in the
 *     repo maps an already-verified row to the release that later serves
 *     its change. Hence 0 of 102, permanently, until this link is run.
 *
 * A historical label needs its own source outcome, verified on the exact
 * release, plus the protected controller and production runtime receipts.
 * Unsupported repair families remain unlinked for individual reconciliation.
 */

export const RELEASE_LINK_VERSION = 'paris-release-link-v2';
const SHA = /^[a-f0-9]{40}$/;
export const RELEASE_LINK_CORE_ORIGINS = Object.freeze([
  'https://admin.elevateforhumanity.org',
  'https://app.elevateforhumanity.org',
  'https://www.elevateforhumanity.org',
]);
export const RELEASE_LINK_STORE_ORIGIN = 'https://store.elevateforhumanity.org';

export function requiredReleaseLinkOrigins(repair) {
  return repair?.verification?.protectedMerge
    ? [...RELEASE_LINK_CORE_ORIGINS, RELEASE_LINK_STORE_ORIGIN]
    : [...RELEASE_LINK_CORE_ORIGINS];
}

/** The repair's own inclusion anchor: the candidate branch head that was
 * merged, or (for course repairs) the recorded PR head. Without one there
 * is nothing to prove inclusion against. */
export function repairInclusionSha(repair) {
  const candidate = repair?.candidate?.branch?.sha;
  if (SHA.test(candidate ?? '')) return candidate;
  const checkpoint = repair?.candidate?.checkpoint?.headSha;
  if (SHA.test(checkpoint ?? '') && checkpoint !== repair?.candidate?.checkpoint?.baseSha) return checkpoint;
  const prHead = repair?.verification?.pullRequest?.headSha;
  if (SHA.test(prHead ?? '')) return prHead;
  return null;
}

/**
 * Pure eligibility plan for one row.
 * `proof` = {
 *   releaseSha,                       // the deployed release being linked
 *   inclusion: {status} | null,       // GitHub compare inclusionSha...releaseSha
 *   runtimeOrigins,                   // verifyParisRuntimeOrigins origins array
 *   runtimeVerifiedAt,                // ISO string of the probe
 *   tests: 'passed', deployments: 'passed',
 *   webDeploymentEvidence?, courseDeploymentEvidence?,
 * }
 * Returns {eligible:true, values} or {eligible:false, reasonCode, reason}.
 */
export function planReleaseShaLink(repair, proof) {
  const fail = (reasonCode, reason) => ({eligible: false, reasonCode, reason});
  if (!repair || repair.status !== 'verified') return fail('ROW_NOT_VERIFIED', 'Only verified rows are linked.');
  if (repair.release_sha) return fail('RELEASE_SHA_ALREADY_SET', 'Row already carries a release_sha; linking never overwrites an existing release receipt.');
  if (!SHA.test(proof?.releaseSha ?? '')) return fail('RELEASE_SHA_INVALID', 'The deployed release SHA must be a full 40-char SHA.');
  if (!repair.source_job_id || proof.reasonCode === 'ORIGINAL_OUTCOME_REQUIRED') {
    return fail('ORIGINAL_OUTCOME_REQUIRED', 'This repair needs individual acceptance of its original symptom.');
  }
  if (proof.reasonCode === 'CONTROLLER_EVIDENCE_REQUIRED') {
    return fail('CONTROLLER_EVIDENCE_REQUIRED', 'The approved release controller has no completed deployment receipt.');
  }
  const inclusionSha = repairInclusionSha(repair);
  if (!inclusionSha) return fail('INCLUSION_ANCHOR_MISSING',
    'The row records no candidate branch SHA, checkpoint head or PR head, so there is no anchor to prove its change is inside the deployed release. Manual review: identify the merge that carried this repair, then link with that evidence recorded.');
  if (proof.inclusion?.baseSha !== inclusionSha || proof.inclusion?.headSha !== proof.releaseSha ||
      !['ahead', 'identical'].includes(proof.inclusion.status)) {
    return fail('INCLUSION_NOT_PROVEN',
      `GitHub compare ${inclusionSha}...${proof.releaseSha} did not prove inclusion (status: ${proof.inclusion?.status ?? 'not supplied'}). 'ahead'/'identical' prove the anchor is contained in the release; 'behind'/'diverged' do not.`);
  }
  if (proof.tests !== 'passed' || proof.deployments !== 'passed' || !Number.isSafeInteger(proof.ciRunId) ||
      proof.ciRunId < 1 || !Number.isSafeInteger(proof.ciGateJobId) || proof.ciGateJobId < 1) {
    return fail('RELEASE_EVIDENCE_INCOMPLETE', 'The deployed release must carry tests=passed and deployments=passed receipts for its own CI/deployment evidence.');
  }
  if (!Number.isFinite(Date.parse(proof.runtimeVerifiedAt ?? ''))) {
    return fail('RUNTIME_EVIDENCE_MISSING', 'A runtime probe timestamp is required.');
  }
  const required = requiredReleaseLinkOrigins(repair);
  const origins = Array.isArray(proof.runtimeOrigins) ? proof.runtimeOrigins : [];
  if (origins.length !== required.length) {
    return fail('RUNTIME_ORIGIN_SET_MISMATCH',
      `Runtime evidence must cover exactly the ${required.length} required origins (certifiedRepairSha rejects any other set size).`);
  }
  for (const url of required) {
    const probes = origins.filter((probe) => probe?.origin === url);
    if (probes.length !== 1 || probes[0].verified !== true || probes[0].commit !== proof.releaseSha) {
      return fail('RUNTIME_ORIGIN_UNVERIFIED', `Origin ${url} is not proven serving exactly the deployed release SHA.`);
    }
  }
  const outcome = proof.originalOutcome;
  if (!repair.id || !repair.source_job_id || outcome?.kind !== 'course-job' ||
      outcome.repairId !== repair.id || outcome.sourceJobId !== repair.source_job_id ||
      outcome.releaseSha !== proof.releaseSha || outcome.state !== 'passed' ||
      !Number.isSafeInteger(outcome.executionGeneration) || outcome.executionGeneration < 2) {
    return fail('ORIGINAL_OUTCOME_REQUIRED', 'Require fresh acceptance of this repair’s original source on the target release.');
  }
  const web = proof.webDeploymentEvidence;
  const course = proof.courseDeploymentEvidence;
  if (web?.state !== 'verified' || web.sha !== proof.releaseSha || course?.state !== 'passed' ||
      course.approvedSha !== proof.releaseSha || course.controllerRunId !== web.parentRunId ||
      !Number.isSafeInteger(course.jobId) || course.jobId < 1) {
    return fail('CONTROLLER_EVIDENCE_REQUIRED', 'Require completed original web and worker jobs from the approved release controller.');
  }
  if (!Number.isSafeInteger(repair.ledger_revision) || repair.ledger_revision < 0) {
    return fail('LEDGER_REVISION_REQUIRED', 'The original revision is required for a guarded ledger update.');
  }
  const verification = {
    ...(repair.verification ?? {}),
    acceptedReleaseSha: proof.releaseSha,
    tests: 'passed',
    deployments: 'passed',
    exactRuntimeSha: true,
    runtimeOrigins: origins,
    runtimeVerifiedAt: proof.runtimeVerifiedAt,
    webDeploymentEvidence: web, courseDeploymentEvidence: course, courseExecution: outcome,
    releaseLink: {
      version: RELEASE_LINK_VERSION,
      basis: 'post-deploy-link',
      inclusionSha,
      ciRunId: proof.ciRunId, ciGateJobId: proof.ciGateJobId,
      inclusionCompareStatus: proof.inclusion.status,
      linkedAt: proof.runtimeVerifiedAt,
    },
  };
  if (certifiedRepairSha({...repair, release_sha: proof.releaseSha, verification}) !== proof.releaseSha) {
    return fail('CONTROLLER_EVIDENCE_INVALID', 'The deployment receipts failed certification before the proposed write.');
  }
  return {eligible: true, inclusionSha,
    values: {release_sha: proof.releaseSha, verification}};
}

/**
 * Apply the link to every eligible row. CAS on (id, status='verified',
 * release_sha IS NULL, ledger_revision when present); each successful
 * write is read back and must satisfy certifiedRepairSha(row) ===
 * releaseSha, mirroring certifyVerifiedRepair's read-back. Ineligible
 * and stale rows are reported, never thrown over.
 */
export async function linkVerifiedRepairsToRelease(db, rows, proofForRow) {
  const summary = {linked: 0, skipped: [], stale: 0};
  for (const repair of rows ?? []) {
    let proof;
    try {
      proof = typeof proofForRow === 'function' ? await proofForRow(repair) : proofForRow;
    } catch {
      // Evidence retrieval failure must not mutate this row or stop independent observations.
      summary.skipped.push({id: repair?.id ?? null, reasonCode: 'REPAIR_EVIDENCE_READ_FAILED',
        reason: 'Individual evidence retrieval failed; retry this observation independently.'});
      continue;
    }
    const plan = planReleaseShaLink(repair, proof);
    if (!plan.eligible) { summary.skipped.push({id: repair?.id ?? null, reasonCode: plan.reasonCode, reason: plan.reason}); continue; }
    const write = db.from('paris_code_repairs')
      .update({transition_guard:{id:repair.id,revision:repair.ledger_revision,from:repair.status,run:repair.workflow_run_id??null,kind:'monitor'},...plan.values, updated_at: new Date().toISOString()})
      .eq('id', repair.id).eq('status', 'verified').is('release_sha', null)
      .eq('ledger_revision', repair.ledger_revision);
    const {data, error} = await write.select('id,ledger_revision').maybeSingle();
    if (error) throw error;
    if (!data) { summary.stale++; continue; }
    if (data.id !== repair.id || !Number.isSafeInteger(data.ledger_revision) || data.ledger_revision <= repair.ledger_revision) {
      throw Error(`PARIS_RELEASE_LINK_WRITE_RECEIPT_INVALID:${repair.id}`);
    }
    const readback = await db.from('paris_code_repairs')
      .select('id,status,release_sha,verification,source_job_id,ledger_revision')
      .eq('id', repair.id).eq('ledger_revision', data.ledger_revision).maybeSingle();
    if (readback.error) throw readback.error;
    if (!readback.data || certifiedRepairSha(readback.data) !== proof.releaseSha) {
      throw Error(`PARIS_RELEASE_LINK_READBACK_FAILED:${repair.id}`);
    }
    summary.linked++;
  }
  return summary;
}

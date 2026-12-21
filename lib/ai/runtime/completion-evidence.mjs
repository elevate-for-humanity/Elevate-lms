/**
 * Completion evidence gate — the single choke point every PARIS / Dev
 * Studio completion or certification must pass (Elizabeth Greene,
 * 2026-12-08: completion is enforced in code, not by instructions).
 *
 * A task or repair that claims a production change may close as
 * completed / certified ONLY when all five evidence items are present
 * on its record:
 *   (a) sourceCommitSha   — the exact commit the fix landed as;
 *   (b) pullRequest       — the PR that merged it (number + merge commit).
 *                           Repairs that predate the protected-merge
 *                           flow landed through a verified platform
 *                           release instead of a PR; for those the slot
 *                           records the release's merge commit with
 *                           `via: 'release'` and a null number, and is
 *                           only satisfiable together with passed
 *                           tests + deployments receipts for that exact
 *                           commit. The landing path is always explicit
 *                           in the recorded evidence — never silent;
 *   (c) ciRun             — a green CI run for that exact commit;
 *   (d) productionCommit  — the live health contract reports the merged
 *                           commit as the serving commit (see
 *                           paris-runtime-evidence.mjs: /api/health's
 *                           `commit` field, probed per origin);
 *   (e) liveVerification  — a passing live verification of the fixed
 *                           behavior (course-execution outcome for
 *                           course repairs; the exact-runtime
 *                           verification receipt for the rest).
 *
 * When any item is missing, completion is REFUSED: the caller keeps the
 * record in its non-terminal state and persists the machine-readable
 * refusal (`completionBlocked: [...]` plus the evaluated
 * `completionEvidence`) on the record. This module is pure — callers
 * own the writes — so every completion path evaluates the identical
 * rule: certifyVerifiedRepair (repairs), the repair tick's linked-task
 * completion, and the Dev Studio task runner.
 *
 * Zora's verdict is NOT an input here. Her signed verdict stays a
 * recorded QA signal that can flag rework; per the NO-BOTTLENECK rule
 * (2026-12-08) it never gates completion. This gate is about evidence,
 * not about any agent's verdict.
 *
 * Subjects: a record is a "production-change subject" when it is a
 * paris_code_repairs row, or an ai_tasks row linked to a repair
 * (tool_output.repairId / dispatch_recovery.repair_id, or a repair id
 * returned in the executor's result payload). The linkage is the
 * production-change claim, and the repair record is where the
 * evidence lives. Tasks with no repair linkage carry no verifiable
 * production claim — the in-house engineering executor's synchronous
 * completions assert no deployment — and are not subjects; the
 * runner's own executor evidence remains their completion basis.
 */

const fullSha = /^[a-f0-9]{40}$/;

export const COMPLETION_EVIDENCE_MISSING = {
  sourceCommitSha: 'SOURCE_COMMIT_SHA',
  pullRequest: 'MERGE_PULL_REQUEST',
  ciRun: 'CI_RUN_GREEN',
  productionCommit: 'PRODUCTION_COMMIT_MATCH',
  liveVerification: 'LIVE_VERIFICATION',
};

const CORE_ORIGINS = [
  'https://admin.elevateforhumanity.org',
  'https://app.elevateforhumanity.org',
  'https://www.elevateforhumanity.org',
];
const STORE_ORIGIN = 'https://store.elevateforhumanity.org';

/** True when an ai_tasks row is linked to a Paris repair and therefore
 * may only complete on the repair's certified evidence. */
export function isProductionChangeTask(task) {
  return linkedRepairId(task) !== null;
}

/** The repair id an ai_tasks production-change subject is linked to. */
export function linkedRepairId(task) {
  if (typeof task?.tool_output?.repairId === 'string' && task.tool_output.repairId) {
    return task.tool_output.repairId;
  }
  if (typeof task?.dispatch_recovery?.repair_id === 'string' && task.dispatch_recovery.repair_id) {
    return task.dispatch_recovery.repair_id;
  }
  return null;
}

function validCiRun(ci) {
  return Boolean(
    ci &&
    Number.isSafeInteger(ci.runId) && ci.runId > 0 &&
    fullSha.test(ci.sha ?? '') &&
    ci.conclusion === 'success',
  );
}

function productionCommitFromOrigins(verification, acceptedSha) {
  if (!verification || !fullSha.test(acceptedSha ?? '')) return null;
  const required = verification.protectedMerge ? [...CORE_ORIGINS, STORE_ORIGIN] : CORE_ORIGINS;
  const origins = verification.runtimeOrigins;
  if (!Array.isArray(origins) || origins.length !== required.length) return null;
  for (const url of required) {
    const probes = origins.filter((probe) => probe?.origin === url);
    if (probes.length !== 1 || probes[0].verified !== true || probes[0].commit !== acceptedSha) return null;
  }
  return acceptedSha;
}

function liveVerificationFrom(verification, sourceLinked) {
  if (!verification) return null;
  if (sourceLinked) {
    const course = verification.courseExecution;
    if (course?.state !== 'passed') return null;
    return { kind: 'course-execution', passed: true, state: course.state, reason: course.reason ?? null };
  }
  if (
    verification.exactRuntimeSha === true &&
    typeof verification.runtimeVerifiedAt === 'string' &&
    Number.isFinite(Date.parse(verification.runtimeVerifiedAt)) &&
    typeof verification.symptom === 'string' && verification.symptom.trim().length > 0
  ) {
    return {
      kind: 'runtime-verification', passed: true,
      verifiedAt: verification.runtimeVerifiedAt, symptom: verification.symptom,
    };
  }
  return null;
}

/**
 * Assemble the five evidence items for a paris_code_repairs row from
 * its durable fields. `snapshot` is the repair row (candidate,
 * release_sha, source_job_id); `verification` is the verification
 * record being certified (it may carry fields newer than the row's
 * persisted copy); `acceptedSha` is the commit production must serve
 * (the merge commit, or a validated newer-main successor).
 */
export function assembleRepairCompletionEvidence(snapshot, verification, acceptedSha) {
  const v = verification ?? {};
  const mergeCommitSha =
    (v.protectedMergeResult?.merged === true &&
    typeof v.protectedMergeResult?.mergeCommitSha === 'string' && fullSha.test(v.protectedMergeResult.mergeCommitSha)
      ? v.protectedMergeResult.mergeCommitSha
      : null) ??
    (typeof snapshot?.release_sha === 'string' && fullSha.test(snapshot.release_sha) ? snapshot.release_sha : null);
  const prNumber = v.pullRequest?.number;
  const releaseLanded =
    mergeCommitSha !== null && v.tests === 'passed' && v.deployments === 'passed';
  return {
    sourceCommitSha:
      typeof snapshot?.candidate?.branch?.sha === 'string' && fullSha.test(snapshot.candidate.branch.sha)
        ? snapshot.candidate.branch.sha
        : mergeCommitSha,
    pullRequest:
      Number.isSafeInteger(prNumber) && prNumber > 0 && mergeCommitSha
        ? { number: prNumber, mergeCommitSha, via: 'pull-request' }
        : releaseLanded
          ? { number: null, mergeCommitSha, via: 'release' }
          : null,
    ciRun:
      validCiRun(v.ciEvidence) && v.ciEvidence.sha === acceptedSha
        ? v.ciEvidence
        : v.ciEvidence == null && acceptedSha === snapshot?.release_sha &&
          Number.isSafeInteger(v.releaseLink?.ciRunId) && v.releaseLink.ciRunId > 0 && v.tests === 'passed'
          ? { runId: v.releaseLink.ciRunId, sha: acceptedSha, conclusion: 'success', via: 'release-link' }
          : null,
    productionCommit: productionCommitFromOrigins(v, acceptedSha),
    releaseReconciliation: v.releaseReconciliation,
    liveVerification: liveVerificationFrom(v, Boolean(snapshot?.source_job_id)),
  };
}

/**
 * Evaluate the five evidence items. Returns the canonical evidence
 * record to persist on the task/repair record plus the machine-readable
 * list of missing items. `complete` is true only when nothing is
 * missing.
 */
export function evaluateCompletionEvidence(items, { checkedAt = new Date().toISOString() } = {}) {
  const missing = [];
  const sourceCommitSha =
    typeof items?.sourceCommitSha === 'string' && fullSha.test(items.sourceCommitSha)
      ? items.sourceCommitSha
      : null;
  if (!sourceCommitSha) missing.push(COMPLETION_EVIDENCE_MISSING.sourceCommitSha);

  const pullRequest =
    items?.pullRequest &&
    typeof items.pullRequest.mergeCommitSha === 'string' && fullSha.test(items.pullRequest.mergeCommitSha) &&
    ((Number.isSafeInteger(items.pullRequest.number) && items.pullRequest.number > 0) ||
      (items.pullRequest.via === 'release' && items.pullRequest.number === null))
      ? {
          number: items.pullRequest.number ?? null,
          mergeCommitSha: items.pullRequest.mergeCommitSha,
          via: items.pullRequest.via === 'release' ? 'release' : 'pull-request',
        }
      : null;
  if (!pullRequest) missing.push(COMPLETION_EVIDENCE_MISSING.pullRequest);

  const ciRun = validCiRun(items?.ciRun)
    ? {
        runId: items.ciRun.runId, sha: items.ciRun.sha, conclusion: 'success',
        ...(items.ciRun.via ? { via: items.ciRun.via } : {}),
      }
    : null;
  if (!ciRun) missing.push(COMPLETION_EVIDENCE_MISSING.ciRun);

  const productionCommit =
    typeof items?.productionCommit === 'string' && fullSha.test(items.productionCommit)
      ? items.productionCommit
      : null;
  if (!productionCommit) missing.push(COMPLETION_EVIDENCE_MISSING.productionCommit);
  // A successful run on another SHA cannot attest the serving revision,
  // even when the runtime and original merge happen to agree.
  if (productionCommit && ciRun && productionCommit !== ciRun.sha) {
    missing.push(COMPLETION_EVIDENCE_MISSING.ciRun);
  }
  // Bind the same independently validated successor at evaluation and readback.
  if (productionCommit && pullRequest && productionCommit !== pullRequest.mergeCommitSha) {
    const proof = items.releaseReconciliation;
    if (proof?.state !== 'validated-newer-target' || proof.independentlyValidated !== true ||
        proof.currentMainSha !== productionCommit || proof.immutableReleaseSha !== pullRequest.mergeCommitSha) {
      missing.push(COMPLETION_EVIDENCE_MISSING.productionCommit);
    }
  }

  const liveVerification =
    items?.liveVerification && items.liveVerification.passed === true ? items.liveVerification : null;
  if (!liveVerification) missing.push(COMPLETION_EVIDENCE_MISSING.liveVerification);

  const complete = missing.length === 0;
  const evidence = {
    complete,
    checkedAt,
    sourceCommitSha,
    pullRequest,
    ciRun,
    productionCommit,
    liveVerification,
  };
  return {
    complete,
    missing,
    evidence: { ...evidence, checkpoint: evidenceCheckpoint(evidence) },
  };
}

/** Evaluate the gate for one paris_code_repairs row in one call. */
export function evaluateRepairCompletion(snapshot, verification, acceptedSha, options) {
  return evaluateCompletionEvidence(
    assembleRepairCompletionEvidence(snapshot, verification, acceptedSha),
    options,
  );
}

/**
 * Integrity checkpoint (2026-12-10): every evaluated gate record carries
 * a SHA-256 checkpoint over its canonical evidence items. The digest is
 * recomputed wherever a record is READ as certified on the server
 * (repair-certification.server.mjs), so a record whose evidence was
 * edited after evaluation — by a buggy writer, a manual patch, or a
 * replayed stale payload — cannot read as complete: the checkpoint no
 * longer matches the items it claims to seal. Records evaluated before
 * checkpoints existed carry no checkpoint and keep their prior
 * semantics; a present-but-invalid checkpoint is a hard refusal.
 *
 * The checkpoint primitives live in completion-evidence-checkpoint.mjs
 * — the single server-only module in this chain that imports
 * node:crypto — so no module a client component can reach ever pulls
 * node:crypto into a browser bundle. They are re-exported here so this
 * module's public surface is unchanged.
 */
import { evidenceCheckpoint } from './completion-evidence-checkpoint.mjs';

export { evidenceCheckpoint, verifyEvidenceCheckpoint } from './completion-evidence-checkpoint.mjs';

/**
 * Run-produced repository evidence (2026-12-10): the second hole in the
 * executor lifecycle. An engineering executor run that returns a
 * synchronous success used to complete its ai_tasks row on its own
 * say-so whenever the task was not linked to a repair — no repository
 * change needed to exist at all. A run may now report completion only
 * when the payload it produced carries, from the run itself:
 *   - branch.sha: the full 40-hex head commit of its working branch,
 *     different from the base commit it started from;
 *   - changed_files: a non-empty list of files that run changed;
 *   - commits: the run's commit receipts, whose head equals branch.sha.
 * Anything less is a claim, not evidence, and completion is withheld.
 */
export const RUN_EVIDENCE_MISSING = {
  branchCommit: 'RUN_BRANCH_COMMIT',
  changedFiles: 'RUN_CHANGED_FILES',
  commitReceipt: 'RUN_COMMIT_RECEIPT',
};

export function evaluateRunProducedEvidence(payload) {
  const missing = [];
  const branchSha =
    typeof payload?.branch?.sha === 'string' && fullSha.test(payload.branch.sha)
      ? payload.branch.sha
      : null;
  const baseSha =
    typeof payload?.base_sha === 'string' && fullSha.test(payload.base_sha)
      ? payload.base_sha
      : null;
  if (!branchSha || !baseSha || branchSha === baseSha) missing.push(RUN_EVIDENCE_MISSING.branchCommit);

  const changedFiles = Array.isArray(payload?.changed_files)
    ? payload.changed_files.filter((path) => typeof path === 'string' && path.length > 0)
    : [];
  if (!changedFiles.length) missing.push(RUN_EVIDENCE_MISSING.changedFiles);

  const commitShas = Array.isArray(payload?.commits)
    ? payload.commits.map((entry) =>
        typeof entry === 'string' ? entry : typeof entry?.sha === 'string' ? entry.sha : null,
      ).filter((sha) => sha && fullSha.test(sha))
    : [];
  if (!branchSha || !commitShas.includes(branchSha)) missing.push(RUN_EVIDENCE_MISSING.commitReceipt);

  const complete = missing.length === 0;
  const evidence = {
    complete,
    checkedAt: new Date().toISOString(),
    branch: branchSha ? { name: typeof payload?.branch?.name === 'string' ? payload.branch.name : null, sha: branchSha } : null,
    baseSha,
    changedFiles,
    headCommit: branchSha,
    commitShas,
    evidenceVersion: 'run-v1',
  };
  return { complete, missing, evidence: { ...evidence, checkpoint: evidenceCheckpoint(evidence) } };
}

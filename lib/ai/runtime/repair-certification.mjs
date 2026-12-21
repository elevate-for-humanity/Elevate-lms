import {hasReleaseAcceptance} from './paris-release-acceptance.mjs';
/**
 * Shared PARIS certification receipt reader — CLIENT-SAFE core.
 *
 * This module carries the pure evidence semantics of a certified
 * repair (status, exact accepted SHA, passed tests/deployments,
 * runtime-origin probes, successor reconciliation, web deployment
 * evidence). It intentionally does NOT verify the completion-evidence
 * integrity checkpoint: that recomputation needs SHA-256, and the only
 * implementation lives in completion-evidence-checkpoint.mjs
 * (node:crypto, server-only). When this module statically imported it
 * (through completion-evidence.mjs), the admin client bundle pulled
 * node:crypto in through ParisSupervisionPanel and the production
 * build failed (2026-12-10).
 *
 * SERVER callers must import certifiedRepairSha / hasCertifiedRepair
 * from repair-certification.server.mjs instead: it applies this same
 * reader AND refuses any record whose integrity checkpoint no longer
 * seals its evidence. This core module remains for the one client
 * surface (the supervision panel's receipt label), whose data is
 * fetched from the server route that itself reads through the server
 * module.
 */
const fullSha=/^[a-f0-9]{40}$/;
const core=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org'];

/** Preserve the original merge separately; only the independently attested
 * serving revision can be reported as live, including a validated successor. */
export function certifiedRepairSha(row) {
  const v=row?.verification, accepted=v?.acceptedReleaseSha;
  if(v?.completionEvidence?.complete!==true || !hasReleaseAcceptance(v.releaseAcceptance,accepted) ||
     !v.webDeploymentEvidence || v.ciEvidence?.sha!==accepted || v.ciEvidence?.conclusion!=='success' ||
     v.protectedMergeResult?.merged!==true || v.protectedMergeResult.mergeCommitSha!==row.release_sha ||
     !fullSha.test(v.pullRequest?.headSha??'') || v.pullRequest.headSha!==v.protectedMergeResult.headSha ||
     v.pullRequest.number!==v.protectedMergeResult.prNumber ||
     v.completionEvidence.sourceCommitSha!==v.pullRequest.headSha)return null;
  // The integrity-checkpoint refusal (a gate record whose checkpoint no
  // longer seals its evidence items cannot read certified) is applied
  // by repair-certification.server.mjs before it delegates here — see
  // this file's header for why the check cannot live in this module.
  if(row?.status!=='verified'||!fullSha.test(row.release_sha||'')||!fullSha.test(accepted||'')||
     v.tests!=='passed'||v.deployments!=='passed'||v.exactRuntimeSha!==true||
     typeof v.runtimeVerifiedAt!=='string'||!Number.isFinite(Date.parse(v.runtimeVerifiedAt))||
     (row.source_job_id&&v.courseExecution?.state!=='passed'))return null;
  const web=v.webDeploymentEvidence;
  if(web){
   if(web.sha!==accepted||!Number.isSafeInteger(web.parentRunId)||web.parentRunId<1||
      !Array.isArray(web.productionJobIds)||new Set(web.productionJobIds).size!==5||
      web.productionJobIds.some(id=>!Number.isSafeInteger(id)||id<1))return null;
   const required=v.protectedMerge?['admin','lms','marketing','store']:['admin','lms','marketing'];
   if(!Array.isArray(web.components)||web.components.length!==required.length||
      required.some(component=>web.components.filter(c=>c?.component===component).length!==1||
       !web.components.some(c=>c.component===component&&Array.isArray(c.jobIds)&&c.jobIds.length>3&&
        c.jobIds.every(id=>Number.isSafeInteger(id)&&id>0))))return null;
  }
  const reconciled=v.releaseReconciliation;
  if(accepted!==row.release_sha&&!(reconciled?.state==='validated-newer-target'&&reconciled.currentMainSha===accepted&&
     reconciled.immutableReleaseSha===row.release_sha&&reconciled.independentlyValidated===true))return null;
  const required=v.protectedMerge?[...core,'https://store.elevateforhumanity.org']:core;
  if(!Array.isArray(v.runtimeOrigins)||v.runtimeOrigins.length!==required.length)return null;
  for(const url of required){
    const evidence=v.runtimeOrigins.filter(probe=>probe?.origin===url);
    if(evidence.length!==1||evidence[0].verified!==true||evidence[0].commit!==accepted)return null;
  }
  return accepted;
}
export function hasCertifiedRepair(row) { return certifiedRepairSha(row)!==null; }

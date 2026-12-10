import { verifyEvidenceCheckpoint } from './completion-evidence.mjs';

const fullSha=/^[a-f0-9]{40}$/;
const core=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org'];

/** Preserve the original merge separately; only the independently attested
 * serving revision can be reported as live, including a validated successor. */
export function certifiedRepairSha(row) {
  const v=row?.verification, accepted=v?.acceptedReleaseSha;
  // Completion-evidence gate (2026-12-08): a row that carries a gate
  // verdict must carry a PASSING one. Rows certified before the gate
  // existed have no completionEvidence field and keep the semantics
  // below; a recorded refusal can never read as certified.
  if(v?.completionEvidence&&v.completionEvidence.complete!==true)return null;
  // Integrity checkpoint (2026-12-10): a gate record that carries a
  // checkpoint must still seal its own evidence items. A record edited
  // after evaluation fails the recomputation and cannot read certified.
  if(v?.completionEvidence?.checkpoint&&!verifyEvidenceCheckpoint(v.completionEvidence))return null;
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

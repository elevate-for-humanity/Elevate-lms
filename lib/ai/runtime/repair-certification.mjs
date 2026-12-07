const fullSha=/^[a-f0-9]{40}$/;
const core=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org'];

export function pendingRepairOutcome(row) {
  // This ledger row has no source build job. No authenticated observer currently
  // links a course-scoped queue claim to inspection of the same existing video.
  if (row?.id !== 'a7e8d23d-3a47-49c3-9f5f-0067deb7cd2e') return null;
  return {
    state: 'pending',
    reason: 'Awaiting production evidence that the Business Administration queue claimed an existing lesson video and ran its quality checks.',
  };
}

/** Preserve the original merge separately; only the independently attested
 * serving revision can be reported as live, including a validated successor. */
export function certifiedRepairSha(row) {
  if (pendingRepairOutcome(row)) return null;
  const v=row?.verification, accepted=v?.acceptedReleaseSha;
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

/** Existing dashboard receipt contract, shared by terminal repair consumers. A ledger status alone is not evidence. */
export function hasCertifiedRepair(row) {
  const v = row.verification;
  return row.status === 'verified' && typeof row.release_sha === 'string' &&
    /^[a-f0-9]{40}$/.test(row.release_sha) && v?.tests === 'passed' &&
    v?.deployments === 'passed' && v?.exactRuntimeSha === true &&
    typeof v?.runtimeVerifiedAt === 'string' && Number.isFinite(Date.parse(v.runtimeVerifiedAt)) &&
    (!row.source_job_id || v?.courseExecution?.state === 'passed');
}

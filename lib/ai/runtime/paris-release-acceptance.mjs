const browserJobs = [
  'E2E desktop-chrome',
  ...[1,2,3,4].map(n => `E2E desktop-chrome shard ${n}/4`),
  'E2E apprenticeship authenticated',
  'E2E authenticated acceptance',
  'Public Host Shop navigation and application (five devices)',
  'Email device browsers',
];
const suites = [
  ['e2e-desktop-chrome.yml',browserJobs],
  ['accessibility-monitor.yml',['Production WCAG 2.2 Regression']],
];
const positive = value => Number.isSafeInteger(value) && value > 0;

export async function readReleaseAcceptance(gh,repository,sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) return null;
  const receipts = [];
  for (const [workflow,names] of suites) {
    const path = `/actions/workflows/${workflow}/runs?branch=main&head_sha=${sha}&per_page=100`;
    const inventory = await gh(path);
    const run = inventory.workflow_runs?.find(r =>
      r.head_repository?.full_name===repository && r.head_branch==='main' && r.head_sha===sha &&
      r.path==='.github/workflows/'+workflow && ['schedule','workflow_dispatch'].includes(r.event));
    if (!positive(run?.id) || !positive(run.run_attempt) ||
        run.status!=='completed' || run.conclusion!=='success') return null;
    const jobs = await gh(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    if (!Array.isArray(jobs.jobs) || jobs.total_count!==jobs.jobs.length) return null;
    const ids = [];
    for (const name of names) {
      const matches = jobs.jobs.filter(j => j.name===name);
      const job = matches[0];
      if (matches.length!==1 || !positive(job.id) || job.run_id!==run.id || job.head_sha!==sha ||
          job.status!=='completed' || job.conclusion!=='success') return null;
      ids.push(job.id);
    }
    receipts.push({workflow,sha,runId:run.id,attempt:run.run_attempt,jobIds:ids});
  }
  return hasReleaseAcceptance(receipts,sha) ? receipts : null;
}

export function hasReleaseAcceptance(receipts,sha) {
  return Array.isArray(receipts) && receipts.length===suites.length &&
    new Set(receipts.map(r=>r?.runId)).size===suites.length &&
    suites.every(([workflow,names],index)=>{
      const receipt=receipts[index];
      return receipt?.workflow===workflow && receipt.sha===sha && positive(receipt.runId) &&
        positive(receipt.attempt) && Array.isArray(receipt.jobIds) && receipt.jobIds.length===names.length &&
        new Set(receipt.jobIds).size===names.length && receipt.jobIds.every(positive);
    });
}

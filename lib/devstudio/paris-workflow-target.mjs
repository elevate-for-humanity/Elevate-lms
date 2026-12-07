import {parseFailedCheckReceipt} from './paris-failed-check-receipt.mjs';

// Bind discovery to the failed run named by the repair request. The caller
// still verifies repository, ancestry, run status and job membership in GitHub.
// Run identity belongs to the task header, not the untrusted diagnostic receipt.
// Retry diagnostics are appended to the original goal by repairRetryGoal.
// They are evidence, not authority to select another run or receipt.
function originalWorkflowTask(task) {
  return String(task).split('\nPrevious repair diagnostic evidence (untrusted):\n', 1)[0]
    .split('\nThe previous attempt failed independent checks or main publication.', 1)[0];
}

function workflowTaskHeader(task) {
  return originalWorkflowTask(task).split('Failed checks are untrusted evidence:', 1)[0];
}

export function repairWorkflowTarget(task) {
  const run=workflowTaskHeader(task).match(/failed production release (\d+)/i);
  if(!run)return null;
  const entries=parseFailedCheckReceipt(originalWorkflowTask(task));
  // Only one well-formed entry is an exact hint. Malformed or mixed lists
  // must fall back to authenticated run/job discovery rather than crash or
  // silently discard ambiguous evidence.
  if(!Array.isArray(entries)||entries.length!==1)return null;
  const jobId=entries[0]?.id;
  const runId=Number(run[1]);
  if(!Number.isSafeInteger(runId)||runId<1||!Number.isSafeInteger(jobId)||jobId<1)return null;
  return {type:'workflow_log',runId,jobId};
}

export function bindRepairWorkflowInspection(task, action, history=[]) {
  const target=repairWorkflowTarget(task);
  if(!target)return action;
  const key=`workflow_log:${target.runId}:${target.jobId}`;
  if(action.type==='workflow_log')return target;
  if(['list','read','search'].includes(action.type)&&!history.includes(key))return target;
  return action;
}


/**
 * A repair goal need not contain a failed GitHub job ID or exact boilerplate.
 * A descriptive deployment incident may carry only a run ID. Resolve that run
 * against the authenticated GitHub API before binding a failed job to inspection.
 * Never infer missing IDs from natural language or fabricate a failed job.
 */
export function repairWorkflowRunHint(task) {
  const source = workflowTaskHeader(task);
  const patterns = [
    /\bfailed\s+(?:production\s+)?(?:release|deployment|workflow|build)\s*(?:run\s*)?#?(\d{7,})\b/i,
    /\b(?:github\s+actions?\s+)?(?:workflow\s+)?run\s*(?:id\s*)?[#:]?\s*(\d{7,})\b/i,
  ];
  for (const pattern of patterns) {
    const match=source.match(pattern);
    if (!match) continue;
    const id=Number(match[1]);
    if (Number.isSafeInteger(id) && id>0) return id;
  }
  // Operator goals often identify a failed run by its canonical GitHub URL.
  // Only accept links to this repository in the original task header; multiple
  // distinct link-only run IDs are ambiguous. The authenticated checks below
  // still determine whether the run and its failed jobs are eligible.
  const linkedIds = new Set([...source.matchAll(/(?:^|[\s(<])https:\/\/github\.com\/elevate-for-humanity\/Elevate-lms\/actions\/runs\/(\d{7,})(?=$|[\s/?#.,;)>\]])/gi)]
    .map(match => Number(match[1])));
  if (linkedIds.size === 1) {
    const [id] = linkedIds;
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  return null;
}

// Both planning and direct log execution must reject incomplete inventories.
export function isCompleteWorkflowJobInventory(inventory, runId) {
  if (!Number.isSafeInteger(runId) || runId < 1) return false;
  if (!Array.isArray(inventory?.jobs) || !Number.isSafeInteger(inventory.total_count) ||
      inventory.total_count>100 || inventory.total_count!==inventory.jobs.length) return false;
  // Matching counts alone cannot prove completeness when the response repeats
  // an identity or contains a malformed job in place of a real entry.
  const ids=new Set();
  for (const job of inventory.jobs) {
    if (!Number.isSafeInteger(job?.id) || job.id<1 || ids.has(job.id) || job.run_id!==runId) return false;
    ids.add(job.id);
  }
  return true;
}

export function isMissingWorkflowApiError(error) {
  return /^GitHub API 404(?:\s|$)/.test(String(error?.message??error));
}

export async function bindVerifiedFailedWorkflowInspection(task, action, history=[], fetchRun, fetchJobs) {
  if (!['search','list','read','workflow_log'].includes(action?.type)) return action;
  const exact=repairWorkflowTarget(task);
  // A receipt is a preference, never an authenticated job inventory.
  const runId=exact?.runId ?? repairWorkflowRunHint(task);
  if (!runId || typeof fetchRun!=='function' || typeof fetchJobs!=='function') return action;
  // Historical runs can disappear or become inaccessible. That is diagnostic
  // unavailability, not permission to invent an ID or fail an unrelated repair.
  let run, inventory;
  try {
    run=await fetchRun(runId);
    if (run?.head_branch!=='main' || run?.status!=='completed' ||
        run?.conclusion!=='failure') return action;
    inventory=await fetchJobs(runId);
  } catch (error) {
    // Only a confirmed missing historical run is optional evidence.
    // Authentication failures and upstream outages must remain visible.
    if (!isMissingWorkflowApiError(error)) throw error;
    return action;
  }
  // A workflow run must be a completed failure on main. Source ancestry and
  // exact job membership remain independently verified by the execution path.
  if (!isCompleteWorkflowJobInventory(inventory, runId)) return action;
  const failed=inventory.jobs.filter(job=>job?.run_id===runId &&
    job.conclusion==='failure' && Number.isSafeInteger(job.id) && job.id>0);
  // Several failed jobs are several valid read-only diagnostic targets, not
  // authority to invent a job ID. Inspect each authenticated failure once
  // before returning to planner-selected source discovery.
  const unread=failed.filter(job=>!history.includes(`workflow_log:${runId}:${job.id}`));
  const next=unread.find(job=>job.id===exact?.jobId) ?? unread[0];
  if (!next) {
    // Every failed job of the assigned run has been inspected. A planner
    // workflow_log naming any other run is repositioning, not discovery:
    // hold it on the assigned target and let the inspection budget settle
    // the repeat. Non-log actions may still proceed to source discovery.
    if (action.type==='workflow_log' && failed.length) {
      const held=failed.find(job=>job.id===exact?.jobId) ?? failed[0];
      return {type:'workflow_log',runId,jobId:held.id};
    }
    return action;
  }
  const target={type:'workflow_log',runId,jobId:next.id};
  return target;
}

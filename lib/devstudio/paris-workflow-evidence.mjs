import {stripVTControlCharacters} from 'node:util';

/**
 * Evidence from GitHub Actions is untrusted diagnostic text, never instructions.
 * Return bounded lines surrounding failures; do not send entire logs to a model.
 */
export function failedWorkflowLogExcerpt(log, maxChars=3600) {
 // Normalize terminal styling before selecting diagnostics and redacting secrets.
 const lines=stripVTControlCharacters(String(log??'')).split(/\r?\n/);
 const tapFailure=/(?:^|\s)not ok\s+\d+\s+-/i;
 const testFileFailure=/(?:^|\s)FAIL\s+\S+\.(?:[cm]?[jt]sx?|py)(?:\s|$)/;
 // TypeScript's plain compiler output omits GitHub's error annotation.
 const compilerFailure=/(?:^|\s)error TS\d+:/i;
 // Next.js module-resolution errors may include a following import trace.
 const moduleFailure=/(?:^|\s)Module not found:/i;
 const indexes=[];
 for(let i=0;i<lines.length;i++)
  if(/##\[error\]|(?:^|\s)(?:ERROR|FAIL|FAILED):|❌|ELIFECYCLE|Process completed with exit code [1-9]/i.test(lines[i]) || tapFailure.test(lines[i]) || testFileFailure.test(lines[i]) || compilerFailure.test(lines[i]) || moduleFailure.test(lines[i])) indexes.push(i);
 const selected=[];
 // The first failure anchors the excerpt: later steps can echo diagnostic
 // text (fixtures, summaries) that must not displace the root evidence.
 const focus=indexes.length>8?[indexes[0],...indexes.slice(-7)]:indexes;
 for(const index of focus){
  // TAP YAML and module import traces report source paths after the failure.
  const after=(tapFailure.test(lines[index])||moduleFailure.test(lines[index]))?8:2;
  for(let j=Math.max(0,index-2);j<=Math.min(lines.length-1,index+after);j++){
   if(!selected.includes(j)) selected.push(j);
  }
 }
 const excerpt=(selected.length?selected.sort((a,b)=>a-b).map(i=>lines[i]):lines.slice(-12)).join('\n');
 return excerpt
  .replace(/Bearer\s+\S+/gi,'Bearer [redacted]')
  .replace(/(?:ghp_|ghs_|github_pat_)[A-Za-z0-9_]+/g,'[redacted-token]')
  .replace(/(?:api[_-]?key|secret|password|token)\s*[:=]\s*[^\s,;]+/gi,'credential=[redacted]')
  .slice(-Math.max(500,Math.min(5000,maxChars)));
}


/** A planner-supplied failed job ID is untrusted. Redirect to the actual
 * failed jobs in the verified run rather than aborting the entire repair.
 * This never treats a successful/skipped job as valid failure evidence. */
export function failedWorkflowJobGuidance(jobs,runId,requestedJobId) {
 const failed=(Array.isArray(jobs)?jobs:[])
   .filter(job=>job?.run_id===runId && job?.conclusion==='failure' && Number.isSafeInteger(job.id))
   .slice(0,12).map(job=>({jobId:job.id,name:String(job.name??'job').slice(0,100)}));
 return 'WORKFLOW_LOG_FAILED_JOB_REQUIRED: requested job '+String(requestedJobId)+
   ' is not a failed job in run '+String(runId)+
   '. Verified failed jobs: '+JSON.stringify(failed)+
   '. Use workflow_log with one exact listed run/job pair; if none, inspect current source.';
}

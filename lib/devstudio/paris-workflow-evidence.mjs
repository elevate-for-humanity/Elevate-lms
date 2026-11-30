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
 // Native Node exceptions are often printed without GitHub annotations.
 const runtimeFailure=/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|AggregateError|AssertionError)(?: \[ERR_[A-Z0-9_]+\])?:/;
 const indexes=[];
 for(let i=0;i<lines.length;i++)
  if(/##\[error\]|(?:^|\s)(?:ERROR|FAIL|FAILED):|❌|ELIFECYCLE|Process completed with exit code [1-9]/i.test(lines[i]) || tapFailure.test(lines[i]) || testFileFailure.test(lines[i]) || compilerFailure.test(lines[i]) || moduleFailure.test(lines[i]) || runtimeFailure.test(lines[i])) indexes.push(i);
 const selected=[];
 // The first failure anchors the excerpt: later steps can echo diagnostic
 // text (fixtures, summaries) that must not displace the root evidence.
 const focus=indexes.length>8?[indexes[0],...indexes.slice(-7)]:indexes;
 for(const index of focus){
  // TAP YAML, failed test suites, import traces and runtime stacks report source paths after the failure.
  const after=(tapFailure.test(lines[index])||testFileFailure.test(lines[index])||moduleFailure.test(lines[index])||runtimeFailure.test(lines[index]))?8:2;
  for(let j=Math.max(0,index-2);j<=Math.min(lines.length-1,index+after);j++){
   if(!selected.includes(j)) selected.push(j);
  }
 }
 const excerpt=(selected.length?selected.sort((a,b)=>a-b).map(i=>lines[i]):lines.slice(-12)).join('\n');
 const redacted=excerpt
  .replace(/Bearer\s+\S+/gi,'Bearer [redacted]')
  .replace(/(?:ghp_|ghs_|github_pat_)[A-Za-z0-9_]+/g,'[redacted-token]')
  .replace(/(?:api[_-]?key|secret|password|token)\s*[:=]\s*[^\s,;]+/gi,'credential=[redacted]');
 const limit=Math.max(500,Math.min(5000,maxChars));
 if(redacted.length<=limit) return redacted;
 // Unannotated logs also need a valid UTF-16 boundary in the tail fallback.
 const splitsPair=i=>redacted.charCodeAt(i-1)>=0xD800 && redacted.charCodeAt(i-1)<=0xDBFF &&
  redacted.charCodeAt(i)>=0xDC00 && redacted.charCodeAt(i)<=0xDFFF;
 if(!indexes.length){
  const start=redacted.length-limit;
  return redacted.slice(start+(splitsPair(start)?1:0));
 }
 // Redact the complete selection before truncating. Reserve space for the
 // earliest diagnostic as well as the final failure/exit receipt.
 const marker='\n…[workflow evidence omitted]…\n';
 const head=Math.floor((limit-marker.length)/2);
 const tail=Math.floor(limit-marker.length-head);
 let firstEnd=head, lastStart=redacted.length-tail;
 if(splitsPair(firstEnd)) firstEnd--;
 if(splitsPair(lastStart)) lastStart++;
 return redacted.slice(0,firstEnd)+marker+redacted.slice(lastStart);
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

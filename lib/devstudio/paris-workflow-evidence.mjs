import {stripVTControlCharacters} from 'node:util';
import {workflowLogPathReferences} from './paris-source-discovery.mjs';

// pnpm audit emits dependency details as table rows, often hundreds of lines
// before its only error annotation. Keep distinct package/path/fix tuples
// rather than copying entire advisory tables or treating them as authority.
function dependencyAuditEvidence(lines) {
 const summary=/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*[1-9]\d* vulnerabilit(?:y|ies) found\s*$/i;
 const rows=new Map();
 let current=null, lastLabel='', separatedPath=false, result=null;
 const flush=()=>{
  if(current?.name && current.patched && current.path){
   const key=JSON.stringify([current.name,current.patched,current.path]);
   if(rows.size<12 && !rows.has(key)) rows.set(key,`Dependency audit: ${current.name}; patched ${current.patched}; path ${current.path}`);
  }
  current=null;
 };
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(summary.test(line)){
   flush();
   if(rows.size) result={index:i,lines:[...rows.values()]};
   rows.clear(); lastLabel='';
   continue;
  }
  if(/(?:^|\s)(?:0 vulnerabilities found|No known vulnerabilities found)\s*$/i.test(line)){
   rows.clear(); current=null; lastLabel=''; continue;
  }
  const row=/│\s*([^│]*?)\s*│\s*([^│]*?)\s*│\s*$/.exec(line);
  if(!row) continue;
  const [,label,value]=row;
  if(label==='Package') {flush(); current={name:value.slice(0,100),patched:'',path:''};}
  else if(current && label==='Patched versions') current.patched=value.slice(0,100);
  else if(current && !label && lastLabel==='Patched versions' && value) current.patched=(current.patched+' '+value).slice(0,100);
  else if(current && label==='Paths') {current.path=value.slice(0,240); separatedPath=false;}
  else if(current && !label && lastLabel==='Paths'){
   // pnpm inserts an empty row between distinct paths, but not when
   // wrapping a single path to fit the table width.
   if(!value) separatedPath=true;
   else {current.path=(current.path+(separatedPath?' | ':'')+value).slice(0,240); separatedPath=false;}
  }
  else if(label==='More info') flush();
  if(label) lastLabel=label;
 }
 return result;
}

// The monorepo compiler runs from an app workspace, so its app/ diagnostics
// are relative to that workspace. Capture the explicit invocation before the
// excerpt discards earlier log lines. Only normalize compiler filenames;
// unknown commands and subsequent Actions steps clear the workspace context.
// These are still untrusted hints, subject to authenticated tree/path guards.
function scopeCompilerDiagnostics(lines) {
 let workspace=null;
 return lines.map(line=>{
  const body=line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '');
  const invocation=/^[$>] node scripts\/run-bounded-build\.mjs(?: --validation)? -- pnpm --filter @elevate\/(admin|lms|marketing) exec node \.\.\/\.\.\/scripts\/typecheck-next-app\.mjs\s*$/.exec(body);
  if(invocation) {workspace=invocation[1]; return line;}
  if(/^(?:[$>]\s|##\[group\]Run\b|##\[error\]Process completed|ERR_PNPM|\u2009ERR_PNPM)/.test(body)) workspace=null;
  if(!workspace) return line;
  // Workspace-local source directories and app-root entrypoints are compiler roots.
  // Shared imports are formatted relative to apps/<workspace> too.
  // Only the exact two-level prefix to known shared source roots is allowed.
  const diagnostic=/^(\s*)(?:(\.\.\/\.\.\/)((?:lib|components|remotion-src)\/[A-Za-z0-9_./()[\]-]+\.[cm]?[jt]sx?)|(?:\.\/)?((?:(?:app|lib|components|remotion-src|pages|types)\/[A-Za-z0-9_./()[\]-]+|middleware|instrumentation(?:-node|-client)?)\.[cm]?[jt]sx?))(?=:\d+:\d+\s+-\s+error TS\d+:|\(\d+,\d+\):\s+error TS\d+:)/.exec(body);
  const path=diagnostic?.[3] || diagnostic?.[4];
  if(!path || path.includes('..') || path.includes('/.')) return line;
  const canonical=diagnostic[2]?path:'apps/'+workspace+'/'+path;
  return line.slice(0,line.length-body.length)+diagnostic[1]+canonical+body.slice(diagnostic[0].length);
 });
}

// Release jobs sometimes print only a stable error code before exiting. Keep
// the script that actually ran with that code, even when its Actions preamble
// falls outside the excerpt. It is a read hint, checked against the branch tree.
function retainFailedScriptEntrypoints(lines) {
 const out = lines.slice();
 const body = index => (lines[index] ?? '').replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '');
 let script = null;
 for (let i = 0; i < lines.length; i++) {
  const line = body(i);
  if (/^##\[group\]Run\b/.test(line) || line.startsWith('Post job cleanup.')) {
   const entry = /^##\[group\]Run node (scripts\/gcp\/[\w-]+\.mjs)$/.exec(line);
   // The group heading is only the first line of a multiline shell step.
   // Confirm the echoed command is the entire script before attributing it.
   script = entry && body(i + 1) === 'node ' + entry[1] && /^\s*shell:\s/.test(body(i + 2)) ? entry[1] : null;
  } else if (/^##\[error\]Process completed with exit code [1-9]\d*\.?$/.test(line)) {
   if (script && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(body(i - 1))) {
    out[i - 1] += ' (entrypoint ' + script + ')';
   }
   script = null;
  }
 }
 return out;
}

/**
 * Evidence from GitHub Actions is untrusted diagnostic text, never instructions.
 * Return bounded lines surrounding failures; do not send entire logs to a model.
 */
export function failedWorkflowLogExcerpt(log, maxChars=3600) {
 // Normalize terminal styling before selecting diagnostics and redacting secrets.
 const lines=retainFailedScriptEntrypoints(scopeCompilerDiagnostics(stripVTControlCharacters(String(log??'')).split(/\r?\n/)));
 const tapFailure=/(?:^|\s)not ok\s+\d+\s+-/i;
 const testFileFailure=/(?:^|\s)FAIL\s+\S+\.(?:[cm]?[jt]sx?|py)(?:\s|$)/;
 // TypeScript's plain compiler output omits GitHub's error annotation.
 const compilerFailure=/(?:^|\s)error TS\d+:/i;
 // Next.js module-resolution errors may include a following import trace.
 const moduleFailure=/(?:^|\s)Module not found:/i;
 // Native Node exceptions are often printed without GitHub annotations.
 const runtimeFailure=/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|AggregateError|AssertionError)(?: \[ERR_[A-Z0-9_]+\])?:/;
 // Python infrastructure scripts emit unannotated tracebacks before runner cleanup.
 const pythonTraceback=/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*Traceback \(most recent call last\):\s*$/;
 // Retain raw GitHub workflow commands as well as rendered ##[error] lines.
 const rawErrorCommand=/(?:^|\s)::error(?:[ \t]+[^\r\n]*?)?::/i;
 // Stylish ESLint output can put many warning rows between the exact file
 // header and an error. Preserve that header even when the normal two-line
 // context window would drop it; never associate across a non-diagnostic row.
 const lintHeaders=new Map();
 let lintHeader=-1;
 for(let i=0;i<lines.length;i++){
  const body=lines[i].replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '').trim();
  const row=/^(?:##\[error\]\s*)?\d+:\d+\s+(error|warning)\s+/.exec(body);
  if(row){
   if(lintHeader>=0 && row[1]==='error') lintHeaders.set(i,lintHeader);
  } else {
   lintHeader=/^\S+\.[A-Za-z0-9]+$/.test(body) && workflowLogPathReferences(body,true).length===1?i:-1;
  }
 }
 const audit=dependencyAuditEvidence(lines);
 const indexes=[];
 // A noisy lint block must not crowd earlier compiler/test failures out
 // of the bounded focus. Retain one representative error per file block.
 const lintIndexes=[];
 // Distinct failed suites are stronger evidence than generic assertions
 // echoed by passing tests or by the runner's final error annotations.
 const testIndexes=[];
 const seenTestFiles=new Set();
 const seenLintHeaders=new Set();
 for(let i=0;i<lines.length;i++){
  if(lintHeaders.has(i)){
   const header=lintHeaders.get(i);
   if(!seenLintHeaders.has(header)){
    seenLintHeaders.add(header);
    lintIndexes.push(i);
   }
   continue;
  }
  if(testFileFailure.test(lines[i])){
   const body=lines[i].replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '').trim();
   const file=/^FAIL\s+(\S+)/.exec(body)?.[1];
   const path=file && workflowLogPathReferences(file,true)[0];
   if(path){
    if(!seenTestFiles.has(path)){seenTestFiles.add(path);testIndexes.push(i);}
    continue;
   }
  }
  if(i===audit?.index || /##\[error\]|(?:^|\s)(?:ERROR|FAIL|FAILED):|❌|ELIFECYCLE|Process completed with exit code [1-9]/i.test(lines[i]) || rawErrorCommand.test(lines[i]) || tapFailure.test(lines[i]) || testFileFailure.test(lines[i]) || compilerFailure.test(lines[i]) || moduleFailure.test(lines[i]) || runtimeFailure.test(lines[i]) || pythonTraceback.test(lines[i])) indexes.push(i);
 }
 const selected=new Set();
 const extra=new Set();
 // The first failure anchors the excerpt: later steps can echo diagnostic
 // text (fixtures, summaries) that must not displace the root evidence.
 const boundedFocus=(entries,count)=>count===0?[]:entries.length<=count?entries:
  count===1?[entries[0]]:[entries[0],...entries.slice(-(count-1))];
 // Reserve up to four distinct suite anchors without excluding the first
 // general failure or the mapped lint evidence. Context remains optional.
 const testFocus=boundedFocus(testIndexes,Math.min(testIndexes.length,4));
 const primarySlots=8-testFocus.length-(lintIndexes.length?1:0);
 const primaryFocus=boundedFocus(indexes,Math.min(primarySlots,indexes.length));
 const focus=[...testFocus,...primaryFocus,...boundedFocus(lintIndexes,8-testFocus.length-primaryFocus.length)];
 for(const index of focus){
  if(testFocus.includes(index)){
   selected.add(index);
   for(let j=index+1;j<=Math.min(lines.length-1,index+8);j++) extra.add(j);
   continue;
  }
  // Preserve the original context budget for every recognized failure.
  const after=(tapFailure.test(lines[index])||moduleFailure.test(lines[index])||runtimeFailure.test(lines[index])||pythonTraceback.test(lines[index]))?8:2;
  for(let j=Math.max(0,index-2);j<=Math.min(lines.length-1,index+after);j++) selected.add(j);
  if(testFileFailure.test(lines[index])){
   for(let j=index+3;j<=Math.min(lines.length-1,index+8);j++) extra.add(j);
  }
 }
 for(const i of selected) if(lintHeaders.has(i)) selected.add(lintHeaders.get(i));
 if(audit) selected.add(audit.index);
 let auditLines=[];
 const render=(selection,included=auditLines)=>(selection.size?[...selection].sort((a,b)=>a-b).flatMap(i=>i===audit?.index?[...included,lines[i]]:[lines[i]]):lines.slice(-12)).join('\n')
  .replace(/Bearer\s+\S+/gi,'Bearer [redacted]')
  .replace(/(?:ghp_|ghs_|github_pat_)[A-Za-z0-9_]+/g,'[redacted-token]')
  .replace(/(?:api[_-]?key|secret|password|token)\s*[:=]\s*[^\s,;]+/gi,'credential=[redacted]');
 const limit=Math.max(500,Math.min(5000,maxChars));
 // Budget complete, redacted tuples before the final head/tail truncation.
 // The original failure selection and exit receipt have priority.
 let auditOmittedInTruncation=0;
 if(audit){
  const kept=[];
  const withOmissions=entries=>{
   const omitted=audit.lines.length-entries.length;
   return omitted?[...entries,`[dependency audit: ${omitted} tuples omitted by excerpt budget]`]:entries;
  };
  for(const line of audit.lines){
   const candidate=[...kept,line];
   if(render(selected,withOmissions(candidate)).length<=limit) kept.push(line);
  }
  auditLines=withOmissions(kept);
  if(render(selected,auditLines).length>limit){
   // The original diagnostics already consume the budget. Do not insert
   // partial tuples; report the omitted count in the truncation marker.
   auditLines=[];
   auditOmittedInTruncation=audit.lines.length;
  }
 }
 let redacted=render(selected);
 // Additional suite context is optional: it must never displace existing
 // failure evidence. Prefer stack frames when the original selection fits.
 if(!auditOmittedInTruncation && redacted.length<=limit && extra.size){
  const candidates=[...extra].filter(i=>!selected.has(i));
  const stack=/\bat\s+.+:\d+(?::\d+)?\)?\s*$/;
  candidates.sort((a,b)=>Number(stack.test(lines[b]))-Number(stack.test(lines[a]))||a-b);
  for(const i of candidates){
   selected.add(i);
   const candidate=render(selected);
   if(candidate.length<=limit) redacted=candidate;
   else selected.delete(i);
  }
 }
 if(redacted.length<=limit && !auditOmittedInTruncation) return redacted;
 // Long assertion payloads can force the head/tail fallback to cut out
 // explicitly reserved failed-suite headers. Compact individual redacted
 // lines first, retaining every structural diagnostic line verbatim.
 // Audit tuples have their own admission/omission contract.
 if(testFocus.length>1 && !audit && redacted.length>limit){
  const rows=redacted.split('\n');
  const structural=rows.map(line=>{
   const body=line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '').trim();
   // Module-resolution diagnostics contain the exact unresolved specifier.
   return testFileFailure.test(line) || compilerFailure.test(line) ||
    moduleFailure.test(line) || rawErrorCommand.test(line) || /^location:\s/.test(body) ||
    workflowLogPathReferences(body,true).length===1;
  });
  const sizeAt=cap=>rows.reduce((size,line,i)=>size+
   (structural[i]?line.length:Math.min(line.length,cap)),rows.length-1);
  // A module error larger than the entire budget must not displace
  // the reserved suite anchors. Keep exact module lines whenever they
  // fit, otherwise allow the same bounded per-line compaction.
  if(sizeAt(96)>limit){
   for(let i=0;i<rows.length;i++){
    if(moduleFailure.test(rows[i]) && !testFileFailure.test(rows[i])) structural[i]=false;
   }
  }
  // Retain a useful minimum amount of context per nonstructural line.
  // If even that cannot fit, preserve the existing bounded fallback.
  if(sizeAt(96)<=limit){
   let low=96, high=limit;
   while(low<high){
    const mid=Math.ceil((low+high)/2);
    if(sizeAt(mid)<=limit) low=mid;
    else high=mid-1;
   }
   const marker=' …[line omitted]… ';
   return rows.map((line,i)=>{
    if(structural[i] || line.length<=low) return line;
    const available=low-marker.length;
    let end=Math.floor(available/2), start=line.length-(available-end);
    const splits=index=>line.charCodeAt(index-1)>=0xD800 && line.charCodeAt(index-1)<=0xDBFF &&
     line.charCodeAt(index)>=0xDC00 && line.charCodeAt(index)<=0xDFFF;
    if(splits(end)) end--;
    if(splits(start)) start++;
    return line.slice(0,end)+marker+line.slice(start);
   }).join('\n');
  }
 }
 // Unannotated logs also need a valid UTF-16 boundary in the tail fallback.
 const splitsPair=i=>redacted.charCodeAt(i-1)>=0xD800 && redacted.charCodeAt(i-1)<=0xDBFF &&
  redacted.charCodeAt(i)>=0xDC00 && redacted.charCodeAt(i)<=0xDFFF;
 if(!focus.length){
  const start=redacted.length-limit;
  return redacted.slice(start+(splitsPair(start)?1:0));
 }
 // Redact the complete selection before truncating. Reserve space for the
 // earliest diagnostic as well as the final failure/exit receipt.
 const marker=auditOmittedInTruncation?`\n…[workflow evidence omitted; ${auditOmittedInTruncation} dependency audit tuples omitted]…\n`:'\n…[workflow evidence omitted]…\n';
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

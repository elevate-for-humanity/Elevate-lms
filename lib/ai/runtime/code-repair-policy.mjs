import {createHash} from 'node:crypto';
import {extractGoalParts,addressedGoalPartsAfterWrite,missingGoalParts} from '../../devstudio/paris-goal-parts.mjs';
import {isApplicationSourceCorrection,isRegressionTestPath,missingRepairDeliverables} from '../../devstudio/paris-repair-deliverables.mjs';

export const REPAIR_REPOSITORY='elevate-for-humanity/Elevate-lms';
export const REPAIR_WORKFLOW='paris-code-repair.yml';
export function repairFingerprint(operation,category,sha){return `${operation}:${category}:${sha}`;}
/**
 * Dispatch dedup identity for repairs enqueued without an explicit
 * fingerprint or source job (2026-12-10). Previously those fell back to
 * a random UUID, so resubmitting the same repair (e.g. the Dev Studio
 * engineering route without an idempotency key) created a duplicate
 * paris_code_repairs row — and a duplicate agent/task — for the same
 * work. The deterministic goal fingerprint makes the existing
 * onConflict:'fingerprint', ignoreDuplicates upsert dedupe them: same
 * actor + same goal text is the same repair, whoever submits it twice.
 */
export function repairGoalFingerprint(actorId,goal){
 return 'goal:'+createHash('sha256').update(String(actorId??'')+'\n'+String(goal?? '').trim(),'utf8').digest('hex');
}
// Incident identity is the incident itself: its opening unresolved failure
// event (id, falling back to its created_at). The recovery boundary is
// recorded as data (recoveryAnchor), never as identity: the previous scheme
// anchored the fingerprint to the completing event when one was observed and
// to the bare word 'unrecovered' when none was, so an unrecovered incident
// named no event at all, every unrecovered incident of an operation shared
// one fingerprint forever, and a later recovery silently re-keyed the same
// incident. Rows 73134ab8 (studio.engineering.execute, OWNED_MODEL_
// TEMPORARILY_UNAVAILABLE) and cbecc8e9 (ai.stream planner loop) are the
// production proof: both carry ':incident:unrecovered', no source-event link,
// and no surviving runtime event to inspect. An anchor that names the
// opening failure keeps the record recoverable and inspectable for the
// incident's whole life, recovered or not.
export function repairIncidentFingerprint(event){
 return `${event.operation}:${event.failure_category}:incident:${event.incidentAnchor ?? event.recoveryAnchor ?? 'unrecovered'}`;
}
export function eligibleRepairEvents(events){
 const grouped=new Map();
 for(const e of events){
  if(!grouped.has(e.operation))grouped.set(e.operation,[]);
  grouped.get(e.operation).push(e);
 }
 return [...grouped.values()].flatMap(rows=>{
  rows.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  if(rows[0].status!=='failed'||!['quality','unknown'].includes(rows[0].failure_category))return [];
  // A completed operation closes the preceding incident. Historical failures
  // must not become evidence for a new incident after recovery.
  const recovered=rows.findIndex(e=>e.status==='completed');
  const unresolved=recovered<0?rows:rows.slice(0,recovered);
  const failures=unresolved.filter(e=>e.status==='failed'&&['quality','unknown'].includes(e.failure_category));
  if(failures.length<1)return [];
  // failures is newest-first (rows sorted desc): its last entry is the
  // incident's opening failure. That event's identity anchors the incident;
  // the recovery boundary, when one exists in the window, is kept as data.
  const opening=failures[failures.length-1];
  const incidentAnchor=opening.id??opening.created_at;
  return [{...failures[0],incidentAnchor,incidentRecovered:recovered>=0,
   recoveryAnchor:recovered<0?incidentAnchor:rows[recovered].id??rows[recovered].created_at}];
 });
}
export function validationPassed(jobs){
 return jobs.some(j=>j.name==='validate'&&j.status==='completed'&&j.conclusion==='success');
}

/** Stale-base guard for independent validation (owner order, Dec 30,
 * 2026). The in-process gate renders its verdict on the candidate's
 * tree, so a candidate cut from an older main is judged against a base
 * the platform has already moved past: the demonstration repair's
 * first validation failed on a test current main had already fixed,
 * in a candidate whose diff never touched that test. The law, kept
 * pure so it is testable: a candidate already on the current tip
 * validates as-is; a candidate behind the tip is rebased onto the tip
 * by the machinery BEFORE any verdict is consumed, exactly once per
 * candidate head — the rebase stamp binds the head it produced, so a
 * later tip advance cannot start a rebase chase, and the verdict for
 * the rebased head names the base it was actually rendered on; a base
 * that is not an ancestor of the tip at all cannot be merged forward,
 * so it fails into the bounded planner-correction path rather than
 * parking. Unproven base evidence fails closed for the same reason.
 * The receipt always names the base its verdict was rendered
 * against. */
export function candidateValidationBaseDecision({candidateBaseSha,candidateHeadSha,mainTipSha,baseBehindBy,rebaseStamp}={}){
 const base=String(candidateBaseSha??''),head=String(candidateHeadSha??''),tip=String(mainTipSha??'');
 const sha=/^[a-f0-9]{40}$/;
 if(!sha.test(base)||!sha.test(head)||!sha.test(tip))
  return {action:'fail',reason:'VALIDATION_BASE_UNPROVEN',validatedBaseSha:null};
 if(rebaseStamp&&rebaseStamp.forHead===head&&rebaseStamp.toBase===base)
  return {action:'validate',reason:'CANDIDATE_REBASE_ALREADY_APPLIED',validatedBaseSha:base};
 if(base===tip)
  return {action:'validate',reason:'CANDIDATE_ON_CURRENT_MAIN',validatedBaseSha:base};
 if(baseBehindBy===null||baseBehindBy===undefined)
  return {action:'fail',reason:'CANDIDATE_BASE_NOT_ANCESTOR',validatedBaseSha:base};
 if(baseBehindBy>0)
  return {action:'rebase',reason:'CANDIDATE_BASE_BEHIND_MAIN',validatedBaseSha:tip};
 return {action:'validate',reason:'CANDIDATE_ON_CURRENT_MAIN',validatedBaseSha:base};
}
/** The durable in-process validation receipt. It names the base the
 * gate rendered its verdict against (validatedBaseSha) alongside the
 * head, so no verdict can silently belong to a stale base: a reader
 * can always tell which main the candidate was judged on. */
export function inProcessValidationReceipt({status,reason,ciRunId,ciGateJobId,headSha,tests,validatedBaseSha,at}={}){
 return {status,...(reason?{reason}:{}),ciRunId:ciRunId??null,ciGateJobId:ciGateJobId??null,
  headSha,tests:tests??[],validatedBaseSha:validatedBaseSha??null,at:at??new Date().toISOString()};
}
/** Cancelled-gate law for independent validation (owner regime, Dec 30,
 * 2026: cancelled runs auto-rerun until complete). A cancelled CI run —
 * or a cancelled Required Gate job inside a completed run — is not a
 * verdict: it is the platform's own queue being interrupted. The
 * demonstration repair sat in `validating` for hours because the
 * validator had no settleable outcome for a terminally cancelled gate:
 * the gate job never completed, so every cycle answered "not complete"
 * and waited forever. The law, kept pure: while the run is not
 * completed, wait (a machinery rerun in flight lands here, and the
 * fresh verdict is read when it lands); a cancelled run or gate is
 * re-run by the machinery, bounded per candidate head and run by the
 * caller's rerun stamp so a cancellation loop cannot spin forever;
 * when the bound is spent, the cancellation settles as a FAILED
 * validation — the same receipt path a substantive gate failure
 * takes, owned from there by the bounded candidate-ci-correction
 * path — never an indefinite wait. Any other terminal gate
 * conclusion is a real verdict: success passes, everything else
 * fails. A completed run whose gate job is somehow not complete and
 * was not cancelled keeps the honest pending answer. */
export const INPROCESS_CI_RERUN_LIMIT=3;
export function inProcessCiGateDecision({runStatus,runConclusion,gateStatus,gateConclusion,rerunsUsed}={}){
 if(runStatus!=='completed')return {action:'pending',reason:'CI_RUN_IN_PROGRESS'};
 const used=Number.isSafeInteger(rerunsUsed)&&rerunsUsed>0?rerunsUsed:0;
 if(runConclusion==='cancelled'||gateConclusion==='cancelled'){
  if(used>=INPROCESS_CI_RERUN_LIMIT)return {action:'fail',reason:'CI_CANCELLED_RERUN_EXHAUSTED'};
  return {action:'rerun',reason:runConclusion==='cancelled'?'CI_RUN_CANCELLED':'CI_GATE_CANCELLED',
   scope:runConclusion==='cancelled'?'all':'failed',rerunCount:used+1};
 }
 if(gateStatus!=='completed')return {action:'pending',reason:'CI_GATE_NOT_COMPLETE'};
 if(gateConclusion==='success')return {action:'passed',reason:'CI_GATE_PASSED'};
 return {action:'failed',reason:'CI_GATE_FAILED'};
}
/** The identity of a crew convergence record: the candidate head plus
 * each lane's piece (task, status, verdict). The drive re-reads the
 * lanes' latest tasks every cycle; when the signature is unchanged,
 * the convergence is the SAME record, and re-recording it — a fresh
 * verification write, a fresh set of lane-verdict governance events,
 * a fresh updated_at and lease renewal — is the self-refreshing cycle
 * that kept the demonstration repair looking alive for hours while it
 * waited on a terminally cancelled gate: 48 identical lane-verdict
 * events per lane, each one re-stamping the row the stall timeouts
 * read. An unchanged convergence must be recorded zero additional
 * times, so a validation wait goes silent and the silence is what the
 * in-flight timeout measures. */
export function parisCrewConvergenceSignature(convergence,headSha){
 const pieces=(Array.isArray(convergence?.pieces)?convergence.pieces:[])
  .map(p=>[String(p?.lane??''),String(p?.taskId??''),String(p?.status??''),String(p?.verdict??'')].join(':'))
  .sort().join('|');
 return `v1:${String(headSha??'')}:${pieces}`;
}
/** Bounded validation wait (the second half of the cancelled-gate
 * root fix, Dec 30, 2026). A 'pending' validation answer was stateless:
 * no first-seen stamp, no counter, no deadline — so nothing could ever
 * age out of it while the drive kept cycling. The validator now stamps
 * the wait once per (candidate head, pending reason); the same reason
 * on the same head past the limit settles as a FAILED validation
 * receipt (VALIDATION_WAIT_EXHAUSTED:<reason>) on the same path a
 * substantive gate failure takes. A changed head or a changed reason
 * is a new wait and re-stamps. The machinery rerun path has its own
 * bound (inProcessCiGateDecision) and does not ride this stamp.
 *
 * Live-run exemption (owner directive, Dec 31, 2026 — repair
 * 930e4006): a wait whose CI run EXISTS and has not reached a terminal
 * state is not a verdict clock. The Dec 31 proof repair's candidate
 * CI legitimately needed ~1h49m of queue + build + test time; the
 * one-hour exhaustion convicted it twice with reason
 * VALIDATION_WAIT_EXHAUSTED:CI_RUN_IN_PROGRESS (receipts 22:56:18Z
 * and 23:09:30Z on head b3913e44, the second on a wait stamp inherited
 * from the previous run because the stamp keys on (head, reason), not
 * on the run) while every completed job on that head was successful.
 * So when the caller can name the CI run it is waiting on
 * (ciRunInProgress), the wait never exhausts: the repair stays in its
 * waiting state and the run's own terminal state renders the verdict.
 * A CI run or job that hangs is surfaced by the stall machinery
 * reading this stamp and the row's silence — never by converting the
 * wait into a candidate failure. Exhaustion survives only for a wait
 * with no live CI run behind it (CI_RUN_NOT_YET_VISIBLE past the
 * limit: the run the machinery dispatched never appeared at all). */
export const INPROCESS_VALIDATION_WAIT_LIMIT_MS=3600000;
export function inProcessValidationWaitDecision({stamp,headSha,reason,now,ciRunInProgress}={}){
 const t=Number.isFinite(now)?now:Date.now();
 if(!stamp||stamp.forHead!==headSha||stamp.reason!==reason)
  return {action:'stamp',since:new Date(t).toISOString()};
 const since=Date.parse(stamp.since??'');
 if(!Number.isFinite(since))return {action:'stamp',since:new Date(t).toISOString()};
 if(ciRunInProgress===true)return {action:'wait',waitedMs:t-since};
 if(t-since>=INPROCESS_VALIDATION_WAIT_LIMIT_MS)
  return {action:'exhaust',reason:'VALIDATION_WAIT_EXHAUSTED',waitedMs:t-since};
 return {action:'wait',waitedMs:t-since};
}

/** Bounded-wait law for the release-reconciliation waits (cycling
 * class root fix, Dec 30, 2026 — the validation wait's doctrine,
 * generalized): a wait is identified by a KEY (the target it waits on
 * plus the signature of what is failing). The first cycle of a wait
 * stamps {key, since} ONCE; an unchanged wait inside its limit writes
 * NOTHING — a waiting loop must never refresh the freshness signals
 * (updated_at, lease) that stall detection reads. That self-refresh
 * is the exact mechanism that parked the demonstration repair in
 * `validating` for hours, and the same shape lived in the verifying
 * branch: the runtime-evidence wait rewrote the row on every monitor
 * tick (fresh probe timestamps, fresh updated_at) with no stamp and
 * no bound, while the verifying stall leg reads updated_at and the
 * stall settler defers for verifying rows — so a release whose
 * origins never served the target SHA cycled forever. A changed key
 * is a new wait and re-stamps. Past the limit the wait SETTLES
 * through the caller's terminal path — never another cycle. */
export const VERIFYING_RUNTIME_WAIT_LIMIT_MS=3600000;
export const VERIFYING_COURSE_WAIT_LIMIT_MS=4*3600000;
export function parisBoundedWaitDecision({stamp,key,now,limitMs}={}){
 const t=Number.isFinite(now)?now:Date.now();
 const limit=Number.isFinite(limitMs)&&limitMs>0?limitMs:3600000;
 if(!stamp||stamp.key!==key||typeof stamp.since!=='string')
  return {action:'stamp',key,since:new Date(t).toISOString()};
 const since=Date.parse(stamp.since);
 if(!Number.isFinite(since))return {action:'stamp',key,since:new Date(t).toISOString()};
 if(t-since>=limit)return {action:'exhaust',key,since:stamp.since,waitedMs:t-since};
 return {action:'wait',key,since:stamp.since,waitedMs:t-since};
}

/** Completion accounting for a pre-built candidate that never passed through
 * the owned planner. The planner stages only after its own deliverable and
 * goal-part gates pass; a stored candidate of a foreign kind carrying branch
 * evidence must prove the same accounting against its actual compare diff
 * before it may enter validation. Only additions in a surviving file
 * represent the content of a create or replacement write.
 * An incomplete accounting fails closed (the repair blocks) — this gate can
 * refuse a bypass, never manufacture a completion. */
export function prebuiltCandidateCompletion(goal, files) {
 const parts = extractGoalParts(goal);
 let addressed = new Set();
 const changedFiles = new Set();
 const newRegressionTests = new Set();
  for (const file of Array.isArray(files) ? files : []) {
   if (!file || typeof file.filename !== 'string' || !file.filename ||
       !['added', 'modified', 'changed', 'renamed', 'copied'].includes(file.status) ||
       typeof file.patch !== 'string') continue;
   // GitHub compare file patches contain unified diff hunks. Headers and
   // context can name the target even when the candidate never changed it.
   const addedLines = [];
   let inHunk = false;
   for (const line of file.patch.split(/\r?\n/)) {
    if (line.startsWith('@@ ')) inHunk = true;
    else if (inHunk && line.startsWith('+')) addedLines.push(line.slice(1));
   }
   const text = addedLines.join('\n');
   if (!text.trim()) continue;
  changedFiles.add(file.filename);
   const write = {type: file.status === 'added' ? 'create' : 'replace', path: file.filename, text};
  if (write.type === 'create' && isRegressionTestPath(file.filename)) newRegressionTests.add(file.filename);
  addressed = addressedGoalPartsAfterWrite(parts, addressed, write);
 }
 return {
  declaredParts: parts.length,
  unaddressedParts: missingGoalParts(parts, addressed).map(part => part.number),
  deliverablesMissing: missingRepairDeliverables(changedFiles, newRegressionTests),
 };
}
function latestDeploymentRun(runs,sha,deployment){
 const actual=runs.filter(run=>run.head_sha===sha&&(run.path?run.path===`.github/workflows/${deployment.workflow}`:run.name===deployment.name)&&
  run.event==='workflow_dispatch');
 // A rerun keeps its original id/created_at. Use the current attempt's start
 // before identity so a later attempt cannot reuse an older deployment result.
 if(deployment.workflow==='deploy-google-course-worker.yml')return originalCourseWorkerDeploymentRun(actual,sha);
 const attemptTime=run=>Date.parse(run.run_started_at??run.created_at)||0;
 return actual.sort((left,right)=>attemptTime(right)-attemptTime(left)||
  (Number(right.id)||0)-(Number(left.id)||0)||
  (Number(right.run_attempt)||0)-(Number(left.run_attempt)||0))[0];
}
export function originalCourseWorkerDeploymentRun(runs,sha){
 const canonical=runs.filter(run=>run.head_sha===sha&&run.event==='workflow_dispatch'&&
  (run.path?run.path==='.github/workflows/deploy-google-course-worker.yml':run.name==='Deploy Google Course Builder on source changes')&&
  Number.isSafeInteger(run.id)&&run.id>0);
 const owner=canonical.reduce((id,run)=>Math.min(id,run.id),Infinity);
 return canonical.filter(run=>run.id===owner).sort((a,b)=>(b.run_attempt||1)-(a.run_attempt||1))[0];
}
export function hasVerifiedCourseDeploymentJobs(inventory){
 const {jobs,total_count}=inventory??{};
 if(!Array.isArray(jobs)||!Number.isSafeInteger(total_count)||total_count!==jobs.length)return false;
 if(!['admission','authoring-access','build','deploy'].every(name=>jobs.filter(job=>job.name===name).length===1&&
   jobs.some(job=>job.name===name&&job.status==='completed'&&job.conclusion==='success')))return false;
 return jobs.find(job=>job.name==='deploy')?.steps?.some(step=>
  step.name==='Verify all five deployed worker image digests and runtime identities'&&step.status==='completed'&&step.conclusion==='success')===true;
}
export function canonicalCourseControllerRun(runs,sha,ownerRunId){
 return runs.filter(run=>run.head_sha===sha&&run.event==='workflow_dispatch'&&run.head_branch==='main'&&
  run.path==='.github/workflows/release-approved-google-web.yml'&&run.head_repository?.full_name===REPAIR_REPOSITORY&&
  Number.isSafeInteger(run.id)&&run.id>0&&(ownerRunId===undefined||run.id===ownerRunId)).sort((a,b)=>b.id-a.id||(b.run_attempt||1)-(a.run_attempt||1))[0];
}
export function inspectControlledCourseJobs(inventory){
 const {jobs,total_count}=inventory??{};
 if(!Array.isArray(jobs)||!Number.isSafeInteger(total_count)||total_count!==jobs.length)return {state:'invalid'};
 const good=job=>job?.status==='completed'&&job.conclusion==='success';
 const exact=name=>{const found=jobs.filter(job=>job.name===name);return found.length===1?found[0]:null;};
 if(!good(exact('schema / supabase-migrations'))||!good(exact('release')))return {state:'pending'};
 const compatible=exact('course-source-compatible'), deploy=exact('course / deploy');
 const native=['course / admission','course / build','course / deploy'];
 if(good(compatible)&&native.every(name=>!exact(name)||exact(name).conclusion==='skipped')
   && compatible.steps?.some(step=>step.name==='Record exact source compatibility without a worker rebuild'&&good(step)))
  return {state:'passed',kind:'same-worker-source',jobId:compatible.id};
 if(good(deploy)&&native.every(name=>good(exact(name)))&&(!compatible||compatible.conclusion==='skipped')
   && deploy.steps?.some(step=>step.name==='Verify all five deployed worker image digests and runtime identities'&&good(step)))
  return {state:'passed',kind:'exact-worker-deployment',jobId:deploy.id};
 if((deploy?.status==='completed'&&!['success','skipped'].includes(deploy.conclusion))||
    (compatible?.status==='completed'&&!['success','skipped'].includes(compatible.conclusion)))return {state:'failed'};
 return {state:'pending'};
}
export function repairDeploymentState(runs,sha,deployments=REPAIR_DEPLOYMENTS){
 const latest=deployments.map(deployment=>latestDeploymentRun(runs,sha,deployment));
 if(latest.some(run=>run?.status==='completed'&&run.conclusion!=='success'))return 'failed';
 return latest.every(run=>run?.status==='completed'&&run.conclusion==='success')?'passed':'pending';
}

export function canRetryRepair(repair){return repair.status==='blocked'&&repair.verification?.reconciliation?.replay!==false&&repair.attempt_count<2&&!repair.release_sha&&((Boolean(repair.candidate?.branch?.sha)&&/PATCH_OR_VALIDATION_FAILED|REPAIR_WORKFLOW_failure/.test(repair.error_code??''))||(!repair.candidate?.branch?.sha&&/^REPAIR_DISPATCH_FAILED$/.test(repair.error_code??'')));}

/** Retry at most once after verified owned-model recovery. Never replay a
 * source-linked course defect, released candidate, or retired incident. */
/** The repair credential was refused at branch creation (POST /git/refs):
 * the configured GitHub App or token cannot create branches in the repair
 * repository. The stored error carries this exact code prefix. */
export function isGithubAppBranchFailure(repair) {
 return /^GITHUB_APP_403_BRANCH(?::|\s|$)/.test(String(repair?.error_code??''));
}

/** A single historical, SOURCE-FREE credential failure may retry only after
 * a fresh GitHub App write-permission and repository/workflow read preflight.
 * This predicate grants no authority itself and never resets attempt counts. */
export function canRetryVerifiedGithubAppRepair(repair) {
 if (repair?.status==='blocked' && repair.attempt_count===1 &&
  !repair.source_job_id && !repair.release_sha && !repair.candidate?.branch?.sha &&
  repair.verification?.reconciliation?.replay!==false &&
  /^(?:PARIS_PATCH_FAILED: )?(?:GitHub API (?:401|403) for \/(?:git\/ref|contents\/)|GitHub code search failed: 401|GITHUB_BRANCH_AUTHORITY_CHECK_HTTP_403$)/i
   .test(String(repair.error_code??''))) return true;
 // The branch-creation wall is the same credential failure, proven at the
 // first repository write: prepare staged no branch, candidate or release.
 // Admit it on the same first-attempt terms, source-linked or not — the
 // queue scan revalidates any linked source before a claim — but only the
 // monitor's proven Contents write authority (not read alone) may revive
 // this class.
 if (repair?.status==='blocked' && repair.attempt_count===1 &&
  !repair.release_sha && !repair.candidate?.branch?.sha &&
  repair.verification?.reconciliation?.replay!==false &&
  isGithubAppBranchFailure(repair)) return true;
 // Audited third attempt (Elizabeth's blanket fix order, 2026-11-25;
 // migration 20261125221500): a repair whose TWO attempts both died on
 // infrastructure before any write — the second at this same credential
 // wall — may be revived once, on the same proven-write preflight, whether
 // source-free or source-linked. Every recorded failure must be
 // infrastructure-class, no branch was ever produced, nothing was
 // released, and this recovery may be consumed only once.
 return repair?.status==='blocked' && repair.attempt_count===2 &&
  !repair.release_sha && !repair.candidate?.branch?.sha &&
  repair.verification?.reconciliation?.replay!==false &&
  isGithubAppBranchFailure(repair) &&
  hasOnlyInfrastructureAttemptFailures(repair) &&
  !repair.attempt_history?.some(entry=>entry?.retryReason==='verified-github-app-recovery');
}

/** Failures recorded by this repair system that occur BEFORE any repository
 * write: the GitHub App credential wall itself, an owned-model outage (the
 * healthy-provider vocabulary), and the OwnEngine provider's protected
 * boundary refusal. Anything else — a produced patch, a validation outcome,
 * a provider code failure — is a real attempt outcome and fails closed. */
export function isInfrastructureRepairFailure(error) {
 const value=String(error??'');
 return /^GITHUB_APP_403_BRANCH(?::|\s|$)/.test(value) ||
  /^PARIS_PATCH_FAILED: OWNED_MODEL_TEMPORARILY_UNAVAILABLE:(?:request_failed|model_unavailable)$/.test(value) ||
  /^PARIS_OWN_ENGINE_PROTECTED_REPAIR_BOUNDARY$/.test(value) ||
  // Dual-read: rows settled before the rename carry the legacy code.
  /^PARIS_OPENHANDS_PROTECTED_REPAIR_BOUNDARY$/.test(value);
}

/** The namespaced code for an attempt that died on a transport timeout or
 * abort before producing anything. The prepare path historically stored
 * the raw AbortError message ('The operation was aborted due to timeout')
 * as paris_code_repairs.error_code; no settled rule recognises a raw
 * message, so such rows were invisible to the backlog classifier. */
export const PARIS_REPAIR_TIMEOUT_ERROR_CODE='PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT';

const RAW_TRANSPORT_ABORT_MESSAGE=/^(?:the operation was aborted(?: due to timeout)?|the user aborted a request)\.?$/i;

/** Map a raw transport message found in an error_code to its namespaced
 * code, or null when the value is not a known raw transport message.
 * Anchored and fail-closed: anything else returns null untouched. */
export function normaliseRawTransportErrorCode(errorCode) {
 const value=String(errorCode??'').trim().replace(/^PARIS_PATCH_FAILED\s*[:/]\s*/, '');
 return RAW_TRANSPORT_ABORT_MESSAGE.test(value)?PARIS_REPAIR_TIMEOUT_ERROR_CODE:null;
}

/** The error_code to store for a failed repair attempt. Namespaced codes
 * pass through unchanged (truncated to the stored width, as before); a
 * raw abort/timeout — recognised by the error's name or by its message —
 * is stored as PARIS_REPAIR_TIMEOUT_ERROR_CODE instead of the raw
 * Error.message, so the stored code is always a code. */
export function namespacedParisRepairErrorCode(error) {
 const message=String(error instanceof Error?error.message:error??'');
 if((error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError'))||
  normaliseRawTransportErrorCode(message)!==null) return PARIS_REPAIR_TIMEOUT_ERROR_CODE;
 return message.slice(0,500);
}

/** Every recorded failure of a repair — each attempt_history entry plus the
 * current error_code — is infrastructure-class, and no history entry
 * evidences a produced branch. A missing or unclassifiable history cannot
 * prove both attempts died before any write, so it fails closed. */
export function hasOnlyInfrastructureAttemptFailures(repair) {
 const history=repair?.attempt_history;
 if (!Array.isArray(history) || history.length===0) return false;
 // 'dispatch-claimed' entries are lifecycle records the claim writes
 // about itself (Dec 24, 2026); they are not failure evidence and must
 // not decide this predicate either way. Every actual failure record
 // still has to be infrastructure-class, exactly as before.
 const failures=history.filter(entry=>entry?.event!=='dispatch-claimed');
 if (failures.length===0) return false;
 if (!failures.every(entry=>typeof entry?.error==='string' &&
   isInfrastructureRepairFailure(entry.error) && !entry?.sha)) return false;
 return isInfrastructureRepairFailure(repair?.error_code);
}

/**
 * Stall watchdog (owner order, Dec 27, 2026 21:03 ET — "use our
 * autopilots for help, keep them moving"): a repair whose phase died
 * because the owned model was not ready is never written off. The BARE
 * OWNED_MODEL_NOT_READY shape (the resume gate's verdict, whose status
 * detail the thrown code drops — the Dec 27 crew-run deaths, where the
 * model was simply busy or cold) is eligible for this recovery exactly
 * like the transient shapes: the resume path fires only after a fresh
 * probe verifies the provider healthy in the same tick, so a genuinely
 * broken configuration (whose probe still fails) never requeues — the
 * probe is the gate, this predicate only makes the row eligible for it.
 * Suffixed verdicts (OWNED_MODEL_NOT_READY:authentication_failed and
 * kin) stay excluded: those name configuration truth, not load.
 */
export function canRetryHealthyProviderRepair(repair){
 return repair.status==='blocked' &&
  repair.attempt_count===1 &&
  !repair.release_sha &&
  !repair.candidate?.branch?.sha &&
  repair.verification?.reconciliation?.replay!==false &&
  (/^PARIS_PATCH_FAILED: Configured AI provider "elevate" failed;.*(?:aborted due to timeout|timed out)$/i.test(repair.error_code??'') ||
   /^PARIS_PATCH_FAILED: OWNED_MODEL_TEMPORARILY_UNAVAILABLE:(?:request_failed|model_unavailable)$/.test(repair.error_code??'') ||
   /^PARIS_PATCH_FAILED: PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE$/.test(repair.error_code??'') ||
   /^PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY$/.test(repair.error_code??'') ||
   // A GitHub transport exhaustion is the same transient class as the
   // provider shapes above (the phase classifier already treats it as
   // resumable, 503), but a repair that settled blocked under it
   // matched no recovery class and the backlog classifier's unknown-
   // detail rule held it in manual_review forever. The recovery's own
   // preflight (owned-model health plus a verified GitHub identity)
   // is the gate; this only makes the row eligible for it, on the
   // same first-attempt, no-candidate terms as every shape here.
   /^PARIS_PATCH_FAILED: PARIS_GITHUB_TRANSPORT_FAILURE$/.test(repair.error_code??'') ||
   repair.error_code === 'PARIS_PATCH_FAILED: Owned model connection is unavailable. Verify the selected private CPU endpoint before retrying.');
}

/** One recovery for the former CPU context cap, only before any repository
 * write. Retain attempt history; a second context failure requires diagnosis. */
export function canResumeContextBudgetRepair(repair) {
 const checkpoint=repair.candidate?.checkpoint;
 return repair.status==='blocked' && [1,2].includes(repair.attempt_count) &&
  (repair.attempt_count<2 || repair.source_job_id == null) &&
  !repair.release_sha && !repair.candidate?.branch &&
  repair.verification?.reconciliation?.replay!==false &&
  !repair.attempt_history?.some(entry=>entry.retryReason==='bounded-context-budget-recovery') &&
  /^PARIS_PATCH_FAILED: PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT$/.test(repair.error_code??'') &&
  (!repair.candidate || (repair.candidate.kind==='planner-checkpoint' && checkpoint &&
   checkpoint.writes===0 && checkpoint.commits?.length===0 && checkpoint.changedFiles?.length===0 &&
   checkpoint.headSha===checkpoint.baseSha && !checkpoint.complete));
}

// Only a read-only checkpoint created before the CPU editing budget changed
// may resume a second time. Require evidence from that repair's own model call.
export function canResumeLegacyCpuEdit(repair, events, tier) {
 const checkpoint = repair.candidate?.checkpoint;
 if (tier !== 'cpu' || repair.status !== 'blocked' || repair.attempt_count !== 2 ||
     repair.source_job_id || repair.release_sha || repair.candidate?.branch ||
     repair.candidate?.kind !== 'planner-checkpoint' || !checkpoint || checkpoint.boundedCpuEdits ||
     checkpoint.complete || checkpoint.writes !== 0 || checkpoint.commits?.length !== 0 ||
     checkpoint.changedFiles?.length !== 0 || checkpoint.headSha !== checkpoint.baseSha ||
     !Number.isInteger(checkpoint.nextTurn) || checkpoint.nextTurn >= 14 ||
     !checkpoint.observations?.some(value => typeof value === 'string' && value.startsWith('READ ')) ||
     repair.verification?.reconciliation?.replay === false ||
     !/^PARIS_PATCH_FAILED: Configured AI provider "elevate" failed;.*(?:aborted due to timeout|timed out)$/i.test(repair.error_code ?? '')) return false;
 const preflight = repair.verification?.providerRecoveryPreflight;
 if (!preflight?.ownedModelVerified || !preflight.githubRepositoryRead || !preflight.workflowEnabled) return false;
 const since = Date.parse(preflight.checkedAt);
 return events.some(event => event.correlation_id === repair.id && event.operation === 'ai.chat' &&
  event.provider === 'elevate' && event.status === 'failed' && event.failure_category === 'transient' &&
  event.duration_ms >= 200000 && Date.parse(event.created_at) >= since);
}

export const REPAIR_DEPLOYMENTS=[
 {name:'Deploy Admin',workflow:'deploy-admin.yml'},
 {name:'Deploy LMS automatically on Google',workflow:'deploy-google-lms-trigger.yml'},
 {name:'Deploy Google Marketing on trigger',workflow:'deploy-google-marketing-trigger.yml'},
 {name:'Deploy Google Course Builder on source changes',workflow:'deploy-google-course-worker.yml'},
];
/** One release at a time; accepted dispatches remain pending until observed. */
export function nextRepairDeployment(runs,sha,requested=[],deployments=REPAIR_DEPLOYMENTS) {
 for(const deployment of deployments){
  const latest=latestDeploymentRun(runs,sha,deployment);
  if(latest?.status==='completed'&&latest.conclusion==='success')continue;
  if(latest||requested.includes(deployment.workflow))return null;
  return deployment.workflow;
 }
 return null;
}

/** Accepted dispatch intent is not a deployment receipt. Bound that wait while
 * preserving the intent: replay could duplicate a request accepted upstream. */
export function unobservedRepairDeployment(runs,sha,requested=[],requestedAt={},fallbackAt,now=Date.now(),deployments=REPAIR_DEPLOYMENTS) {
 for(const deployment of deployments){
  if(!requested.includes(deployment.workflow)||latestDeploymentRun(runs,sha,deployment))continue;
  const started=Date.parse(requestedAt[deployment.workflow]??fallbackAt);
  if(Number.isFinite(started)&&now-started>=30*60*1000)return deployment.workflow;
 }
 return null;
}

/**
 * Worker generations are transient; the build and unresolved defect are durable.
 * A replacement job must not erase a code repair while the same failure persists.
 * Never repair a published/archived build or a resolved defect.
 */
export function courseDefectDisposition({source,latest,build}) {
 if (!source || !latest || !build || source.build_id !== latest.build_id || build.id !== source.build_id)
  return 'blocked';
 if (['published','archived'].includes(build.status) || build.profile?.ownerPaused === true)
  return 'blocked';
 if (latest.id === source.id && latest.status === 'failed') return 'repair';
 const text = String(source.last_error ?? '');
 const findings = Array.isArray(build.findings) ? build.findings : [];
 const unresolved = findings.some(f => {
  const candidate=String(f?.code ?? '')+' '+String(f?.message ?? '');
  return /RENDER_FAILED|QUALITY|CUE_NOT_ALIGNED|NARRATION_MISMATCH|MEDIA_SCENE|frozen|replay|visual changes/i.test(candidate);
 });
 // A finished worker is not evidence that its originating code repair was
 // validated, merged, deployed, published or accepted by a learner.
 if (latest.status === 'completed') return 'acceptance_pending';
 // Missing or unrecognized findings cannot prove a defect was resolved.
 // Preserve the incident for evidence review instead of manufacturing success.
 if (!unresolved) return 'evidence_required';
 return ['running','queued','failed'].includes(latest.status) && /quality|render|cue|speech|narration|replay|timeline/i.test(text)
  ? 'repair' : 'blocked';
}

/**
 * Prevent an invalid third dispatch BEFORE Postgres rejects the update.
 * Default budget is two attempts. One source-free third attempt is allowed
 * only for the separately audited recovery categories. Source-linked third
 * attempts remain forbidden EXCEPT Elizabeth's approved narrow exception
 * (2026-11-25): the verified credential recovery of a repair whose every
 * recorded failure was infrastructure-class with zero writes.
 * This never authorizes a new recovery or bypasses owner/source validation.
 */
/** One bounded replay after the planner-loop fix reaches the signed dispatcher.
 * Linked jobs require current-source/build/lease validation in the dispatcher.
 * Never revive retired, released or already retried work.
 */
export function canResumePlannerInspectionRepair(repair) {
 return repair?.status==='blocked' && repair.attempt_count===1 &&
  !repair.release_sha &&
  !repair.candidate?.branch?.sha &&
  repair.verification?.reconciliation?.replay!==false &&
  !repair.attempt_history?.some(entry=>entry?.retryReason==='planner-inspection-fix') &&
  repair.error_code==='PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION';
}

/** The planner-proposal fix merge (PR #3064) is the floor for any zero-write
 * planner resume. Elizabeth's authorization (2026-12-03): the auto-resume may
 * stage only when the serving build — the Admin build that executes the
 * repair engine — descends from this merge. Attempt 3 of the 2026-11-29
 * proof row was consumed by this resume firing on the pre-fix serving build
 * (e12606f9) nineteen minutes before the fix merged; this gate exists so a
 * resume can never again stage on an engine that lacks the fix. */
export const PLANNER_PROPOSAL_FIX_MERGE_SHA='1b8b99348a99bc6b97e38d69d099fff26685ce55';

/** Serving-build proof for the zero-write resume gate. `comparisonStatus` is
 * the GitHub compare status of PLANNER_PROPOSAL_FIX_MERGE_SHA...servingSha:
 * 'ahead' or 'identical' proves the serving build descends from the fix
 * merge. Anything else — a pre-fix build ('behind'), a diverged build, or an
 * unestablished build (no valid SHA, no comparison) — fails closed. */
export function servingBuildCarriesPlannerFix(servingBuild) {
 return /^[a-f0-9]{40}$/.test(String(servingBuild?.sha??'')) &&
  (servingBuild?.comparisonStatus==='ahead'||servingBuild?.comparisonStatus==='identical');
}

/** Settling evidence for the historical planner-loop row cbecc8e9
 * (PARIS_PLANNER_REPEATED_INSPECTION, batch-closed 2026-11-25 with no
 * verdict possible). The defect is a runtime planner behaviour; the only
 * instrument that exercises it is a real claim cycle, and
 * paris_execution_runs held zero rows for the platform's whole life, so no
 * read-only test could settle the record. This predicate names the exact
 * post-execution test, recorded on the row itself as
 * verification.settlingCheck20261224 (PLANNER_LOOP_SETTLING_CHECK_20261224):
 * - 'pending' while no execution run exists, or while the executing
 *   serving build is not proven to descend from the planner-proposal fix
 *   merge (a loop observed on a pre-fix engine settles nothing);
 * - 'reproduced' when any repair created after the first execution run
 *   settled with the repeated-inspection error — the loop still fires on
 *   the fixed engine, and the historical row re-derives as a live repair;
 * - 'not-reproduced' when a fix-carrying execution exists and no such
 *   recurrence was recorded after it.
 * Pure and fail-closed: malformed inputs stay 'pending', never settle. */
export const PLANNER_REPEATED_INSPECTION_ERROR='PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION';
export function plannerLoopSettlingEvidence({executionRuns,repairs,servingBuild}={}) {
 if(!servingBuildCarriesPlannerFix(servingBuild))return {state:'pending',reason:'SERVING_BUILD_NOT_PROVEN_TO_CARRY_PLANNER_FIX'};
 if(!Array.isArray(executionRuns)||executionRuns.length<1)return {state:'pending',reason:'NO_EXECUTION_RUNS'};
 const firstRunAt=Math.min(...executionRuns.map(run=>Date.parse(run?.created_at??'')));
 if(!Number.isFinite(firstRunAt))return {state:'pending',reason:'EXECUTION_RUN_TIME_UNPROVEN'};
 if(!Array.isArray(repairs))return {state:'pending',reason:'REPAIR_EVIDENCE_REQUIRED'};
 const recurrence=repairs.find(repair=>repair?.error_code===PLANNER_REPEATED_INSPECTION_ERROR&&
  Date.parse(repair?.created_at??'')>=firstRunAt);
 return recurrence?{state:'settled',outcome:'reproduced',repairId:recurrence.id??null,firstExecutionAt:new Date(firstRunAt).toISOString()}
  :{state:'settled',outcome:'not-reproduced',firstExecutionAt:new Date(firstRunAt).toISOString()};
}

/** A single audited post-fix replay for a source-free planner that made no
 * repository changes. The original attempts and archived checkpoint are kept.
 * This never authorizes linked course work or a committed candidate.
 * The serving-build proof is mandatory: without it the resume never stages.
 * The replay covers either pre-fix attempt count (1 or 2): the gate's
 * protection is the serving-build proof plus the immutable zero-write
 * checkpoint, not the number of attempts the broken engine already burned.
 * The PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE settle (2026-12-13) is
 * admitted on the same terms: the engine records it only for a planner
 * that completed twice with zero writes — once after its corrective
 * turn — so its checkpoint is the same immutable zero-write shape. The
 * planner's stated reason may follow the code in the stored error_code;
 * the suffix is evidence and does not affect admission.
 */
export function canResumeZeroWritePlannerRepair(repair,servingBuild) {
 const checkpoint=repair?.candidate?.checkpoint;
 return servingBuildCarriesPlannerFix(servingBuild) &&
  repair?.status==='blocked' && [1,2].includes(repair.attempt_count) &&
  repair.source_job_id==null && !repair.release_sha &&
  repair.candidate?.kind==='planner-checkpoint' && checkpoint &&
  checkpoint.complete===false && checkpoint.writes===0 &&
  Array.isArray(checkpoint.commits) && checkpoint.commits.length===0 &&
  Array.isArray(checkpoint.changedFiles) && checkpoint.changedFiles.length===0 &&
  checkpoint.headSha===checkpoint.baseSha &&
  repair.verification?.reconciliation?.replay!==false &&
  !repair.attempt_history?.some(entry=>entry?.retryReason==='zero-write-planner-v2') &&
  // PARIS_PLANNER_NO_WRITE_PROGRESS (the write-progress gate's settle,
  // 2026-12-11), PARIS_PLANNER_REPEATED_INVALID_ACTION and
  // PARIS_PLANNER_NO_PROGRESS (the general no-progress cutoff, Item 5,
  // 2026-12-28) settle with the same immutable zero-write checkpoint
  // shape this class exists for, but were never admitted: their rows
  // matched no recovery class, the backlog classifier returned
  // manual_review for the unlisted details, and the auto-advance gate
  // then held them blocked indefinitely. Admission is safe on the same
  // terms as the codes above — the predicate's own guards (zero-write
  // checkpoint, attempts 1-2, no release, no replay=false, the class's
  // single-retry marker, and the serving-build proof) do the work; the
  // error code only names which gate settled the session.
  (/^PARIS_PATCH_FAILED: PARIS_(?:PLANNER_REPEATED_INSPECTION|REPAIR_PLANNING_DEADLINE_REACHED|PLANNER_NO_WRITE_PROGRESS|PLANNER_REPEATED_INVALID_ACTION|PLANNER_NO_PROGRESS)$/.test(repair.error_code??'') ||
   /^PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE(?:: .*)?$/.test(repair.error_code??''));
}

/** The planner targeting fix (barred-edit registry + goal-part completion
 * gate) is the floor for the attempt-3 resume class below. This constant
 * MUST be set to that fix's merge sha (PR #3162) before the class can
 * admit anything: while it holds any non-SHA value the serving-build
 * proof fails closed and the predicate can never return true, so staging
 * or even merging this class early cannot fire the last attempt. */
export const PLANNER_TARGETING_FIX_MERGE_SHA='13f8cf5af606f770021af6270589b97a3e53e634';

/** Serving-build proof for the attempt-3 resume class. `comparisonStatus`
 * is the GitHub compare status of PLANNER_TARGETING_FIX_MERGE_SHA...servingSha:
 * 'ahead' or 'identical' proves the serving build descends from the
 * targeting fix merge. A placeholder merge sha, a pre-fix build, a
 * diverged build, or an unestablished build all fail closed. */
export function servingBuildCarriesTargetingFix(servingBuild, mergeSha = PLANNER_TARGETING_FIX_MERGE_SHA) {
 return /^[a-f0-9]{40}$/.test(String(mergeSha??'')) &&
  /^[a-f0-9]{40}$/.test(String(servingBuild?.sha??'')) &&
  (servingBuild?.comparisonStatus==='ahead'||servingBuild?.comparisonStatus==='identical');
}

/** ONE audited third attempt for the 2026-12-03 production proof row —
 * fingerprint-scoped to that row alone, so the class cannot sweep in any
 * other repair. Both prior attempts are accounted for: attempt 1 died on
 * the planning deadline, attempt 2 was the audited zero-write replay
 * (zero-write-planner-v2) on the circuit-breaker engine and settled
 * PARIS_PLANNER_STRATEGY_EXHAUSTED with an immutable zero-write
 * checkpoint (breaker evidence: strategyStop stops >= 3, the
 * STRATEGY_STOP_LIMIT in paris-edit-recovery.mjs). The resume stages
 * only on a serving build proven to descend from the planner targeting
 * fix merge, and only once: a row already carrying this class's retry
 * marker never re-enters. The barred-repeat settle
 * (PARIS_PLANNER_BARRED_EDIT_REPEAT) is deliberately NOT covered — a
 * row that reaches it has already consumed the targeting fix's own
 * fail-fast, which is a different decision for the owner, not this
 * class. Dispatch of the resumed attempt remains governed by
 * canDispatchParisRepairAttempt (satisfied at count 2 by the recorded
 * zero-write-planner-v2 recovery entry).
 */
export function canResumeStrategyExhaustedPlannerRepair(repair, servingBuild, mergeSha = PLANNER_TARGETING_FIX_MERGE_SHA) {
 const checkpoint=repair?.candidate?.checkpoint;
 return servingBuildCarriesTargetingFix(servingBuild, mergeSha) &&
  repair?.fingerprint==='proof:business-admin-video-queue-claim-20261203' &&
  repair?.status==='blocked' && repair.attempt_count===2 &&
  repair.source_job_id==null && !repair.release_sha &&
  repair.candidate?.kind==='planner-checkpoint' && checkpoint &&
  checkpoint.complete===false && checkpoint.writes===0 &&
  Array.isArray(checkpoint.commits) && checkpoint.commits.length===0 &&
  Array.isArray(checkpoint.changedFiles) && checkpoint.changedFiles.length===0 &&
  checkpoint.headSha===checkpoint.baseSha &&
  Number.isInteger(checkpoint.strategyStop?.stops) && checkpoint.strategyStop.stops>=3 &&
  repair.error_code==='PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED' &&
  repair.verification?.reconciliation?.replay!==false &&
  Array.isArray(repair.attempt_history) &&
  repair.attempt_history.some(entry=>entry?.retryReason==='zero-write-planner-v2') &&
  !repair.attempt_history.some(entry=>entry?.retryReason==='strategy-exhausted-targeting-v3');
}

/** The planner deliverable fix (deliverable gate + deliverable-completion
 * extension in paris-action-loop.mjs / paris-code-engineer.ts) is the floor
 * for the resume class below. This constant MUST name a main commit that
 * carries that fix before the class can admit anything: while it holds
 * any non-SHA value the serving-build proof fails closed and the
 * predicate can never return true, so landing the class early cannot
 * resume a repair onto an engine that lacks the fix. */
export const PLANNER_DELIVERABLE_FIX_MERGE_SHA='fdc2824c15074b91eaeb3217aeecb0447d3f2961';

/** Serving-build proof for the deliverable-gate resume class. Same idiom
 * as the zero-write and targeting classes: the GitHub compare status of
 * PLANNER_DELIVERABLE_FIX_MERGE_SHA...servingSha must be 'ahead' or
 * 'identical'. A placeholder merge sha, a pre-fix build, a diverged build
 * or an unestablished build all fail closed. */
export function servingBuildCarriesDeliverableFix(servingBuild, mergeSha = PLANNER_DELIVERABLE_FIX_MERGE_SHA) {
 return /^[a-f0-9]{40}$/.test(String(mergeSha??'')) &&
  /^[a-f0-9]{40}$/.test(String(servingBuild?.sha??'')) &&
  (servingBuild?.comparisonStatus==='ahead'||servingBuild?.comparisonStatus==='identical');
}

/** ONE audited resume for a planner that starved at the deliverables
 * gate (patch-gate starvation cure, 2026-12-27). The admitted shape is
 * exact and proven in production (nine rows, Dec 27-28, 2026): the
 * checkpoint holds a COMMITTED application source correction (commits
 * present, branch head moved off base) and NO newly created regression
 * test — the session spent its turn budget inspecting after the
 * correction (38 inspections / 1 write) and settled with the gate's own
 * error, or, on the fixed engine, with the deliverable gate's settle
 * code. The resume does not re-plan and does not touch the branch: the
 * checkpoint is requeued intact and the resumed session runs in
 * deliverable mode under the bounded deliverable-completion extension,
 * owing exactly one deliverable. Guards mirror the zero-write class:
 * attempts 1-2 only, no release, no recorded no-replay disposition, the
 * class's retry marker consumes the single resume, and the serving build
 * must be proven to descend from the deliverable fix — a resume can
 * never stage on an engine that would starve the checkpoint again. */
export function canResumeDeliverableGateRepair(repair, servingBuild, mergeSha = PLANNER_DELIVERABLE_FIX_MERGE_SHA) {
 const checkpoint=repair?.candidate?.checkpoint;
 if(!servingBuildCarriesDeliverableFix(servingBuild, mergeSha))return false;
 if(repair?.status!=='blocked' || ![1,2].includes(repair.attempt_count))return false;
 if(repair.release_sha || repair.candidate?.kind!=='planner-checkpoint' || !checkpoint)return false;
 if(checkpoint.complete!==false)return false;
 const changedFiles=Array.isArray(checkpoint.changedFiles)?checkpoint.changedFiles:[];
 const newTests=new Set(Array.isArray(checkpoint.newRegressionTests)?checkpoint.newRegressionTests:[]);
 if(!changedFiles.some(isApplicationSourceCorrection))return false;
 if(!missingRepairDeliverables(changedFiles,newTests))return false;
 if(newTests.size)return false;
 if(!Array.isArray(checkpoint.commits)||checkpoint.commits.length===0)return false;
 if(!/^[a-f0-9]{40}$/.test(checkpoint.headSha??'')||checkpoint.headSha===checkpoint.baseSha)return false;
 if(repair.verification?.reconciliation?.replay===false)return false;
 if(repair.attempt_history?.some(entry=>entry?.retryReason==='deliverable-gate-v1'))return false;
 return repair.error_code==='PARIS_PATCH_FAILED: Repair requires an application correction and a regression test before independent validation.'||
  repair.error_code==='PARIS_PATCH_FAILED: PARIS_PLANNER_DELIVERABLE_INCOMPLETE';
}

export function canDispatchParisRepairAttempt(repair) {
 // A committed release belongs to release reconciliation, never another patch
 // attempt. A recorded no-replay disposition also outranks any new attempt.
 // NO ATTEMPT-COUNT CEILING (owner directive, Dec 26, 2026: "There should
 // not be a limit on how many times it can perform — get rid of that."):
 // attempts are counted for the record, but the count never closes a row
 // and never makes a repair claim-inadmissible. The only remaining
 // inadmissibility is a malformed count, a committed release, or a
 // recorded no-replay disposition.
 if(repair?.release_sha!=null||repair?.verification?.reconciliation?.replay===false)return false;
 const count=repair?.attempt_count;
 return Number.isSafeInteger(count) && count>=0;
}

/**
 * Bounded parallelism (owner direction, Dec 24, 2026): PARIS runs
 * several repairs at once instead of holding a single global active
 * slot. The cap is the admission contract enforced by the monitor claim
 * and by prepareParisRepair's owner-directed admission, both through
 * countActiveRepairs with a recheck immediately before the claim write.
 * The database keeps the per-target guarantee (no two active repairs on
 * the same source job — migration 20261225010000); a count cannot be a
 * unique index, so the cap lives here.
 *
 * Default 3: each active repair drives planner turns against the single
 * owned-model endpoint and prepare/validate jobs on the shared
 * self-hosted pool, while publication stays serialized by the
 * protected-merge claim regardless — three concurrent patching repairs
 * parallelize the queue without contending the model or the merge path
 * into the failure modes the one-slot design was (over-)protecting
 * against. The policy table's max_daily_repairs ceiling is also 3.
 * PARIS_MAX_CONCURRENT_REPAIRS overrides it, clamped to [1, 8]: 1
 * restores the historical single-flight behaviour without a redeploy of
 * the schema, and the ceiling keeps a misconfigured value from turning
 * the queue loose on the model endpoint.
 *
 * Superseded in part (owner ruling, Dec 27, 2026 21:03 ET): the crew is
 * ONE job in synchrony — every lane works the same repair together
 * instead of several repairs fighting over the single warm instance's
 * seats (Dec 27 proof window: two concurrent prepares interleaved on
 * the 2-slot worker and one turn burned its full 210s provider window
 * in the contention). The default returns to single-flight (1). The
 * env override and the [1, 8] clamp are unchanged, so the house can be
 * widened again by configuration alone if the owner rules otherwise.
 */
export const PARIS_MAX_CONCURRENT_REPAIRS_DEFAULT = 1;
export const PARIS_MAX_CONCURRENT_REPAIRS_LIMIT = 8;

/** The named state an admission reports when the house is full. It is a
 * waiting state, not a failure: the candidate repair stays queued and a
 * later tick or dispatch retries it. */
export const PARIS_REPAIR_AT_CAPACITY = 'PARIS_REPAIR_AT_CAPACITY';

export function maxConcurrentParisRepairs(env = process.env) {
 const raw = Number.parseInt(String(env?.PARIS_MAX_CONCURRENT_REPAIRS ?? ''), 10);
 if (!Number.isSafeInteger(raw) || raw < 1) return PARIS_MAX_CONCURRENT_REPAIRS_DEFAULT;
 return Math.min(raw, PARIS_MAX_CONCURRENT_REPAIRS_LIMIT);
}

/**
 * The current production constraint may predate the reviewed context-retry
 * migration. A 23514 rejection is NOT a successful dispatch and must never
 * be retried in a tight loop or acknowledged as a launched repair.
 */
export function isParisAttemptConstraintMismatch(error) {
 return error?.code === '23514' &&
   /paris_code_repairs_attempt_count_check/.test(String(error?.message ?? ''));
}

/** Minutes an in-flight repair may go without progress before it is
 * eligible for a bounded requeue. `dispatched` has a separate unconfirmed-dispatch timeout. */
export const IN_FLIGHT_REPAIR_TIMEOUT_MINUTES = Object.freeze({patching:60,validating:45,deploying:30,verifying:30});

/** A 'dispatched' repair whose workflow run was associated but never
 * claimed it into 'patching' has no other owner: the unclaimed-dispatch
 * expiry only covers rows with NO run id. Give that state its own stall
 * window (2026-12-10) so a run that settled without claiming the repair
 * cannot park it forever. */
export const DISPATCHED_REPAIR_STALL_MINUTES = 20;

export function inFlightRepairTimedOut(repair, now = Date.now()) {
  // A validated repair awaiting protected merge is owned by merge reconciliation.
  if (repair?.status === 'validating' && repair?.verification?.pullRequest) return false;
 // Lease expiry is itself the timeout (owner order, Dec 25, 2026 — a
 // repair must never sit untouched). The execution lease is renewed by
 // every durable worker write (guard_paris_execution heartbeat), so a
 // repair whose lease has expired is by definition not being worked:
 // no worker can write for it until it is reclaimed. Waiting for
 // updated_at as well would leave an expired-lease row frozen behind a
 // fresh-looking timestamp — exactly how repair 08da28fb sat in
 // 'patching' for hours after its lease died at 16:03:47Z.
 const leaseUntil = Date.parse(repair?.worker_lease_until ?? '');
 if (['patching','validating'].includes(repair?.status) &&
     Number.isFinite(leaseUntil) && leaseUntil <= now) return true;
 const updated = Date.parse(repair?.updated_at ?? '');
 if (!Number.isFinite(updated)) return false;
 if (repair?.status === 'dispatched') {
   // Dispatched with no run association is expireUnclaimedRepairDispatch's
   // case (REPAIR_DISPATCH_FAILED_UNCONFIRMED), not a stall requeue.
   return Number.isSafeInteger(repair?.workflow_run_id) && repair.workflow_run_id > 0 &&
     now - updated > DISPATCHED_REPAIR_STALL_MINUTES * 60000;
 }
 const minutes = IN_FLIGHT_REPAIR_TIMEOUT_MINUTES[repair?.status];
 return Boolean(minutes) && now - updated > minutes * 60000;
}

/** A nonempty verified inventory must contain only terminal runs.
 * Null, missing conclusions and incomplete inventories never release ownership.
 * A run may also settle by its jobs (jobsSettled, stamped by
 * readStalledRepairRunEvidence): GitHub keeps a run 'queued' forever when
 * a trailing housekeeping job never gets a runner, even though every
 * substantive job finished hours ago — run 51799345305 sat 'queued' with
 * its prepare job failed while its failure-reporting job waited for the
 * self-hosted lane. A jobs-settled run still requires a derived terminal
 * conclusion; an in-progress job or a fresh terminal job never settles. */
export function repairRunsSettled(runs) {
 return Array.isArray(runs) && runs.length > 0 &&
  runs.every(run => (run?.status === 'completed' &&
   typeof run.conclusion === 'string' && run.conclusion.length > 0) ||
   (run?.jobsSettled === true &&
    typeof run.effectiveConclusion === 'string' && run.effectiveConclusion.length > 0));
}

/** Grace after a run's substantive jobs all reach terminal states before
 * the run counts as settled by its jobs. A trailing housekeeping job
 * (failure reporting / verdict) still queued inside this window may yet
 * run and complete the run normally; past it, the run is dead weight
 * whose only unfinished jobs are housekeeping that never got a runner. */
export const STALLED_RUN_JOBS_SETTLE_GRACE_MS = 20 * 60_000;

/** Housekeeping jobs whose eternal queueing must not hold a run hostage:
 * the failure-reporting job and the final verdict job of
 * paris-code-repair.yml, matched by the display names the Jobs API
 * actually returns ('Failure reporting (repair stages only; runs only on
 * failure)' and 'Run verdict' — the verdict job's id is 'verdict' but its
 * API name is 'Run verdict'; matching only the id froze repair 08da28fb
 * a second time, behind a queued 'Run verdict' job the classifier treated
 * as substantive). Every other job (monitor, prepare, validate, publish)
 * is substantive: it must be terminal for a jobs settlement. */
export function isRepairHousekeepingJob(job) {
 const name = String(job?.name ?? '');
 return name.startsWith('Failure reporting') || name === 'verdict' || name === 'Run verdict';
}

/** Decide whether an uncompleted run is settled by its jobs: at least
 * one substantive job exists, every substantive job is completed, no
 * job at all is in progress, and the newest substantive completion is
 * older than the grace window. Returns the derived conclusion
 * ('failure' when any substantive job failed, else 'cancelled') or
 * null when the run is not jobs-settled. */
export function jobsSettledConclusion(run, jobs, now = Date.now()) {
 if (!run || run.status === 'completed' || !Array.isArray(jobs) || !jobs.length) return null;
 if (jobs.some(job => job?.status === 'in_progress')) return null;
 const substantive = jobs.filter(job => !isRepairHousekeepingJob(job));
 if (!substantive.length) return null;
 if (!substantive.every(job => job?.status === 'completed')) return null;
 const newest = Math.max(...substantive.map(job => Date.parse(job?.completed_at ?? '') || 0));
 if (!Number.isFinite(newest) || newest <= 0 || now - newest <= STALLED_RUN_JOBS_SETTLE_GRACE_MS) return null;
 return substantive.some(job => job?.conclusion === 'failure') ? 'failure' : 'cancelled';
}

/** Read authoritative run identities and every deployment page before granting
 * recovery. HTTP errors (including ambiguous 404), malformed/partial results,
 * and an absent deployment inventory cannot authorize another attempt. */
export async function readStalledRepairRunEvidence(repair, gh) {
 const runs=[];
 const validRun=run=>run && Number.isSafeInteger(run.id) && run.id>0 &&
  typeof run.status==='string' && run.status.length>0 &&
  (run.status!=='completed'||(typeof run.conclusion==='string'&&run.conclusion.length>0));
 if(repair.workflow_run_id!=null){
  if(!Number.isSafeInteger(repair.workflow_run_id)||repair.workflow_run_id<=0)
   throw Error('PARIS_STALL_RUN_ID_INVALID');
  const run=await gh('/actions/runs/'+repair.workflow_run_id);
  if(!validRun(run)||run.id!==repair.workflow_run_id||
     run.path!=='.github/workflows/'+REPAIR_WORKFLOW||
     run.event!=='workflow_dispatch'||run.head_branch!=='main'||
     run.head_repository?.full_name!==REPAIR_REPOSITORY)
   throw Error('PARIS_STALL_RUN_EVIDENCE_INVALID');
  if(run.status!=='completed'){
   // The run object alone can lie by omission: a run whose substantive
   // jobs finished but whose housekeeping job never got a runner stays
   // 'queued' indefinitely, and keying recovery off run completion
   // alone froze repair 08da28fb permanently. Read the jobs; when they
   // prove the run is dead (jobsSettledConclusion), annotate the
   // evidence so the disposition can proceed. A jobs read failure is
   // an evidence failure — it defers, exactly like a run read failure.
   const inventory=await gh('/actions/runs/'+repair.workflow_run_id+'/jobs?per_page=100');
   if(!inventory||!Array.isArray(inventory.jobs)||
      !Number.isSafeInteger(inventory.total_count)||inventory.total_count!==inventory.jobs.length)
    throw Error('PARIS_STALL_RUN_JOBS_EVIDENCE_INVALID');
   const conclusion=jobsSettledConclusion(run,inventory.jobs);
   runs.push(conclusion?{...run,jobsSettled:true,effectiveConclusion:conclusion}:run);
  } else {
   runs.push(run);
  }
 }
 if(['deploying','verifying'].includes(repair.status)){
  if(!/^[a-f0-9]{40}$/.test(repair.release_sha))throw Error('PARIS_STALL_RELEASE_SHA_INVALID');
  const ids=new Set();
  let total;
  for(let page=1;page<=10;page++){
   const data=await gh('/actions/runs?head_sha='+repair.release_sha+'&per_page=100&page='+page);
   if(!Number.isSafeInteger(data?.total_count)||data.total_count<1||
      !Array.isArray(data.workflow_runs)||data.workflow_runs.length<1||data.workflow_runs.length>100||
      (total!==undefined&&data.total_count!==total))
    throw Error('PARIS_STALL_DEPLOYMENT_EVIDENCE_INVALID');
   total=data.total_count;
   for(const run of data.workflow_runs){
    if(!validRun(run)||run.head_sha!==repair.release_sha||ids.has(run.id))
     throw Error('PARIS_STALL_DEPLOYMENT_EVIDENCE_INVALID');
    ids.add(run.id);runs.push(run);
   }
   if(ids.size===total){
    // A green CI run alone cannot prove that the release owner has settled.
    const releaseRuns=runs.filter(run=>run.head_sha===repair.release_sha&&
     run.event==='workflow_dispatch'&&run.head_branch==='main'&&
     run.head_repository?.full_name===REPAIR_REPOSITORY&&
     (run.path==='.github/workflows/release-approved-google-web.yml'||
      REPAIR_DEPLOYMENTS.some(deployment=>run.path==='.github/workflows/'+deployment.workflow)));
    if(!releaseRuns.length)throw Error('PARIS_STALL_DEPLOYMENT_OWNER_UNVERIFIED');
    return runs;
   }
   if(ids.size>total)throw Error('PARIS_STALL_DEPLOYMENT_EVIDENCE_INVALID');
  }
  throw Error('PARIS_STALL_DEPLOYMENT_EVIDENCE_INCOMPLETE');
 }
 return runs;
}

/**
 * Stall disposition for one in-flight repair (2026-12-10). Detection is
 * inFlightRepairTimedOut; this decides the outcome so a stalled repair
 * is never silently parked:
 * - 'wait' — not timed out, or a workflow run still owns it;
 * - 'recover' — requeue to 'queued' with its candidate/checkpoint
 *   intact, so prepareParisRepair resumes from the checkpoint instead
 *   of restarting the repair (attempt count preserved by the caller);
 * - 'escalate' — no further claim is admissible from this row (a
 *   committed release, a recorded no-replay disposition, or a malformed
 *   attempt count — never an attempt-count ceiling, removed Dec 26,
 *   2026), so requeueing would only loop timeout -> requeue -> timeout:
 *   settle blocked with a distinct stall error code and a durable
 *   attempt-history receipt.
 */
export function stalledRepairDisposition(repair, runs, now = Date.now()) {
 if (!inFlightRepairTimedOut(repair, now)) return {action:'wait',reason:'NOT_TIMED_OUT'};
 if(repair?.release_sha!=null||['deploying','verifying'].includes(repair?.status))
  return {action:'wait',reason:'RELEASE_RECONCILIATION_REQUIRED'};
 if(repair?.verification?.reconciliation?.replay===false)
  return {action:'wait',reason:'REPLAY_FORBIDDEN'};
 if (!Array.isArray(runs)||!runs.length) return {action:'wait',reason:'RUN_EVIDENCE_REQUIRED'};
 if (!repairRunsSettled(runs)) return {action:'wait',reason:'RUN_STILL_ACTIVE'};
 if (!canDispatchParisRepairAttempt(repair))
   return {action:'escalate',errorCode:'PARIS_REPAIR_STALL_NO_ADMISSIBLE_PATH'};
 return {action:'recover',
   resumeFromCheckpoint: repair?.candidate?.kind === 'planner-checkpoint' && Boolean(repair?.candidate?.checkpoint)};
}


export const PROTECTED_MERGE_OBSERVE_AFTER_MS = 20 * 60_000;
export const PROTECTED_MERGE_MAX_OBSERVATION_MS = 60 * 60_000;

export function protectedMergeDispatchFailure(error) {
 const message=error instanceof Error?error.message:'';
 const status=/^PARIS_GITHUB_HTTP_(\d{3})$/.exec(message)?.[1];
 return ['400','401','403','404','405','410','422'].includes(status)
   ? 'PROTECTED_MERGE_DISPATCH_REJECTED' : 'PROTECTED_MERGE_DISPATCH_OUTCOME_UNCERTAIN';
}
export function protectedMergeObservationTitle(id,prNumber,headSha,nonce) {
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id||'')||
   !Number.isSafeInteger(prNumber)||prNumber<1||!/^[a-f0-9]{40}$/.test(headSha||'')||
   !/^[a-f0-9-]{36}$/.test(nonce||''))return null;
 return `PARIS merge ${id} PR ${prNumber} ${headSha} ${nonce}`;
}
/** Diagnostic correlation does not authorize a callback or a repeat dispatch. */
export function protectedMergeDispatchObservation({requestedAt,title,inventory,now=Date.now()}) {
 const requested=Date.parse(requestedAt||'');
 if(!Number.isFinite(requested)||requested>now)return {state:'blocked',reason:'PROTECTED_MERGE_DISPATCH_RESERVATION_INVALID'};
 const age=now-requested;
 if(age<PROTECTED_MERGE_OBSERVE_AFTER_MS)return {state:'waiting'};
 if(!title)return {state:'blocked',reason:'PROTECTED_MERGE_DISPATCH_OWNER_UNVERIFIED'};
 const runs=inventory?.workflow_runs;
 if(!Array.isArray(runs)||inventory.total_count!==runs.length||runs.length>100) {
  return age<PROTECTED_MERGE_MAX_OBSERVATION_MS?{state:'waiting'}:
   {state:'blocked',reason:'PROTECTED_MERGE_DISPATCH_INVENTORY_UNVERIFIED'};
 }
 const candidates=runs.filter(run=>run.display_title===title&&
  run.path?.split('@')[0]==='.github/workflows/paris-protected-merge.yml'&&
  run.head_branch==='main'&&run.event==='workflow_dispatch'&&
  run.head_repository?.full_name===REPAIR_REPOSITORY&&
  Number.isSafeInteger(run.id)&&run.id>0&&Date.parse(run.created_at)>=Math.floor(requested/1000)*1000);
 if(candidates.length!==1)return {state:'blocked',reason:candidates.length?'PROTECTED_MERGE_DISPATCH_RUN_AMBIGUOUS':'PROTECTED_MERGE_DISPATCH_RUN_NOT_OBSERVED'};
 const run=candidates[0];
 if(run.status!=='completed'&&age<PROTECTED_MERGE_MAX_OBSERVATION_MS)return {state:'waiting',observedRunId:run.id};
 return {state:'blocked',observedRunId:run.id,
  reason:run.status!=='completed'?'PROTECTED_MERGE_DISPATCH_OBSERVATION_EXPIRED':'PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE'};
}


export const PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE = 'PARIS_INTAKE_DATA_RECONCILIATION';
/** Intake guard (owner order, Dec 28, 2026, from the Dec 26 live-audit
 * census): a goal that asks to reconcile a published course against the
 * canonical Course Builder and learner visibility contract, citing
 * DATABASE lesson state (canonical lessons counted with approved= /
 * is_published= flags), names a data defect, not a code defect. No
 * source edit can flip a database flag: all 23 such goals admitted on
 * Dec 24-25, 2026 burned planner attempts and finished blocked, most
 * with the planner correctly reporting that no justified edit exists.
 * These goals belong to the Course Builder data path and are never
 * admitted as code-patch repairs. The classifier demands the full
 * conjunction of the audit family's signals, so a genuine code goal —
 * including one about the visibility contract's code — is never
 * refused by a partial resemblance. */
export function classifyParisGoalIntake(goal) {
  const text = String(goal ?? '');
  if (!/^Reconcile the published course\b/i.test(text)) return 'code-repair';
  if (!/against the current canonical Course Builder and learner visibility contract/i.test(text)) return 'code-repair';
  if (!/canonical lessons,\s*\d+ with approved=(?:true|false)/i.test(text)) return 'code-repair';
  if (!/\bis_published=(?:true|false)\b/i.test(text)) return 'code-repair';
  return 'data-reconciliation';
}

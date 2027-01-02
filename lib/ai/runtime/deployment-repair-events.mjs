import {isCompleteWorkflowJobInventory} from '../../devstudio/paris-workflow-target.mjs';
const RELEASE_PATHS = new Set([
  '.github/workflows/deploy-admin.yml',
  '.github/workflows/deploy-google-lms-trigger.yml',
  '.github/workflows/deploy-google-marketing-trigger.yml',
  '.github/workflows/deploy-google-course-worker.yml',
  '.github/workflows/deploy-google-store-runtime.yml',
  '.github/workflows/release-approved-google-web.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/integrity-gate.yml',
  '.github/workflows/predeploy-check.yml',
  '.github/workflows/course-factory-authority.yml',
  '.github/workflows/lockfile-check.yml',
  '.github/workflows/registered-apprenticeship-e2e.yml',
  '.github/workflows/verify-paris-production-authorization.yml',
]);
const MAIN_CHECK_PATHS = new Set([
  '.github/workflows/ci.yml',
  '.github/workflows/integrity-gate.yml',
  '.github/workflows/predeploy-check.yml',
  '.github/workflows/course-factory-authority.yml',
  '.github/workflows/lockfile-check.yml',
]);

/** Only the latest execution on current main is actionable. A successful push
 * dispatcher is not execution evidence and cannot conceal a failed release. */
function currentWorkflowExecutions(runs, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha || '')) return [];
  const latest = new Map();
  for (const run of runs) {
    if (run.head_branch !== 'main' || run.head_sha !== sha || !RELEASE_PATHS.has(run.path) || run.conclusion === 'skipped' ||
        !(run.event === 'workflow_dispatch' ||
          (run.path === '.github/workflows/deploy-google-course-worker.yml' && run.event === 'push') ||
          (MAIN_CHECK_PATHS.has(run.path) && ['push','schedule'].includes(run.event)) ||
          (run.path === '.github/workflows/registered-apprenticeship-e2e.yml' && ['push','workflow_run'].includes(run.event)))) continue;
    const previous = latest.get(run.path);
    const time = Date.parse(run.run_started_at || run.created_at) || 0;
    const previousTime = Date.parse(previous?.run_started_at || previous?.created_at) || 0;
    if (!previous || (run.id===previous.id
      ? (run.run_attempt??0)>(previous.run_attempt??0)
      : time > previousTime || (time === previousTime && run.id > previous.id))) latest.set(run.path, run);
  }
  return [...latest.values()];
}

const NATIVE_CONTROLLER='.github/workflows/release-approved-google-web.yml';
const INHERITED_WEB_RUNS=new Set(['.github/workflows/deploy-admin.yml','.github/workflows/deploy-google-lms-trigger.yml',
 '.github/workflows/deploy-google-marketing-trigger.yml','.github/workflows/deploy-google-store-runtime.yml',
 '.github/workflows/deploy-google-course-worker.yml']);
export function scopeReleaseIncidents(runs,sha,claimedRunId,nativeRequired=false){
 if(!nativeRequired&&!runs.some(run=>run.head_sha===sha&&run.path===NATIVE_CONTROLLER))return runs;
 return runs.filter(run=>{
  if(run.head_sha!==sha)return true;
  if(run.path===NATIVE_CONTROLLER)return run.id===claimedRunId;
  return !INHERITED_WEB_RUNS.has(run.path);
 });
}
/** An unclaimed deployment is diagnostic evidence, never release authority. */
export function unclaimedReleaseFailureObservations(runs,sha) {
 return currentWorkflowExecutions(runs,sha).filter(run=>
  (run.path===NATIVE_CONTROLLER||INHERITED_WEB_RUNS.has(run.path))&&
  run.status==='completed'&&['failure','cancelled','timed_out','action_required'].includes(run.conclusion)&&
  Number.isSafeInteger(run.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
}
export function authenticateUnclaimedReleaseObservation(candidate,exact,sha) {
 return Boolean(unclaimedReleaseFailureObservations([exact].filter(Boolean),sha).some(run=>
  run.id===candidate.id&&run.path===candidate.path&&run.event===candidate.event&&
  run.run_attempt===candidate.run_attempt&&run.conclusion===candidate.conclusion&&
  run.head_repository?.full_name==='elevate-for-humanity/Elevate-lms'));
}
export function failedCurrentReleases(runs, sha) {
  return currentWorkflowExecutions(runs,sha).filter(run=>run.status==='completed'&&run.conclusion==='failure');
}

/** A saved goal is only a lookup hint. Authenticate its exact run before using
 * current execution evidence to decide whether it still needs a new worker. */
export function queuedWorkflowRepairTarget(goal) {
  const match=/^Diagnose and correct failed production release ([1-9][0-9]*) at exact main commit ([a-f0-9]{40})\. Workflow: (\.github\/workflows\/[a-z0-9-]+\.yml)\.(?: Attempt: ([1-9][0-9]*)\.)?/.exec(goal??'');
  if(!match || !RELEASE_PATHS.has(match[3]) || !Number.isSafeInteger(Number(match[1])))return null;
  return {runId:Number(match[1]),sha:match[2],path:match[3],
    ...(match[4]&&Number.isSafeInteger(Number(match[4]))?{runAttempt:Number(match[4])}:{})};
}

// A blocked retry can consume the only queue slot for the entire duration
// of a newer deployment. Compare to the authenticated goals built this tick
// before staging. Dispatch still checks the direct GitHub read separately.
export function backlogReleaseIsCurrent(row, canonicalGoals) {
  const target=queuedWorkflowRepairTarget(row.goal);
  if(!target) return !row.fingerprint?.startsWith('deployment:') &&
    !row.goal?.startsWith('Diagnose and correct failed production release ');
  const current=queuedWorkflowRepairTarget(canonicalGoals.get(target.runId));
  return Boolean(current && current.runId===target.runId && current.sha===target.sha &&
    current.path===target.path && current.runAttempt && current.runAttempt===target.runAttempt);
}

export function queuedWorkflowRepairDisposition(target, sourceRun, runs, mainSha, {nativeRequired=false}={}) {
  const receipt={sourceRunId:target.runId,currentMainSha:mainSha,verified:false};
  if(sourceRun?.id!==target.runId || sourceRun.head_sha!==target.sha || sourceRun.path!==target.path ||
      sourceRun.head_branch!=='main' ||
      !currentWorkflowExecutions([sourceRun],target.sha).some(run=>run.id===target.runId)) {
    return {...receipt,state:'invalid-source'};
  }
  if(nativeRequired&&target.sha===mainSha&&INHERITED_WEB_RUNS.has(target.path))return {...receipt,state:'superseded-current-source'};
  const current=currentWorkflowExecutions(runs,mainSha).find(run=>run.path===target.path);
  // A historical failed release must not occupy the current dispatch queue
  // forever merely because its old workflow has no run at the newer main SHA.
  // This is an unverified supersession, NOT a successful repair or deployment.
  // Preserve the original failure receipt and require a fresh current-main
  // failure before admitting new execution. A known pending current run still
  // waits for its real outcome rather than being guessed successful.
  if(!current && target.sha!==mainSha) {
    return {...receipt,state:'superseded-no-current-execution'};
  }
  if(!current || current.status!=='completed' || !['success','failure'].includes(current.conclusion)) {
    return {...receipt,state:'awaiting-current-execution'};
  }
  const evidence={...receipt,currentRunId:current.id,currentConclusion:current.conclusion};
  if(current.conclusion==='success')return {...evidence,state:'superseded-current-success'};
  if(sourceRun.head_sha!==mainSha)return {...evidence,state:'superseded-current-failure'};
  if(!Number.isSafeInteger(current.run_attempt)||current.run_attempt<1||
     !Number.isSafeInteger(sourceRun.run_attempt)||sourceRun.run_attempt<1)return {...evidence,state:'awaiting-current-execution'};
  const exact={...evidence,currentRunAttempt:current.run_attempt,sourceRunAttempt:sourceRun.run_attempt};
  if(current.id===sourceRun.id&&sourceRun.run_attempt!==current.run_attempt)
    return {...exact,state:'awaiting-current-execution'};
  if(current.id!==sourceRun.id||target.runAttempt!==current.run_attempt)
    return {...exact,state:'superseded-current-source'};
  return {...exact,state:sourceRun.status==='completed'&&sourceRun.conclusion==='failure'?'current-failure':'awaiting-current-execution'};
}

/** Rebind only a provably untouched row; never reset execution or replace the
 * incident fingerprint. Preserve all earlier observations in the same row. */
export function queuedWorkflowRepairRebind(row, current, nextGoal) {
  const original=queuedWorkflowRepairTarget(row?.goal), next=queuedWorkflowRepairTarget(nextGoal);
  const prior=row?.verification;
  if(!original||!next||row?.status!=='queued'||row.attempt_count!==0||
     !Number.isSafeInteger(row.ledger_revision)||row.ledger_revision<0||
     row.fingerprint!==`deployment:${next.path}:${next.sha}`||
     original.path!==next.path||original.sha!==next.sha||
     row.source_job_id!==null||row.candidate!==null||row.workflow_run_id!==null||
     row.release_sha!==null||row.dispatched_at!==null||row.error_code!==null||
     !Array.isArray(row.attempt_history)||row.attempt_history.length||
     (prior!==null&&(!prior||typeof prior!=='object'||Array.isArray(prior)||
      Object.keys(prior).some(key=>key!=='queuedWorkflowRebindings')||
      !Array.isArray(prior.queuedWorkflowRebindings)))||
     (row.ledger_revision!==0&&prior?.queuedWorkflowRebindings?.length!==row.ledger_revision)||
     !current||current.id!==next.runId||current.run_attempt!==next.runAttempt||
     !Number.isSafeInteger(next.runAttempt)||current.head_sha!==next.sha||current.path!==next.path||
     current.head_branch!=='main'||current.status!=='completed'||current.conclusion!=='failure'||
     !currentWorkflowExecutions([current],next.sha).length||
     (original.runId===next.runId&&original.runAttempt===next.runAttempt))return null;
  return {goal:nextGoal,verification:{...prior,queuedWorkflowRebindings:[...(prior?.queuedWorkflowRebindings??[]),
    {originalGoal:row.goal,originalTarget:original,canonicalTarget:next}]}};
}

const RELEASE_CONTROLLER_PATH='.github/workflows/release-approved-google-web.yml';
const RELEASE_JOB_OBSERVATION_WINDOW_MS=6*60*60*1000;

/** Job-level failure observations for the release controller.
 *
 * The run-level intake (failedCurrentReleases) only sees a release failure
 * once the whole run has completed while its commit is still the current
 * main SHA. A job that fails inside a still-running release — or on a
 * commit main has since moved past — therefore never entered the repair
 * queue at all (Dec 25, 2026: release run 51824084823's marketing deploy
 * job failed on a config/binding verification and no repair record was
 * ever filed). These observations are the missing intake: every failed
 * job of a recent controller run becomes a named, fingerprint-deduped
 * repair candidate, whether or not the run has finished and whether or
 * not its SHA is still current. Pure: the caller fetches job inventories
 * for the runs it selects and filters out runs the run-level intake
 * already covers. */
export function failedReleaseJobObservations(runs, jobsByRunId, nowMs) {
  const observations=[];
  const sorted=[...(Array.isArray(runs)?runs:[])]
    .filter(run=>run && run.path===RELEASE_CONTROLLER_PATH && run.head_branch==='main' &&
      run.event!=='pull_request' &&
      (run.status==='in_progress'||run.status==='completed') &&
      Number.isSafeInteger(run.id) && run.id>0 &&
      Number.isSafeInteger(run.run_attempt) && run.run_attempt>=1 &&
      /^[a-f0-9]{40}$/.test(run.head_sha||''))
    .sort((a,b)=>(Date.parse(b.created_at||'')||0)-(Date.parse(a.created_at||'')||0));
  for(const run of sorted){
    const createdMs=Date.parse(run.created_at||'')||0;
    if(!createdMs || nowMs-createdMs>RELEASE_JOB_OBSERVATION_WINDOW_MS) continue;
    const inventory=jobsByRunId?.[run.id];
    const jobs=Array.isArray(inventory)?inventory:(inventory?.jobs??[]);
    if(!Array.isArray(jobs)) continue;
    for(const job of jobs){
      if(!job || job.status!=='completed' || job.conclusion!=='failure' ||
         !Number.isSafeInteger(job.id) || job.id<=0) continue;
      observations.push({
        runId:run.id, runAttempt:run.run_attempt, sha:run.head_sha,
        jobId:job.id, jobName:typeof job.name==='string'?job.name:'',
        failedSteps:(Array.isArray(job.steps)?job.steps:[])
          .filter(step=>step?.conclusion==='failure' && typeof step.name==='string')
          .map(step=>step.name),
      });
      if(observations.length>=5) return observations;
    }
  }
  return observations;
}

/**
 * What the monitor may do with a queued workflow repair whose source
 * run's disposition is not 'current-failure' (owner order, Jan 1,
 * 2027: "Make sure that they never supersede repair — never
 * superseded"). Supersession of a workflow run is a release-train
 * event, never a repair verdict: before this law, every superseded
 * disposition was written off as a terminal failure
 * (SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED — 241 rows, the
 * largest failure family in the ledger). The actions:
 *   'fail'   — only 'invalid-source': the row names no readable run
 *              at all. That is a malformed record, not supersession,
 *              and it keeps its terminal disposition.
 *   'rebind' — 'superseded-current-source' at the current SHA: the
 *              caller attempts the existing rebind onto the canonical
 *              goal for the current run; when the rebind's own
 *              preconditions do not hold, the action degrades to
 *              'hold', never to 'fail'.
 *   'hold'   — every other superseded state: the repair STAYS QUEUED,
 *              its disposition and the current release evidence are
 *              re-derived and recorded on the row, and the scan
 *              re-evaluates it next pass. When the current execution
 *              has succeeded, the recorded evidence says so
 *              (defectPresentOnCurrentRelease:false) — the repair's
 *              verification state is re-derived from the live release
 *              record instead of a failure being invented for it.
 */
export function queuedWorkflowSupersessionAction(disposition) {
  const state = disposition?.state;
  if (state === 'invalid-source') return 'fail';
  if (state === 'superseded-current-source') return 'rebind';
  return 'hold';
}

/** Keep diagnostic receipts bounded without ever presenting a partial job list
 * as complete. Oversized step evidence can be recovered from authenticated logs. */
export function formatFailedReleaseChecks(inventory, runId) {
  if (!isCompleteWorkflowJobInventory(inventory, runId)) return 'null';
  const failed = inventory.jobs.filter(job => job.conclusion === 'failure');
  const detailed = JSON.stringify(failed.map(job => ({
    id: job.id,
    name: typeof job.name === 'string' ? job.name : '',
    steps: (Array.isArray(job.steps) ? job.steps : [])
      .filter(step => step?.conclusion === 'failure' && typeof step.name === 'string')
      .map(step => step.name),
  })));
  if (detailed.length <= 1800) return detailed;
  const identities = JSON.stringify(failed.map(job => ({ id: job.id })));
  return identities.length <= 1800 ? identities : 'null';
}

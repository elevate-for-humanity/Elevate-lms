import {readReleaseAcceptance} from './paris-release-acceptance.mjs';
import {barredEditsForAdmittedRebase} from '@/lib/devstudio/paris-edit-recovery.mjs';

/**
 * The Dev Studio repair surface of the single Paris engine
 * (lib/ai/paris-engine.mjs, Item 1 unification). Resolution only —
 * the repair gates in this module (planner-target integrity, goal-parts
 * completion, certifyVerifiedRepair) are unchanged by unification.
 * The surface descriptor itself is served by paris-engine
 * (getParisEngine('devstudio-repair')); nothing here resolves it at
 * module load, so importing this module has no engine side effects.
 */
import { hasCertifiedRepair, certifiedRepairSha } from './repair-certification.server.mjs';
import { evaluateRepairCompletion } from './completion-evidence.mjs';
import { dispatchMonitoringIncidents } from './incident-auto-dispatch.mjs';
import {verifyRepairCandidate,zoraCertificationGate} from './zora-verification.mjs';
import {linkVerifiedRepairsToRelease, repairInclusionSha, requiredReleaseLinkOrigins} from './repair-release-link.mjs';
import {ensureRepairMainCI,hasDurableMainCIObservation,isVerifiedMainCIReceipt} from './exact-main-ci-request.mjs';
import {loadCourseRepairEvidence} from '@/lib/devstudio/paris-course-repair-evidence.mjs';
import {applyOwnedParisRepairTransition,recordOwnedParisPrepareFailure,canDeferOwnedInference} from './paris-owned-transition.mjs';
import {applyGuardedParisRepairWrite} from './paris-guarded-write.mjs';
import {advanceCrewDissentState,crewBlockerText,crewCorrectiveInstruction,crewDissentDecision,normalizeCrewDissentState,reconstructPlannerCheckpoint} from './crew-dissent.mjs';
import {applyBlockedRepairDispositions,archiveCandidateSettle,automaticBacklogDispositionAuthorization,BACKLOG_DISPOSITION_CLASSIFIER_VERSION,backlogRetryCheckpoint,classifyBlockedRepair,dispatchOrder,parisRepairAutoAdvanceGate,queuedWorkExists} from './repair-backlog-disposition.mjs';
import {readActiveRepairInventory,countActiveRepairs,PARIS_ACTIVE_REPAIR_STATUSES} from './active-repair-inventory.mjs';
import {parisActiveIndexViolation,classifyRepairPhaseFailure,recordRepairPhaseCompletion} from './repair-phase-queue.mjs';
import {REPAIR_MODEL_PROBE_TIMEOUT_MS,repairRetryGoal} from '@/lib/devstudio/repair-inference-budget.mjs';
import {untouchedPlannerNeedsFreshGeneration} from '@/lib/devstudio/repair-checkpoint-recovery.mjs';
import {verifyParisRuntimeOrigins} from './paris-runtime-evidence.mjs';
import {failedCurrentReleases,failedReleaseJobObservations,backlogReleaseIsCurrent,queuedWorkflowRepairTarget,queuedWorkflowRepairDisposition,queuedWorkflowRepairRebind,queuedWorkflowSupersessionAction,formatFailedReleaseChecks,scopeReleaseIncidents,unclaimedReleaseFailureObservations,authenticateUnclaimedReleaseObservation} from './deployment-repair-events.mjs';
import {websiteGenerationRepairObservations} from './website-generation-repair-events.mjs';
import {parseReleaseQuarantineRegistry,planReleaseQuarantineIntake} from './release-quarantine-intake.mjs';
import {recordFailedRepairWorkflow,repairDispatchValues,expireUnclaimedRepairDispatch,reconcileUnboundParisDispatch} from './repair-workflow-reconciliation.mjs';
import 'server-only';
import {resolveOwnedModelConnection} from '@/lib/ai/providers/owned-model-config.mjs';
import {reconcileRecoveredRepairs} from './repair-reconciliation';
import {isRepairableCourseFailure,isCourseDependencyFailure,readCourseOutcome} from './course-repair-policy.mjs';
import {requireAdminClient} from '@/lib/supabase/admin';
import {getGitHubHeaders} from '@/lib/devstudio/github-token';
import {getGitHubAppToken,getLaneGitHubAppToken} from '@/lib/devstudio/github-app-token';
import {infrastructureRepairPath,openInfrastructureRepair,infrastructureMergeEvidence,STORE_REPAIR_DEPLOYMENT} from '@/lib/devstudio/infrastructure-repair.mjs';
import {verifyProtectedParisMerge} from '@/lib/devstudio/paris-protected-merge.mjs';
import {currentWorkflowGitHubToken} from '@/lib/devstudio/workflow-github-context';
import {getAppVersion} from '@/lib/version/getAppVersion';
import {readRecentRepairEvents} from './repair-events';
import {createSupabaseRepairEventStore,recordRepairEvent,claimRepairDeployment,RepairGovernanceError} from './repair-governance';
import {modelReadinessObservation} from './model-readiness.mjs';
import {classifyOwnedModelFailure} from './repair-inference-fallback.mjs';
import {buildVerifiedWrite,resolveCertificationReleaseSha} from './repair-certification-write.mjs';
import {inspectNativeWebJobs,readOriginalJobInventory,latestOriginalNamedJobs} from '../../../scripts/gcp/verified-service-release.mjs';
import {readApprovedReleaseClaim} from '../../../scripts/gcp/claim-approved-release.mjs';
import {servingBuildCarriesTargetingFix,REPAIR_REPOSITORY,REPAIR_WORKFLOW,REPAIR_DEPLOYMENTS,eligibleRepairEvents,repairFingerprint,repairIncidentFingerprint,validationPassed,repairDeploymentState,originalCourseWorkerDeploymentRun,hasVerifiedCourseDeploymentJobs,canonicalCourseControllerRun,inspectControlledCourseJobs,canRetryRepair,canRetryHealthyProviderRepair,canRetryVerifiedGithubAppRepair,isGithubAppBranchFailure,canResumeLegacyCpuEdit,canResumeContextBudgetRepair,canResumePlannerInspectionRepair,canResumeZeroWritePlannerRepair,PLANNER_PROPOSAL_FIX_MERGE_SHA,canResumeStrategyExhaustedPlannerRepair,PLANNER_TARGETING_FIX_MERGE_SHA,canResumeDeliverableGateRepair,PLANNER_DELIVERABLE_FIX_MERGE_SHA,unobservedRepairDeployment,courseDefectDisposition,canDispatchParisRepairAttempt,maxConcurrentParisRepairs,PARIS_REPAIR_AT_CAPACITY,namespacedParisRepairErrorCode,isParisAttemptConstraintMismatch,inFlightRepairTimedOut,stalledRepairDisposition,readStalledRepairRunEvidence,repairGoalFingerprint,IN_FLIGHT_REPAIR_TIMEOUT_MINUTES,protectedMergeDispatchFailure,protectedMergeObservationTitle,protectedMergeDispatchObservation,PROTECTED_MERGE_OBSERVE_AFTER_MS,PROTECTED_MERGE_MAX_OBSERVATION_MS,prebuiltCandidateCompletion,classifyParisGoalIntake,PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE,candidateValidationBaseDecision,inProcessValidationReceipt,inProcessCiGateDecision,inProcessValidationWaitDecision,parisCrewConvergenceSignature,parisBoundedWaitDecision,VERIFYING_RUNTIME_WAIT_LIMIT_MS,VERIFYING_COURSE_WAIT_LIMIT_MS} from './code-repair-policy.mjs';
// OpenHands has been removed: the owned internal engine is the only repair
// engine. A historical OpenHands checkpoint is restaged on the owned engine
// instead of waiting for the removed provider; no environment variable can
// select OpenHands.

/**
 * Persist a gating owned-model probe's verdict in paris_runtime_events
 * (owner order, Dec 24, 2026: a successful model synchronization needs
 * a record — before this writer existed, a proven-working model still
 * read as "synchronization recorded: none" because the probe's verdict
 * lived only in the probing process). recordParisObservation never
 * throws and stores no secrets — only the probe's own status flags —
 * so recording can never break a claim. It runs only where a probe
 * actually gated execution (the tick admission check and the worker
 * resume check), never on the recovery preflights, so a readiness row
 * in the ledger means "a gate decided on this verdict".
 */
async function recordModelReadiness(health:{verified?:boolean,status?:string,healedAuth?:boolean}|null|undefined,startedAt:number){
 const {recordParisObservation}=await import('@/lib/ai/runtime/supervision');
 await recordParisObservation(modelReadinessObservation(health,Date.now()-startedAt));
}

/**
 * Read-only, cron-authenticated credential preflight. Returns only safe status
 * and permission booleans, never credential values or upstream response bodies.
 */
export async function diagnoseParisGitHubCredential(explicitHeaders?: HeadersInit) {
 const endpoint='https://api.github.com';
 const tokenHeaders=explicitHeaders??await getGitHubHeaders();
 const probe=async(path:string,kind:'repository'|'contents'|'workflow')=>{
  try {
   const response=await fetch(endpoint+path,{headers:tokenHeaders,cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok)return {status:response.status,ok:false};
   const data=await response.json();
   // Installation tokens receive all-false repository flags (even pull on a
   // repository they just read); those flags are not reported, not denied.
   const reported=data.permissions&&!(data.permissions.pull===false&&data.permissions.push===false)?data.permissions:null;
   if(kind==='contents')return {status:response.status,ok:/^[a-f0-9]{40}$/.test(data.object?.sha??'')};
   if(kind==='workflow')return {status:response.status,ok:data.state==='active',enabled:data.state==='active'};
   return {status:response.status,ok:true,permissions:{
    contentsRead:reported?reported.pull===true||reported.push===true||reported.admin===true:null,
    contentsWrite:reported?reported.push===true||reported.admin===true:null,
   }};
  }catch(error){return {ok:false,error:error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'timeout':'request_failed'};}
 };
 // GITHUB_TOKEN is an installation identity, so /user is not its authority check.
 const repository=await probe('/repos/'+REPAIR_REPOSITORY,'repository');
 const [contents,workflow]=repository.ok?await Promise.all([
  probe('/repos/'+REPAIR_REPOSITORY+'/git/ref/heads/main','contents'),
  probe('/repos/'+REPAIR_REPOSITORY+'/actions/workflows/'+REPAIR_WORKFLOW,'workflow'),
 ]):[{ok:false,skipped:true},{ok:false,skipped:true}];
 const identity={kind:'repository-credential',ok:repository.ok,status:'status' in repository?repository.status:undefined};
 return {service:'paris-github-authorization',diagnosticVersion:2,identity,repository,contents,workflow,
  note:'Read-only checks confirm repository, contents and enabled-workflow access. Write and workflow-dispatch authority remain unverified until an authorized operation succeeds.'};
}

async function gh(path:string,init:RequestInit={}) {
 const response=await fetch(`https://api.github.com/repos/${REPAIR_REPOSITORY}${path}`,{...init,headers:{...await getGitHubHeaders(),...init.headers},cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error(`PARIS_GITHUB_HTTP_${response.status}`);
 if(response.status===204)return {};
 // Accepted-with-no-body answers (a run rerun returns 201 and no
 // content) are successes, not parse failures.
 const text=await response.text();
 return text?JSON.parse(text):{};
}
/** In-process execution (owner order, Dec 26, 2026 — "take the fresh
 * worker out and make PARIS be the worker"): a repair claimed for
 * in-process execution runs under a platform-issued run identity
 * recorded in paris_inprocess_runs, never under a GitHub Actions run.
 * Run ids are issued from a sequence starting at 9,000,000,000,000 —
 * above every GitHub run id, below the safe-integer ceiling — so the
 * two namespaces can never collide or be confused. */
export const PARIS_INPROCESS_RUN_ID_FLOOR=9000000000000;
export function isParisInProcessRunId(runId:number){
 return Number.isSafeInteger(runId)&&runId>=PARIS_INPROCESS_RUN_ID_FLOOR;
}
/** The run-provenance check prepare/publish bind to: a GitHub run is
 * verified against the Actions API exactly as before; an in-process
 * run is verified against the platform's own run ledger, which must
 * name this repair and still be in progress. Either way the returned
 * shape is the run descriptor the existing checks consume. */
async function verifyParisRepairRun(id:string,runId:number){
 if(isParisInProcessRunId(runId)){
  const db=await requireAdminClient();
  const {data,error}=await db.from('paris_inprocess_runs')
   .select('run_id,repair_id,status,created_at').eq('run_id',runId).maybeSingle();
  if(error)throw error;
  if(!data||data.repair_id!==id||data.status!=='in_progress')throw Error('REPAIR_WORKFLOW_AUTHORITY_REQUIRED');
  return {path:`.github/workflows/${REPAIR_WORKFLOW}`,event:'workflow_dispatch',head_branch:'main',
   status:'in_progress',run_attempt:1,display_title:`PARIS repair ${id}`,created_at:data.created_at};
 }
 // OLD HANDOFF RETIRED (owner directive, Dec 26, 2026): a GitHub Actions
 // run id is no longer a repair execution identity. Repairs execute only
 // under platform in-process run ids (paris_inprocess_runs); any other
 // run id is refused here instead of being verified against the Actions
 // API and admitted.
 throw Error('PARIS_OLD_HANDOFF_RETIRED');
}
/** The newest in-process run whose repair is still in an executable
 * state — the tick route's resume handle, so a repair claimed by one
 * tick keeps being driven by later ticks (and survives restarts of
 * this service) until it publishes or fails. A repair whose publish
 * already recorded its pull request is done being driven. */
export async function findActiveParisInProcessRepair(){
 const db=await requireAdminClient();
 const {data:runs,error}=await db.from('paris_inprocess_runs')
  .select('run_id,repair_id,created_at').eq('status','in_progress')
  .order('created_at',{ascending:false}).limit(5);
 if(error)throw error;
 for(const run of runs??[]){
  const {data:repair}=await db.from('paris_code_repairs')
   .select('id,status,verification').eq('id',run.repair_id).maybeSingle();
  if(!repair||!['dispatched','patching','validating'].includes(repair.status))continue;
  if(repair.verification?.pullRequest&&repair.verification?.inProcessValidation?.status==='passed')continue;
  return {repairId:run.repair_id,runId:Number(run.run_id)};
 }
 return null;
}
/** Every in-process run still in an executable state (newest first),
 * up to the limit — the tick route drives each of them in turn, so
 * concurrent crew repairs progress together instead of queueing
 * behind a single driven run. */
export async function findActiveParisInProcessRepairs(limit=3){
 const db=await requireAdminClient();
 const {data:runs,error}=await db.from('paris_inprocess_runs')
  .select('run_id,repair_id,created_at').eq('status','in_progress')
  .order('created_at',{ascending:false}).limit(20);
 if(error)throw error;
 const active:{repairId:string;runId:number}[]=[];
 for(const run of runs??[]){
  const {data:repair}=await db.from('paris_code_repairs')
   .select('id,status,verification').eq('id',run.repair_id).maybeSingle();
  if(!repair||!['dispatched','patching','validating'].includes(repair.status))continue;
  if(repair.verification?.pullRequest&&repair.verification?.inProcessValidation?.status==='passed')continue;
  active.push({repairId:run.repair_id,runId:Number(run.run_id)});
  if(active.length>=limit)break;
 }
 return active;
}
export async function completeParisInProcessRun(runId:number,status:'completed'|'failed'){
 if(!isParisInProcessRunId(runId))return;
 const db=await requireAdminClient();
 const {error}=await db.from('paris_inprocess_runs').update({status,updated_at:new Date().toISOString()}).eq('run_id',runId).eq('status','in_progress');
 if(error)throw error;
}
/** Drive-error settlement (owner ruling, Dec 30, 2026 — a repair
 * must never hold a concurrency slot on a dead drive). Before this
 * function existed, a drive that threw — REPAIR_CANDIDATE_CHANGED_
 * AFTER_VALIDATION, PARIS_IMMUTABLE_OWNER, any deterministic code —
 * was caught by the tick route, formatted into the response, and
 * otherwise touched NOTHING: the row kept its active status, the
 * in-process run stayed in_progress, and every later tick re-drove
 * the same repair into the same throw while the slot stayed held.
 * The settle is the drive boundary's own cleanup, in the same tick:
 * the row the drive actually owned moves to 'blocked' (outside the
 * active set, so the slot frees immediately) with the drive's error
 * code and a driveError receipt recorded, and its run is closed
 * failed. 'blocked' is a resting state with existing re-entry (the
 * monitor's guarded blocked->queued requeue and the backlog
 * disposition), never a verdict: this path cannot write 'verified'
 * or 'failed', and the candidate/checkpoint are left untouched so a
 * re-drive resumes from them. Ownership is fenced exactly like the
 * other owned writes: a row rebound to another run, already
 * settled, already carrying a release, or verified is NOT this
 * drive's to touch, and the write itself is a monitor-guarded CAS —
 * losing the CAS is a noop, not an error. The payload deliberately
 * carries no worker_lease_until / actor_id / id: the guard treats
 * those as immutable on update (PARIS_IMMUTABLE_OWNER). */
export async function settleParisDriveError(args:{repairId:string;runId:number;errorCode:string}):Promise<'blocked'|'noop'>{
 const code=namespacedParisRepairErrorCode(args.errorCode).slice(0,160);
 const db=await requireAdminClient();
 const {data:row,error}=await db.from('paris_code_repairs')
  .select('id,status,ledger_revision,workflow_run_id,release_sha,verification')
  .eq('id',args.repairId).maybeSingle();
 if(error)throw error;
 if(!row||row.workflow_run_id!==args.runId)return 'noop';
 if(!['dispatched','patching','validating'].includes(row.status))return 'noop';
 if(row.release_sha!=null)return 'noop';
 const resumable=classifyRepairPhaseFailure(Error(code)).resumable===true;
 const {data,error:writeError}=await db.from('paris_code_repairs').update({
  transition_guard:executionGuard(row),
  status:'blocked',
  error_code:code,
  verification:{...(row.verification??{}),
   driveError:{code,runId:args.runId,resumable,at:new Date().toISOString()}},
  updated_at:new Date().toISOString(),
 }).eq('id',row.id).eq('status',row.status)
  .eq('ledger_revision',row.ledger_revision)
  .eq('workflow_run_id',args.runId)
  .select('id').maybeSingle();
 if(writeError)throw writeError;
 if(!data)return 'noop';
 await completeParisInProcessRun(args.runId,'failed').catch(()=>null);
 return 'blocked';
}
/** Crew division for an in-process repair (owner unification ruling,
 * Dec 26, 2026): one job, divided up front into lane-owned pieces that
 * work concurrently — not a relay. PARIS owns the code repair; where
 * the defect touches the other lanes' scopes, ELLIE (content and
 * learning surfaces), ZORA (compliance) and LIZZY (logistics) each own
 * a named piece, enqueued as that lane's own task in ai_tasks (the
 * lanes' engines claim by agent_type and sign their results with
 * their engine ids) at the moment the run is claimed, so the pieces
 * progress while PARIS patches. The publish checkpoint is the
 * convergence point: the verdict cannot fire until every piece has
 * landed, and the convergence receipt is recorded on the repair row.
 * For this first run the pieces are carried on PARIS's GitHub App
 * credential; each piece is attributed to its lane in the record
 * (lane-named task, lane-signed result), so when each lane's own
 * GitHub key lands, the same run shape files each piece under its
 * own key with no redesign.
 *
 * Governed team workflow (owner ruling, Dec 27, 2026): the ONE role
 * model these lanes operate under — who may patch, publish, verify,
 * communicate, or claim a deployment — lives in ./repair-governance.ts
 * (REPAIR_ROLE_MODEL) and is enforced there: PARIS coordinates and is
 * the only patcher and deploy claimant; ZORA verifies; ELLIE owns the
 * repair's customer-facing comms; LIZZY owns its admin/docs. The
 * verdict lines these specs demand (RULES / ACCEPTANCE / LANDING
 * CLEAR or BLOCKING) remain how each lane signs the run record; they
 * are recorded signals, not write permissions. */
export const PARIS_CREW_LANES=['ZORA','ELLIE','LIZZY'] as const;
/** The candidate evidence a crew piece judges alongside the goal.
 * The repair row carries the candidate in one of two shapes: a
 * completed candidate (branch object {name, sha} + base_sha) or a
 * resumable planner checkpoint (candidate.checkpoint {branch,
 * baseSha, headSha, changedFiles, summary}). Until this line was
 * composed into the crew tasks, every panel judged a goal with no
 * candidate in view and blocked on the absence itself ("no concrete
 * code changes provided in the candidate", "cannot confirm whether
 * the proposed fix addresses the root cause") — a CLEAR convergence
 * was unreachable by construction, so no repair could ever reach
 * publish. The checkpoint standard in parisCrewTaskSpecs states the
 * proceed-gate the verdict lines were always defined as:
 * implementation and test evidence are produced by the planner and
 * verified at the independent validation step after this checkpoint,
 * never here. */
export function parisCandidateEvidenceLine(repair:any):string{
 const candidate=repair?.candidate??null;
 if(!candidate||typeof candidate!=='object')return '';
 const checkpoint=(candidate as any)?.kind==='planner-checkpoint'?(candidate as any).checkpoint:null;
 const branch=checkpoint?String(checkpoint.branch??''):(typeof (candidate as any)?.branch==='string'?String((candidate as any).branch):String((candidate as any)?.branch?.name??''));
 const head=checkpoint?String(checkpoint.headSha??''):String((candidate as any)?.branch?.sha??'');
 const base=checkpoint?String(checkpoint.baseSha??''):String((candidate as any)?.base_sha??'');
 const filesRaw=checkpoint?(checkpoint.changedFiles??[]):((candidate as any)?.changedFiles??[]);
 const files=Array.isArray(filesRaw)?filesRaw.map((f:any)=>String(f)).filter(Boolean).slice(0,12):[];
 const summary=checkpoint?String(checkpoint.summary??'').slice(0,300):'';
 if(!branch&&!head)return '';
 return ` Candidate on record: branch ${branch||'unknown'}, head ${head||'unknown'}${base?`, base ${base}`:''}.${files.length?` Changed files: ${files.join(', ')}.` : ''}${summary?` Planner summary: ${summary}`:''} Judge the candidate on record together with the goal and the diagnostics.`;
}
export function parisCrewTaskSpecs(repair:any){
 const goal=String(repair?.goal??'').slice(0,900);
 const repairId=String(repair?.id??'');
 const shared=`This is one lane-owned piece of a single synchronized PARIS repair job (repair ${repairId}). The whole crew works this one job together; your piece runs concurrently with the others, not after them. Repair goal: ${goal}.${parisCandidateEvidenceLine(repair)} Checkpoint standard: this piece is a proceed-gate — judge the goal, the diagnostics, your lane's requirements, and the candidate on record when one is shown. Implementation and test evidence are produced by the planner and verified at the independent validation step that follows this checkpoint; do not block solely because that later evidence does not exist yet. Block only for a specific named defect in the goal, the diagnostics, your lane's requirements, or the candidate on record.`;
 return [
  {lane:'ZORA',title:`[paris-crew ${repairId.slice(0,8)}] ZORA rules and security review`,
   command:`${shared} Assess the actual defect and affected paths against existing security, tenant isolation, data integrity, authorization, privacy and publish requirements. Identify the concrete safeguards and regression evidence the candidate must preserve. When this is a website repair, also check image provenance, brand identity, substantive page content and a legitimate next step. Read-only: do not change, send, publish or delete anything. Report RULES CLEAR when the proposed repair can proceed under these requirements, or RULES BLOCKING with the specific unresolved issue. Do not attest that a candidate passed a test you have not verified.`},
  {lane:'ELLIE',title:`[paris-crew ${repairId.slice(0,8)}] ELLIE user impact and acceptance review`,
   command:`${shared} Identify the actual users and features affected by this defect. Define the acceptance walk and the regression cases for the current repair goal, using the available incident evidence. Distinguish evidence already observed from tests still owed at candidate or production acceptance. Read-only: do not modify or publish anything. Report ACCEPTANCE CLEAR when the acceptance criteria are complete and the repair may proceed to independent validation, or ACCEPTANCE BLOCKING with the unresolved issue. Do not claim the release is user-verified before the acceptance walk passes.`},
  {lane:'LIZZY',title:`[paris-crew ${repairId.slice(0,8)}] LIZZY release and dependencies review`,
   command:`${shared} Identify this repair's deployment dependencies, source records, current overlapping work, required CI gate, and the exact version and live acceptance checks to be performed after merge. Read-only: do not modify, send, publish, dispatch or delete anything. Report LANDING CLEAR when the candidate has an appropriate protected release path and no identified sequencing conflict, or LANDING BLOCKING with the specific blocker. A pre-publication verdict is readiness evidence; the actual merge, live version and acceptance receipts must be verified separately after release.`},
 ];
}
/** Each lane's own GitHub App identity (created and mint-proven
 * Dec 26, 2026; credentials in platform_secrets under
 * {LANE}_GITHUB_APP_*). Recorded on every crew artifact so the run
 * record attributes each lane's work to that lane's own key. PARIS's
 * own app is the platform's GITHUB_APP_* credential. */
export const CREW_SIGNING_APPS:Record<string,{appId:string;installationId:string}> = {
 PARIS:{appId:'5477907',installationId:'178075626'},
 ELLIE:{appId:'6403757',installationId:'197688329'},
 LIZZY:{appId:'6403758',installationId:'197688416'},
 ZORA:{appId:'6403759',installationId:'197688493'},
};
/** A lane's verdict is read from the CONTENT of its result, never
 * inferred from task completion (owner order, Dec 26, 2026): the task
 * specs demand a verdict line first — RULES / ACCEPTANCE / LANDING
 * CLEAR or BLOCKING. A completed task whose verdict line says
 * BLOCKING is a DISSENT, not a landing; a completed task with no
 * parseable verdict line has not signed. */
export function parisCrewVerdictOf(task:any):{verdict:'CLEAR'|'BLOCKING'|'unparsed';line:string|null}{
 const head=[typeof task?.result_json==='string'?task.result_json:JSON.stringify(task?.result_json??''),String(task?.tool_output??'')].join(' ').slice(0,1200);
 const match=head.match(/\b(RULES|ACCEPTANCE|LANDING)\s+(CLEAR|BLOCKING)\b/);
 if(match)return {verdict:match[2] as 'CLEAR'|'BLOCKING',line:match[0]};
 return {verdict:'unparsed',line:null};
}
/** The lane's CURRENT piece: the original task, or its latest reopen
 * when a dissent reopened the piece inside the same run. */
export async function latestParisCrewTask(db:any,repairId:string,lane:string,runId?:number){
 const {data}=await db.from('ai_tasks')
  .select('id,status,result_json,tool_output,error_message,updated_at,created_at,correlation_id')
  .like('correlation_id',runId!=null?`paris-repair:${repairId}:${lane}:run:${runId}:%`:`paris-repair:${repairId}:${lane}%`)
  .order('created_at',{ascending:false}).limit(1);
 return data?.[0]??null;
}
export async function readParisCrewConvergence(db:any,repairId:string,runId?:number){
 const pieces:any[]=[];
 for(const lane of PARIS_CREW_LANES){
  const task=await latestParisCrewTask(db,repairId,lane,runId);
  const {verdict,line}=task?parisCrewVerdictOf(task):{verdict:'unparsed' as const,line:null};
  const status=task?.status??'missing';
  // A BLOCKING verdict is a signed dissent only when it names its
  // blocker (owner ruling, Dec 28, 2026): the lane specs require
  // "BLOCKING with the specific unresolved issue / the specific
  // blocker", and the bare first-line-only form the reviewers record
  // names none. An unnamed blocking is an unsigned stop — it is
  // re-asked by name under crew-dissent.mjs, never counted as dissent
  // and never able to hold the fold on its own.
  const blocker=status==='completed'&&verdict==='BLOCKING'?crewBlockerText(task):null;
  pieces.push({lane,taskId:task?.id??null,status,verdict,verdictLine:line,blocker,
   dissented:status==='completed'&&verdict==='BLOCKING'&&blocker!=null,
   unsignedBlocking:status==='completed'&&verdict==='BLOCKING'&&blocker==null,
   signed:status==='completed'&&verdict==='CLEAR',
   signingApp:CREW_SIGNING_APPS[lane]??null,
   result:String(task?.result_json?.verdict??task?.result_json?.summary??task?.tool_output??'').slice(0,300)||null,
   error:task?.error_message??null,updatedAt:task?.updated_at??null});
 }
 return {landed:pieces.every(p=>p.signed),dissented:pieces.filter(p=>p.dissented),pieces};
}
/** Dissent routing (protocol Step 6): a lane whose verdict dissents
 * has its piece REOPENED inside the same run — a fresh task carrying
 * the dissent, which the lane's engine re-executes; the convergence
 * readers above always read the lane's latest task, so the reopened
 * piece supersedes the dissented one in the record. Idempotent: an
 * already-open reopen is returned, never duplicated. */
export async function enqueueParisCrewReopen(db:any,repairId:string,lane:string,note:string,runId?:number){
 const prefix=`paris-repair:${repairId}:${lane}${runId!=null?`:run:${runId}`:''}:reopen:`;
 const {data:existing}=await db.from('ai_tasks').select('id,status,correlation_id')
  .like('correlation_id',`${prefix}%`).order('created_at',{ascending:false}).limit(1);
 const open=existing?.[0];
 if(open&&!['completed','failed','blocked','cancelled'].includes(open.status))return open.id;
 const {data:repair}=await db.from('paris_code_repairs').select('id,goal,actor_id,candidate').eq('id',repairId).maybeSingle();
 const spec=parisCrewTaskSpecs(repair??{id:repairId,goal:''}).find(s=>s.lane===lane);
 if(!spec)throw Error('PARIS_CREW_LANE_UNKNOWN');
 const round=open?Number(String(open.correlation_id).slice(prefix.length))+1:1;
 const command=`${spec.command}\n\nREOPENED INSIDE THE SAME RUN (dissent round ${round}): your previous piece on this repair ended in a BLOCKING verdict or a blocking stop. The dissent on record: ${String(note??'').slice(0,600)}. Re-run your piece against the run's current state — the contradiction is reconciled inside this run, never carried past it — and issue a fresh verdict line first (the same CLEAR / BLOCKING line your piece requires).`;
 const {data,error}=await db.from('ai_tasks').insert({
  agent_type:lane,title:`${spec.title} [reopen ${round}]`,description:command,command,
  status:'pending',correlation_id:`${prefix}${round}`,
  user_id:repair?.actor_id??null,requested_by:repair?.actor_id??null,max_attempts:3,attempts:0,
 }).select('id').single();
 if(error)throw error;
 return data.id;
}
/** Checkpoint 1 (protocol Step 3): the four pieces meet at root cause
 * BEFORE the fix finishes drafting. The driver calls this once the
 * planner's first checkpoint exists on the candidate; the receipt is
 * written to the row whatever the outcome — convergence, wait, or
 * dissent — so the record shows the pieces actually met. */
export async function recordParisCheckpoint1(id:string,runId:number){
 const db=await requireAdminClient();
 const convergence=await readParisCrewConvergence(db,id,runId);
 const {data:fresh,error}=await db.from('paris_code_repairs').select('ledger_revision,verification,status').eq('id',id).maybeSingle();
 if(error)throw error;
 await updateOwnedRepair(id,runId,fresh.ledger_revision,fresh.status,{
  verification:{...(fresh.verification??{}),checkpoint1:{...convergence,at:new Date().toISOString()}},
 });
 return convergence;
}
/** Record the convergence receipt on the repair row (called by the
 * driver at the publish checkpoint, in the 'validating' state the
 * publish claim owns). Every lane's piece, its own task id, its own
 * terminal status and its signed result head — the run's division and
 * its convergence, from the lanes' own records. */
export async function recordParisCrewConvergence(id:string,runId:number){
 const db=await requireAdminClient();
 const convergence=await readParisCrewConvergence(db,id,runId);
 const {data:fresh,error}=await db.from('paris_code_repairs').select('ledger_revision,verification,candidate').eq('id',id).maybeSingle();
 if(error)throw error;
 // Idempotent per signature (cancelled-gate root fix, Dec 30, 2026):
 // the drive calls this every cycle, and the lanes' latest tasks do
 // not change while validation waits — so an unchanged convergence
 // was re-recorded every few minutes for hours (48 identical
 // lane-verdict events per lane on the demonstration repair), each
 // write re-stamping updated_at and renewing the lease the stall
 // timeouts read, which is why no timeout could ever fire on a
 // waiting repair. Same head, same pieces, same verdicts: the record
 // already stands — write nothing, append nothing.
 const signature=parisCrewConvergenceSignature(convergence,(fresh as any)?.candidate?.branch?.sha);
 if((fresh.verification as any)?.crewConvergence?.signature===signature)return convergence;
 await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{
  verification:{...(fresh.verification??{}),crewConvergence:{...convergence,signature,signing:{PARIS:CREW_SIGNING_APPS.PARIS,ELLIE:CREW_SIGNING_APPS.ELLIE,LIZZY:CREW_SIGNING_APPS.LIZZY,ZORA:CREW_SIGNING_APPS.ZORA},at:new Date().toISOString()}},
 });
 // Governed event log: each lane's verdict joins the repair's shared
 // record under the same repair ID. A verdict is a recorded signal
 // (Dec 8 no-bottleneck rule) — appending it here gates nothing.
 for(const piece of convergence.pieces){
  await appendRepairGovernanceEvent(db,{repairId:id,actor:piece.lane as 'ZORA'|'ELLIE'|'LIZZY',event:'lane-verdict',
   payload:{verdict:piece.verdict,line:piece.verdictLine??null,status:piece.status,taskId:piece.taskId??null,runId}});
 }
 return convergence;
}
/** Dissent handling (protocol Step 6, root-fixed Dec 28, 2026 under the
 * owner's ruling the same night). The pre-fix drive reopened ONLY the
 * dissenting lane, with that lane's own prior verdict as the reopen's
 * only new input: the candidate never changed, the planner was never
 * re-engaged, no round counter existed, and a reopened lane has
 * returned CLEAR zero times ever — one repair reached 14 rounds and,
 * at concurrency 1, the loop starved the whole line. The law now lives
 * in crew-dissent.mjs; this function performs its durable writes:
 *  - 'reask-unnamed': a BLOCKING that named no blocker is not a signed
 *    dissent. The lane is reopened ONCE per bound with an instruction
 *    to name its blocker or sign CLEAR.
 *  - 'reengage-planner': a signed dissent becomes a corrective
 *    instruction to the PLANNER. The completed candidate is rebuilt as
 *    a resumable planner checkpoint on the same branch and head, the
 *    per-head receipts of the superseded candidate are cleared, and
 *    the row returns to 'patching' so the drive's own prepare phase
 *    runs the corrective pass; the lanes then re-judge the NEW head
 *    (enqueueParisCrewRejudgment).
 *  - 'settle-unspecified' / 'settle-unresolved': the bound is spent.
 *    The row settles 'blocked' under the named code, with the dissent
 *    history on the row — a terminal disposition the superseded-settle
 *    machinery can later re-drive, never an infinite reopen. */
export async function handleParisCrewDissent(id:string,runId:number,convergence:any){
 const db=await requireAdminClient();
 const {data:fresh,error}=await db.from('paris_code_repairs').select('ledger_revision,verification,status,candidate').eq('id',id).maybeSingle();
 if(error)throw error;
 if(!fresh||fresh.status!=='validating')return {action:'wait'};
 const candidateSha=typeof fresh.candidate?.branch?.sha==='string'?fresh.candidate.branch.sha:null;
 const state=normalizeCrewDissentState(fresh.verification?.crewDissent);
 const decision=crewDissentDecision({pieces:convergence.pieces,state,candidateSha});
 const now=new Date().toISOString();
 if(decision.action==='wait')return decision;
 if(decision.action==='reask-unnamed'){
  let next=state;
  for(const entry of decision.lanes??[]){
   await enqueueParisCrewReopen(db,id,entry.lane,
    `Your previous piece on this repair ended in a BLOCKING verdict that named no blocker. A blocking verdict without the specific blocker is not a signed dissent and cannot hold this repair (owner ruling, Dec 28, 2026). Re-run your piece against the run's current state and either sign CLEAR, or sign BLOCKING with the specific blocker named — the exact unresolved issue, in your verdict text.`,runId).catch(()=>null);
   next=advanceCrewDissentState(next,{type:'reask-unnamed',lane:entry.lane,head:candidateSha},now);
  }
  await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{
   verification:{...(fresh.verification??{}),crewDissent:next}});
  return {...decision,state:next};
 }
 if(decision.action==='settle-unspecified'||decision.action==='settle-unresolved'){
  const next=advanceCrewDissentState(state,{type:'settled',code:decision.code,head:candidateSha},now);
  await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{status:'blocked',error_code:decision.code,
   verification:{...(fresh.verification??{}),crewDissent:next}});
  return {...decision,state:next};
 }
 // reengage-planner: the dissent goes back to the planner as a
 // corrective instruction on the SAME branch. The checkpoint is
 // rebuilt from the completed candidate (branch, base, head, files,
 // commits all preserved), so the pass continues the existing patch
 // instead of starting a new one. Checkpoint 1 and the convergence /
 // validation receipts belong to the superseded head and are cleared;
 // the dissent record itself is kept.
 const checkpoint=reconstructPlannerCheckpoint(fresh.candidate,crewCorrectiveInstruction(decision.dissents,candidateSha),runId,now);
 const next=advanceCrewDissentState(state,{type:'planner-reengaged',head:candidateSha,dissents:decision.dissents},now);
 const verification:Record<string,unknown>={...(fresh.verification??{}),crewDissent:next};
 delete verification.checkpoint1;
 delete verification.crewConvergence;
 delete verification.inProcessPullRequest;
 delete verification.inProcessValidation;
 // No worker_lease_until in this write: the execution guard treats
 // that column as immutable on update (PARIS_IMMUTABLE_OWNER, proven
 // against production Dec 29, 2026) and its dissent re-engagement
 // leg (migration 20261229040000) renews the lease itself. The
 // caller-supplied value here is what killed every dissent-bearing
 // arc after Checkpoint 1 before that leg existed.
 await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{
  status:'patching',candidate:{kind:'planner-checkpoint',checkpoint},verification});
 return {...decision,state:next,headBefore:candidateSha};
}
/** Fresh crew judgment for a corrected candidate: after a corrective
 * planner pass lands a new head, every lane re-judges the CURRENT
 * candidate (a lane's earlier CLEAR was for the superseded head and
 * signs nothing now). Tasks ride the reopen correlation family — the
 * convergence readers read each lane's latest task — with a note that
 * names the dissent that drove the correction and the new head. */
export async function enqueueParisCrewRejudgment(id:string,runId:number){
 const db=await requireAdminClient();
 const {data:fresh,error}=await db.from('paris_code_repairs').select('ledger_revision,verification,status,candidate').eq('id',id).maybeSingle();
 if(error)throw error;
 const head=typeof fresh?.candidate?.branch?.sha==='string'?fresh.candidate.branch.sha:null;
 const state=normalizeCrewDissentState(fresh?.verification?.crewDissent);
 if(!fresh||fresh.status!=='validating'||!head||!state.awaitingRejudge)return {enqueued:false};
 const lastReengagement=[...state.history].reverse().find((entry:any)=>entry?.action==='planner-reengaged');
 const dissents:Array<any>=Array.isArray(lastReengagement?.dissents)?lastReengagement.dissents:[];
 const correctedFilesRaw=(fresh.candidate as any)?.kind==='planner-checkpoint'?(fresh.candidate as any)?.checkpoint?.changedFiles??[]:((fresh.candidate as any)?.changedFiles??[]);
 const correctedFiles=Array.isArray(correctedFilesRaw)?correctedFilesRaw.map((f:any)=>String(f)).filter(Boolean).slice(0,12):[];
 const note=`The candidate changed in response to your crew's signed dissent: new head ${head}. The dissent that drove the correction: ${dissents.map((d:any)=>`${d.lane} ${d.verdictLine??'BLOCKING'}: ${d.blocker??''}`).join(' | ').slice(0,560)||'see the repair record'}.${correctedFiles.length?` Changed files in the corrected candidate: ${correctedFiles.join(', ')}.`:''} Re-judge the CURRENT candidate from your lane and issue a fresh verdict line first — CLEAR, or BLOCKING with the specific blocker named.`;
 for(const lane of PARIS_CREW_LANES){
  await enqueueParisCrewReopen(db,id,lane,note,runId).catch(()=>null);
 }
 const next=advanceCrewDissentState(state,{type:'rejudge-enqueued',head},new Date().toISOString());
 await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{
  verification:{...(fresh.verification??{}),crewDissent:next}});
 return {enqueued:true,head};
}
/** Reconcile historical labels only when the original source has independent
 * acceptance on the same release. This observer never resumes a course job. */
export async function linkVerifiedParisRepairsToRelease(releaseSha:string){
 if(!/^[a-f0-9]{40}$/.test(releaseSha))throw Error('PARIS_RELEASE_LINK_SHA_REQUIRED');
 const db=await requireAdminClient();
 const {data:rows,error}=await db.from('paris_code_repairs')
  .select('*').eq('status','verified').is('release_sha',null)
  .order('created_at',{ascending:true}).limit(2000);
 if(error)throw error;
 if(rows?.length===2000)throw Error('PARIS_RELEASE_LINK_SCAN_LIMIT');
 if(!rows?.length)return {linked:0,skipped:[],stale:0};

 const runs=await gh(`/actions/runs?head_sha=${releaseSha}&per_page=100`);
 const ciRuns=await gh(`/actions/workflows/ci.yml/runs?branch=main&head_sha=${releaseSha}&per_page=100`);
 const ci=(ciRuns.workflow_runs??[]).filter((run:any)=>run.head_sha===releaseSha&&run.head_branch==='main'&&
  run.path==='.github/workflows/ci.yml'&&['push','workflow_dispatch'].includes(run.event)&&
  run.head_repository?.full_name===REPAIR_REPOSITORY).sort((a:any,b:any)=>b.id-a.id)[0];
 const ciInventory=ci?.status==='completed'&&ci.conclusion==='success'
  ?await readOriginalJobInventory({api:path=>gh('/'+path),runId:ci.id}):null;
 const gate=ciInventory?latestOriginalNamedJobs(ciInventory,ci.id).get('CI Required Gate'):null;
 const ciPassed=gate?.status==='completed'&&gate.conclusion==='success';
 const {controller}=await resolveParisReleaseOwner({sha:releaseSha,runs:runs.workflow_runs,token:currentWorkflowGitHubToken(),gh});
 const inventory=controller?.status==='completed'&&controller.conclusion==='success'
  ? await readOriginalJobInventory({api:path=>gh('/'+path),runId:controller.id}) : null;
 const named=inventory?[...latestOriginalNamedJobs(inventory,controller.id).values()]:[];
 const worker=inspectControlledCourseJobs({jobs:named,total_count:named.length});
 const evidenceByOrigins=new Map<string,Record<string,unknown>>();
 const proofForRow=async(repair:any)=>{
  const result={releaseSha,tests:ciPassed?'passed':'unverified',ciRunId:ci?.id,ciGateJobId:gate?.id,deployments:'unverified'};
  if(!repair.source_job_id)return {...result,reasonCode:'ORIGINAL_OUTCOME_REQUIRED'};
  if(!inventory||worker.state!=='passed')return {...result,reasonCode:'CONTROLLER_EVIDENCE_REQUIRED'};
  const origins=requiredReleaseLinkOrigins(repair);
  const key=origins.join('|');
  if(!evidenceByOrigins.has(key)){
   const targets=repair.verification?.protectedMerge?[...REPAIR_DEPLOYMENTS,STORE_REPAIR_DEPLOYMENT]:REPAIR_DEPLOYMENTS;
   const web=inspectNativeWebJobs({sha:releaseSha,parentRunId:controller.id,inventory,
    workflows:targets.filter(t=>t.workflow!=='deploy-google-course-worker.yml').map(t=>t.workflow)});
   const runtime=await verifyParisRuntimeOrigins({origins,releaseSha,protectedMerge:Boolean(repair.verification?.protectedMerge)});
   evidenceByOrigins.set(key,{...result,deployments:web.state==='verified'?'passed':'unverified',
    webDeploymentEvidence:web,courseDeploymentEvidence:{...worker,approvedSha:releaseSha,controllerRunId:controller.id},
    runtimeOrigins:runtime.origins,runtimeVerifiedAt:runtime.passed?runtime.checkedAt:null});
  }
  const inclusionSha=repairInclusionSha(repair);
  let inclusion=null;
  if(inclusionSha){
   const comparison=await gh(`/compare/${inclusionSha}...${releaseSha}`);
   inclusion={status:comparison.status,baseSha:comparison.base_commit?.sha,
    headSha:comparison.merge_base_commit?.sha===inclusionSha?releaseSha:null};
  }
  const source=await db.from('ultimate_build_jobs').select('id,build_id,status,payload,execution_generation')
   .eq('id',repair.source_job_id).maybeSingle();
  if(source.error)throw source.error;
  let originalOutcome=null;
  if(source.data?.status==='completed'&&source.data.payload?.codeRepairId===repair.id&&source.data.payload?.codeRepairSha===releaseSha){
   const build=await db.from('ultimate_course_builds').select('id,course_id,status,profile').eq('id',source.data.build_id).maybeSingle();
   if(build.error)throw build.error;
   if(build.data){
    const outcome=await readCourseOutcome(db,repair,releaseSha,source.data,build.data);
    originalOutcome={...outcome,kind:'course-job',repairId:repair.id,sourceJobId:source.data.id,releaseSha,
     executionGeneration:source.data.execution_generation};
   }
  }
  return {...evidenceByOrigins.get(key),inclusion,originalOutcome};
 };
 return linkVerifiedRepairsToRelease(db,rows??[],proofForRow);
}
/** The candidate path rules, shared by in-process validation and
 * ZORA's Checkpoint-2 re-derivation so both read the same law: add /
 * modify only, no protected paths, no boundary escapes. */
export function parisCandidatePathViolations(files:any[]):string[]{
 const protectedPath=/^(apps\/admin\/app\/api\/(cron\/paris-code-repair|dev-studio|internal)(\/|$)|lib\/ai\/paid-inference[^/]*|\.github(\/|$)|scripts(\/|$)|lib\/(devstudio|ai\/runtime|auth|rbac|supabase|secrets)(\/|\.|$)|lib\/paris-workflow-identity\.ts$|AGENTS\.md$|Dockerfile(\.|$)|(package(-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$)/;
 const protectedName=/(^|\/)(tsconfig[^/]*\.json|vitest\.config\.[^/]+|eslint\.config\.[^/]+|\.npmrc|AGENTS\.md)$/;
 const unsafePath=/(^|\/)(node_modules|\.next)(\/|$)|(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519)[^/]*)$/i;
 const violations:string[]=[];
 for(const file of files??[]){
  const path=String(file?.filename??'');
  if(!['added','modified'].includes(String(file?.status)))violations.push(`shape:${path}:${String(file?.status)}`);
  if(protectedPath.test(path)||protectedName.test(path))violations.push(`protected:${path}`);
  if(path.includes('..')||path.startsWith('/')||path.startsWith('.git/')||unsafePath.test(path))violations.push(`boundary:${path}`);
 }
 return violations;
}
async function laneGitHub(token:string,path:string){
 const response=await fetch(`https://api.github.com/repos/${REPAIR_REPOSITORY}${path}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json'},cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error(`LANE_GITHUB_HTTP_${response.status}`);
 return response.json();
}
/** Checkpoint 2 (protocol Step 5), EXECUTED — not attested (owner
 * order, Dec 26, 2026). Each lane's verification runs here as a real
 * tool action under that lane's OWN GitHub App key, and the raw
 * evidence lands on the repair record: PARIS proves the candidate is
 * contained in main; ELLIE reads the landed files back from main
 * under her key and proves the served content is the candidate
 * content; LIZZY reads the serving version back and scans the queues
 * under her key; ZORA re-derives the candidate diff under her key and
 * re-applies the path law, and audits the run record's completeness.
 * A lane whose credential is unavailable or whose check fails is
 * recorded as failed with its reason — never waved through. */
export async function runParisCrewCheckpoint2(snapshot:any,acceptedSha:string){
 const candidate=snapshot?.candidate??{};
 const candidateSha=String(candidate?.branch?.sha??'');
 const baseSha=String(candidate?.base_sha??'');
 const checks:any[]=[];
 const run=async(lane:string,appId:string|null,fn:()=>Promise<{ok:boolean;evidence:any}>)=>{
  try{const r=await fn();checks.push({lane,appId,at:new Date().toISOString(),...r});}
  catch(error){checks.push({lane,appId,at:new Date().toISOString(),ok:false,evidence:{error:String((error as Error)?.message??error).slice(0,200)}});}
 };
 await run('PARIS',CREW_SIGNING_APPS.PARIS.appId,async()=>{
  const comparison=await gh(`/compare/${candidateSha}...main`);
  return {ok:['ahead','identical'].includes(String(comparison?.status)),evidence:{candidateSha,compareStatus:comparison?.status??null,acceptedSha}};
 });
 for(const lane of ['ELLIE','LIZZY','ZORA'] as const){
  const identity=await getLaneGitHubAppToken(lane).catch(()=>null);
  if(!identity){checks.push({lane,appId:CREW_SIGNING_APPS[lane].appId,at:new Date().toISOString(),ok:false,evidence:{error:'LANE_CREDENTIAL_UNAVAILABLE'}});continue;}
  if(lane==='ELLIE')await run('ELLIE',identity.appId,async()=>{
   const comparison=await laneGitHub(identity.token,`/compare/${baseSha}...${candidateSha}`);
   const files=(comparison?.files??[]) as any[];
   let matched=0,checked=0;
   for(const file of files.slice(0,10)){
    checked++;
    const content=await laneGitHub(identity.token,`/contents/${encodeURIComponent(String(file.filename))}?ref=main`).catch(()=>null);
    if(content?.sha&&file?.sha&&content.sha===file.sha)matched++;
   }
   return {ok:files.length>0&&matched===checked,evidence:{files:files.length,readBackChecked:checked,readBackMatched:matched}};
  });
  if(lane==='LIZZY')await run('LIZZY',identity.appId,async()=>{
   const version=await fetch('https://admin.elevateforhumanity.org/api/version',{cache:'no-store',signal:AbortSignal.timeout(15000)}).then(r=>r.json()).catch(()=>null);
   const servingSha=String(version?.commitSha??'');
   const contains=servingSha?await laneGitHub(identity.token,`/compare/${candidateSha}...${servingSha}`).catch(()=>null):null;
   const db=await requireAdminClient();
   const {data:counts}=await db.from('paris_code_repairs').select('status');
   const byStatus:Record<string,number>={};
   for(const row of counts??[])byStatus[row.status]=(byStatus[row.status]??0)+1;
   const {count:activeRuns}=await db.from('paris_inprocess_runs').select('run_id',{count:'exact',head:true}).eq('status','in_progress');
   return {ok:Boolean(servingSha)&&['ahead','identical'].includes(String(contains?.status)),
    evidence:{servingSha:servingSha.slice(0,12),candidateContainedInServing:contains?.status??null,queueByStatus:byStatus,activeInProcessRuns:activeRuns??0}};
  });
  if(lane==='ZORA')await run('ZORA',identity.appId,async()=>{
   const comparison=await laneGitHub(identity.token,`/compare/${baseSha}...${candidateSha}`);
   const files=(comparison?.files??[]) as any[];
   const violations=parisCandidatePathViolations(files);
   const testPresent=files.some((f:any)=>String(f?.filename??'').startsWith('tests/')&&/\.test\.(tsx?|mjs)$/.test(String(f?.filename??'')));
   const v=snapshot?.verification??{};
   const recordAudit={jointClaim:Boolean(v.crewJointClaimAt),checkpoint1:Boolean(v.checkpoint1),crewConvergence:Boolean(v.crewConvergence),pullRequest:Boolean(v.pullRequest)};
   return {ok:violations.length===0&&testPresent&&recordAudit.jointClaim&&recordAudit.checkpoint1&&recordAudit.crewConvergence,
    evidence:{files:files.length,violations,testPresent,recordAudit}};
  });
 }
 return {at:new Date().toISOString(),allOk:checks.every(c=>c.ok),checks};
}
/** Zora's signing secret. Without it she cannot issue a verdict; the
 * verdict is then recorded as unavailable on the repair and certification
 * proceeds on the independent evidence alone (NO-BOTTLENECK rule,
 * Elizabeth, 2026-12-08 — her verdict is a recorded QA signal, never a
 * dependency of certification). */
async function zoraSigningSecret():Promise<string>{
 const {getSecret}=await import('@/lib/secrets');
 return (await getSecret('ZORA_VERIFICATION_SECRET').catch(()=>undefined))?.trim() ?? '';
}
export async function certifyVerifiedRepair(snapshot:any,verification:Record<string,unknown>,acceptedSha:string){
 const verified:Record<string,unknown>={...verification,acceptedReleaseSha:acceptedSha};
 // COMPLETION EVIDENCE GATE (Elizabeth, 2026-12-08 — completion is
 // enforced in code, not by instructions): certification may only be
 // written when the record carries all five production evidence items
 // (source commit, merging PR + merge commit, green exact-commit CI,
 // production serving the accepted commit, passing live verification).
 // On any miss the repair stays in its non-terminal 'verifying' state
 // with the machine-readable refusal persisted on the record; the next
 // monitor tick re-derives the evidence and retries. Zora's verdict
 // below remains a recorded QA signal and is never a gate input.
 const acceptance=await readReleaseAcceptance(gh,REPAIR_REPOSITORY,acceptedSha);
 if(!acceptance||!verified.webDeploymentEvidence||snapshot.candidate?.branch?.sha!==snapshot.verification?.pullRequest?.headSha){
  const missing=['EXACT_RELEASE_BROWSER_ACCESSIBILITY_AND_PATCH_RECEIPTS'];
  await update(snapshot,{verification:{...verified,releaseAcceptance:acceptance,completionBlocked:missing}});
  return {certified:false,missing};
 }
 verified.releaseAcceptance=acceptance;
 // RELEASE-SHA WRITE (Item 8, Dec 28, 2026): certification never
 // wrote the release_sha column — it only read it back through
 // certifiedRepairSha, so any repair reaching this point without the
 // deploying transition's earlier write threw
 // PARIS_ACCEPTED_SHA_EVIDENCE_REQUIRED after the gate passed and
 // its evaluated completionEvidence never landed. Resolve the SHA
 // from the record that already exists: the column itself, else this
 // repair's deploy-claim event in paris_repair_events (the claim the
 // publish driver recorded before advancing to 'deploying'),
 // cross-checked against the protected merge receipt. An unavailable
 // event log degrades to the column-only resolution, exactly like
 // the deploy claim itself does.
 let releaseResolution=resolveCertificationReleaseSha({snapshot,verification:verified,events:[]});
 if(!releaseResolution.releaseSha){
  try{
   const events=await createSupabaseRepairEventStore(await requireAdminClient()).list(snapshot.id);
   releaseResolution=resolveCertificationReleaseSha({snapshot,verification:verified,events});
  }catch{/* event log not wired here — column-only resolution stands */}
 }
 const effectiveSnapshot=releaseResolution.releaseSha?{...snapshot,release_sha:releaseResolution.releaseSha}:snapshot;
 const gate=evaluateRepairCompletion(effectiveSnapshot,verified,acceptedSha);
 verified.completionEvidence=gate.evidence;
 if(!gate.complete){
  verified.completionBlocked=gate.missing;
  verified.completionCheckedAt=gate.evidence.checkedAt;
  await update(snapshot,{verification:verified});
  return {certified:false,missing:gate.missing};
 }
 verified.completionBlocked=[];
 verified.completionCheckedAt=gate.evidence.checkedAt;
 // CREW FOUR-SIGNATURE CLOSE (Elizabeth, Dec 26, 2026 — her amendment
 // of the Dec 8 NO-BOTTLENECK rule FOR CREW-CLAIMED REPAIRS ONLY; the
 // rule stands untouched for every other repair, and ZORA's HMAC
 // signal below remains exactly what it was): a repair the crew
 // claimed jointly closes only with all four signatures in — PARIS's
 // completion evidence (the gate above), ELLIE's user-verified,
 // LIZZY's landed clean, ZORA's rules clean, each read from the
 // CONTENT of that lane's verdict — plus the executed Checkpoint-2
 // verification under each lane's own key. A missing or dissenting
 // signature is a named, persisted refusal; the repair stays
 // 'verifying' and the dissenting piece reopens inside the same run.
 if(snapshot.verification?.crewJointClaimAt){
  const conv=(verified as any).crewConvergence;
  const signaturesOk=conv?.landed===true&&Array.isArray(conv?.pieces)&&conv.pieces.length>0&&conv.pieces.every((p:any)=>p.verdict==='CLEAR'&&p.signed===true);
  let cp2=(verified as any).checkpoint2;
  if(signaturesOk&&!cp2){
   cp2=await runParisCrewCheckpoint2(snapshot,acceptedSha).catch((error:any)=>({at:new Date().toISOString(),allOk:false,checks:[],error:String(error?.message??error).slice(0,200)}));
   (verified as any).checkpoint2=cp2;
  }
  if(!signaturesOk||!cp2?.allOk){
   const missing=[...(signaturesOk?[]:['CREW_SIGNATURES_INCOMPLETE']),...(cp2&&!cp2.allOk?['CREW_CHECKPOINT2_INCOMPLETE']:[])];
   verified.completionBlocked=missing;
   verified.completionCheckedAt=new Date().toISOString();
   await update(snapshot,{verification:verified});
   return {certified:false,missing};
  }
 }
 // ZORA — consulted and recorded, never a gate (Item 4, 2026-12-07, as
 // decoupled by Elizabeth's NO-BOTTLENECK rule, 2026-12-08): Zora's
 // signed verdict, bound to this repair, this candidate and this
 // accepted release, is recorded on the repair as a QA signal — a
 // refusal can flag the repair for rework — but certification rests on
 // the independent CI/deployment/runtime/course evidence alone and
 // never waits on her verdict, its absence, or its rejection. The
 // agents work all together; none is a dependency of another.
 const zoraGate=zoraCertificationGate({verification:verified,repairId:snapshot.id,
  candidateSha:snapshot.candidate?.branch?.sha,acceptedReleaseSha:acceptedSha,
  secret:await zoraSigningSecret()});
 verified.zoraGate={allowed:zoraGate.allowed,code:zoraGate.code,reasons:zoraGate.reasons,
  checkedAt:new Date().toISOString()};
 if(certifiedRepairSha({...effectiveSnapshot,status:'verified',verification:verified})!==acceptedSha)
  throw Error('PARIS_ACCEPTED_SHA_EVIDENCE_REQUIRED');
 // The verified write itself carries release_sha (when the column
 // did not already) and the gate's evaluated completionEvidence —
 // built by buildVerifiedWrite from the evaluated gate, never
 // asserted. A refusal here (gate incomplete at write time, or no
 // resolvable release SHA) persists as a named completion block and
 // the repair stays 'verifying' for the next tick, exactly like a
 // gate refusal above.
 const verifiedWrite=buildVerifiedWrite({snapshot:effectiveSnapshot,verification:verified,gate,releaseSha:releaseResolution.releaseSha});
 if(!verifiedWrite.ok){
  verified.completionBlocked=verifiedWrite.missing;
  verified.completionCheckedAt=gate.evidence.checkedAt;
  await update(snapshot,{verification:verified});
  return {certified:false,missing:verifiedWrite.missing};
 }
 await update(snapshot,verifiedWrite.values);
 const db=await requireAdminClient();
 const {data,error}=await db.from('paris_code_repairs')
  .select('id,status,release_sha,verification,source_job_id,ledger_revision')
  .eq('id',snapshot.id).eq('ledger_revision',snapshot.ledger_revision).maybeSingle();
 if(error)throw error;
 if(data?.id!==snapshot.id||certifiedRepairSha(data)!==acceptedSha)throw Error('PARIS_ACCEPTED_SHA_READBACK_FAILED');
 // Journey stages (owner order, Jan 1, 2027): certification is the
 // seam where the deploy, verify and certify stages' evidence all
 // exists at once — the release SHA the train deployed, the
 // production evidence the verifying pass derived for it, and the
 // completed certification with ZORA's signed verdict recorded in
 // compliance_events by the verifying pass above. Record the three
 // stages as completed phase jobs so the repair's whole road is
 // readable from paris_repair_phase_jobs. Recording is evidence-
 // keeping, never a gate: a recording failure is stamped on the
 // record and certification stands (NO-BOTTLENECK, Dec 8, 2026).
 try{
  const stageDb=await requireAdminClient();
  const stageRunId=snapshot.workflow_run_id??null;
  await recordRepairPhaseCompletion(stageDb,{repairId:snapshot.id,phase:'deploy',runId:stageRunId,evidence:{
   releaseSha:acceptedSha,mergeCommitSha:(gate.evidence as any)?.mergeCommitSha??null}});
  await recordRepairPhaseCompletion(stageDb,{repairId:snapshot.id,phase:'verify',runId:stageRunId,evidence:{
   acceptedReleaseSha:acceptedSha,exactRuntimeSha:(verified as any).exactRuntimeSha??null,
   webDeploymentEvidence:(verified as any).webDeploymentEvidence??null}});
  await recordRepairPhaseCompletion(stageDb,{repairId:snapshot.id,phase:'certify',runId:stageRunId,evidence:{
   acceptedReleaseSha:acceptedSha,completionEvidenceComplete:true,
   zoraVerdict:(verified as any).zoraVerification?.verdict??null,
   zoraSignature:(verified as any).zoraVerification?.signature??null,
   complianceEventId:(verified as any).zoraLedger?.eventId??null}});
 }catch{/* stage recording is evidence-keeping only; the verified
  write and the compliance ledger row above are the certification
  receipt, and neither waits on this bookkeeping. */}
 return {certified:true,missing:[] as string[]};
}
/** Transitions originating in a signed repair run must retain that run's
 * ownership and expected state. A stale worker can never overwrite a newer
 * validation, release, or verified recovery receipt. */
function executionGuard(row:any,kind:'monitor'|'worker'='monitor'){
 return {id:row.id,revision:row.ledger_revision,from:row.status,run:row.workflow_run_id??null,kind};
}
function requireLease(row:any){
 if(!(Date.parse(row.worker_lease_until)>Date.now()))throw Error('PARIS_LEASE_REQUIRED');
}
async function updateOwnedRepair(id:string,runId:number,revision:number,expectedStatus:string,values:Record<string,unknown>,allowMissing=false){
 const db=await requireAdminClient();
 // The drive's execution transitions heal stale packets (Dec 30,
 // 2026): a row advanced by the system's own legitimate transitions
 // between this run's read and write is re-read and the write
 // re-based, instead of the execution dying on the stale packet.
 return applyOwnedParisRepairTransition(db,{id,runId,revision,expectedStatus,values,allowMissing,healStale:true});
}
async function infrastructureGitHub(path:string,init:RequestInit={}) {
 const token=await getGitHubAppToken();
 if(!token)throw Error('PARIS_INFRASTRUCTURE_APP_AUTHORITY_REQUIRED');
 const endpoint=path==='/graphql'?'https://api.github.com/graphql':`https://api.github.com/repos/${REPAIR_REPOSITORY}${path}`;
 const response=await fetch(endpoint,{...init,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok){
  let policyAbsent=false;
  if(response.status===404&&path==='/branches/main/protection'){
   const body=await response.json().catch(()=>null);
   policyAbsent=body?.message==='Branch not protected';
  }
  throw Object.assign(Error('PARIS_INFRASTRUCTURE_GITHUB_HTTP_'+response.status),{status:response.status,policyAbsent});
 }
 const result=await response.json();
 if(result.errors?.length)throw Error('PARIS_INFRASTRUCTURE_PULL_REQUEST_AUTOMERGE_REJECTED');
 return result;
}
/** Branch-policy reads need Administration: read, which the workflow job token
 * and some App installations lack. Resolve the configured policy credential
 * (a repository collaborator PAT) so protected-policy verification is not
 * silently downgraded to "unverified" for a permission reason. Falls back to
 * the verifier credential, then the App installation. */
async function parisPolicyGitHub(path:string,init:RequestInit={}) {
 const {getSecret}=await import('@/lib/secrets');
 const token=(process.env.PARIS_POLICY_TOKEN?.trim()
  ||await getSecret('PARIS_POLICY_TOKEN')
  ||process.env.PARIS_VERIFIER_TOKEN?.trim()
  ||await getSecret('PARIS_VERIFIER_TOKEN')
  ||'').trim();
 if(!token)return infrastructureGitHub(path,init);
 const endpoint=`https://api.github.com/repos/${REPAIR_REPOSITORY}${path}`;
 const response=await fetch(endpoint,{...init,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok){
  let policyAbsent=false;
  if(response.status===404&&path==='/branches/main/protection'){
   const body=await response.json().catch(()=>null);
   policyAbsent=body?.message==='Branch not protected';
  }
  throw Object.assign(Error('PARIS_POLICY_GITHUB_HTTP_'+response.status),{status:response.status,policyAbsent});
 }
 return response.json();
}
async function update(
 snapshot:{id:string;status:string;ledger_revision:number},values:Record<string,unknown>,
){
 if (!Number.isSafeInteger(snapshot.ledger_revision)) throw Error('PARIS_REPAIR_REVISION_REQUIRED');
 const db=await requireAdminClient();
 // Deliberately NOT self-healing (Dec 30, 2026): update() carries
 // externally-effectful receipts (a protected-merge request claims
 // exactly one external intent), and the ledger contract — pinned
 // by tests/worker/paris-repair-ledger-revision.test.mjs against
 // the real guard — is that two writers holding the same snapshot
 // produce exactly one success and one PARIS_REPAIR_SNAPSHOT_STALE.
 // Healing here would double-claim the intent. The self-healing
 // paths are the ones whose values are pure functions of the row:
 // the owned drive transitions (updateOwnedRepair) and the tick's
 // recovery writes (healTickGuardedWrite).
 const {data,error}=await db.from('paris_code_repairs')
  .update({...values,transition_guard:executionGuard(snapshot),updated_at:new Date().toISOString()})
  .eq('id',snapshot.id).eq('status',snapshot.status).eq('ledger_revision',snapshot.ledger_revision)
  .select('id,status,ledger_revision,updated_at,verification,release_sha,error_code').maybeSingle();
 if(error)throw error;
 if(!data)throw Error('PARIS_REPAIR_SNAPSHOT_STALE');
 Object.assign(snapshot,data);
}
/** Terminal failure disposition (owner cure, Dec 23, 2026): a repair
 * that can never execute from its row ends as 'failed' — a terminal
 * state with the real reason and its retry path recorded on the row —
 * never as a 'blocked' resting state. The write carries the signed
 * monitor transition guard and the same CAS fencing as every other
 * disposition; the database guard admits it only with a recorded
 * terminalDisposition (migration 20261223120000). Returns false when
 * the snapshot lost its compare-and-swap, so callers apply the same
 * lost-CAS discipline as the other disposition writes. */
async function failRepairTerminal(
 snapshot:{id:string;status:string;ledger_revision:number;attempt_count:number;verification?:unknown},
 disposition:{errorCode:string;reason:string;retryPath:string;verificationPatch?:Record<string,unknown>},
):Promise<boolean>{
 const db=await requireAdminClient();
 // Deliberately NOT self-healing (Dec 30, 2026): a terminal
 // disposition is a verdict computed from the snapshot's attempt
 // count; the callers treat a lost CAS as PARIS_REPAIR_DISPOSITION_
 // LOST_CAS and the next tick re-reads and re-derives it. Healing
 // would settle a verdict whose premise (the attempt count) may
 // have moved. The CAS below fences revision AND attempt count.
 const {data,error}=await db.from('paris_code_repairs').update({
  transition_guard:executionGuard(snapshot),status:'failed',error_code:disposition.errorCode,
  verification:{...((snapshot.verification??{}) as Record<string,unknown>),...(disposition.verificationPatch??{}),
   terminalDisposition:{state:'failed',errorCode:disposition.errorCode,reason:disposition.reason,
    retryPath:disposition.retryPath,at:new Date().toISOString()}},
  updated_at:new Date().toISOString(),
 }).eq('id',snapshot.id).eq('status',snapshot.status).eq('ledger_revision',snapshot.ledger_revision)
  .eq('attempt_count',snapshot.attempt_count).select('id').maybeSingle();
 if(error)throw error;
 return Boolean(data?.id);
}
/** The tick's blocked-recovery and candidate-retry writes (Dec 30,
 * 2026): these sites read their rows once at tick start and then make
 * GitHub calls, so their packets were the stalest in the machinery —
 * and because several of them do not pin ledger_revision in their
 * WHERE clause, one advanced row raised PARIS_STALE_EXECUTION and
 * aborted the ENTIRE tick. They now go through the self-healing
 * guarded writer: build() re-derives the values from the fresh row
 * (the advancing write's verification/history changes survive), and
 * a refused heal degrades to this site's historical outcome — an
 * empty result the caller ignores — instead of a thrown tick. */
async function healTickGuardedWrite(db:any,snapshot:any,build:(fresh:any)=>any|null,opts:{runPolicy?:'clear'}={}){
 try{
  const data=await applyGuardedParisRepairWrite(db,{id:snapshot.id,kind:'monitor',snapshot,build,
   runPolicy:opts.runPolicy,emptyCasCode:'PARIS_TICK_WRITE_LOST_CAS',selectColumns:'id'});
  return {data,error:null as null|unknown};
 }catch(error:any){
  if(error?.parisHealRefused)return {data:null,error:null as null|unknown};
  return {data:null,error};
 }
}
/** Owner-agent attribution (owner order, Jan 1, 2027: "Why is my name
 * stamped... there needs to be a column with the agents on jobs").
 * actor_id stays what it has always been — the authorizing admin
 * identity the claim path requires — but OWNERSHIP of a repair is the
 * agent doing the work, recorded in paris_code_repairs.owner_agent
 * (migration 20270102020000). The accountable agent is named by the
 * repair's own event record: the claim event's payload carries the
 * coordinator that took the job ('PARIS' for engine repairs — the
 * lanes' verdicts fold separately into verification.crewSignatures,
 * and ZORA's signature closes the journey in compliance_events).
 * This fold runs every tick over the rows the execution guard admits
 * monitor writes for (queued, blocked, and the same-status deploying/
 * verifying/verified legs), bounded per tick; rows in worker-held
 * states (dispatched, patching, validating) are covered at the claim
 * itself — claim_paris_core_dispatch stamps owner_agent in its
 * dispatch write (migration 20270102023000) and prepare binds the run
 * immediately after — and are folded here whenever they next rest in
 * an admitted state. A row whose claim event names no coordinator is
 * left null — ownership is folded from evidence, never invented. */
async function foldParisRepairOwnerAgents(db:any){
 const {data:rows,error}=await db.from('paris_code_repairs')
  .select('id,status,ledger_revision,attempt_count,workflow_run_id,verification,owner_agent')
  .is('owner_agent',null).in('status',['queued','blocked','deploying','verifying','verified'])
  .order('created_at',{ascending:true}).limit(25);
 if(error)throw error;
 if(!rows?.length)return 0;
 const ids=rows.map((row:any)=>row.id);
 const {data:claims,error:claimsError}=await db.from('paris_repair_events')
  .select('repair_id,payload,created_at').eq('event','claim').in('repair_id',ids)
  .order('created_at',{ascending:true});
 if(claimsError)throw claimsError;
 const coordinatorByRepair=new Map<string,string>();
 for(const claim of claims??[]){
  const coordinator=typeof claim?.payload?.coordinator==='string'?claim.payload.coordinator:'';
  if(coordinator&&!coordinatorByRepair.has(claim.repair_id))coordinatorByRepair.set(claim.repair_id,coordinator);
 }
 let folded=0;
 for(const row of rows){
  const coordinator=coordinatorByRepair.get(row.id);
  if(!coordinator)continue;
  const {data}=await healTickGuardedWrite(db,row,(fresh:any)=>fresh.owner_agent?null:{toStatus:fresh.status,values:{owner_agent:coordinator}});
  if(data)folded++;
 }
 return folded;
}
/** The named recovery class a blocked repair belongs to, when one of
 * the sweep's gated classes owns it (owner cure, Dec 23, 2026). A row
 * in a class is not parked: its class re-evaluates it every tick, and
 * the class's required input is recorded on the row so the wait is
 * named, never silent. Rows matching NO class are dispositioned by the
 * remainder pass in the tick (re-driven or terminal-failed). */
function parisBlockedRecoveryClass(
 repair:any,
 context:{events?:unknown;ownedTier?:unknown;zeroWriteServingBuild?:unknown;targetingServingBuild?:unknown;deliverableServingBuild?:unknown},
):{name:string;inputNeeded:string}|null{
 if(canResumeZeroWritePlannerRepair(repair,context.zeroWriteServingBuild))return {name:'zero-write-planner-resume',
  inputNeeded:'Owned-model and GitHub identity health plus the recorded checkpoint branch ref, on a serving build descending from the planner-proposal fix.'};
 if(canResumeStrategyExhaustedPlannerRepair(repair,context.targetingServingBuild))return {name:'strategy-exhausted-planner-resume',
  inputNeeded:'A serving build descending from the planner targeting fix merge.'};
 if(canResumeDeliverableGateRepair(repair,context.deliverableServingBuild))return {name:'deliverable-gate-resume',
  inputNeeded:'Owned-model and GitHub identity health plus the recorded checkpoint branch ref, on a serving build descending from the planner deliverable fix.'};
 if(canResumePlannerInspectionRepair(repair))return {name:'planner-inspection-resume',
  inputNeeded:'The source defect still failed on the current active, unpaused build.'};
 if(canRetryVerifiedGithubAppRepair(repair))return {name:'verified-github-app-retry',
  inputNeeded:'A fresh verified GitHub App identity (repository, contents and workflow authority).'};
 if(canResumeLegacyCpuEdit(repair,context.events,context.ownedTier)||canResumeContextBudgetRepair(repair)||canRetryHealthyProviderRepair(repair))return {name:'provider-recovery-resume',
  inputNeeded:'Owned-model health plus a verified GitHub read identity.'};
 if(canRetryRepair(repair))return {name:'candidate-retry',
  inputNeeded:'The recorded candidate branch comparison and failed-job evidence from its workflow run.'};
 return null;
}
/** Governed team workflow (owner ruling, Dec 27, 2026): governed
 * transitions append to the ONE per-repair event log
 * (public.paris_repair_events, via ./repair-governance.ts) keyed by the
 * repair's one ID. Recording is evidence, never a repair blocker: a
 * missing or failing log write is swallowed here — the repair's own
 * guarded transitions remain the authority — and the admin supervision
 * view labels the feed "not yet wired" wherever the log cannot be
 * read. The single exception is the deploy claim in the publish
 * driver, which must prove single-claim + test gate from the log
 * before a repair may advance to 'deploying'. */
async function appendRepairGovernanceEvent(db:any,input:{repairId:string;actor:'PARIS'|'ELLIE'|'LIZZY'|'ZORA';event:'intake'|'claim'|'lane-assignment'|'lane-verdict'|'test-gate-result'|'inference-fallback';payload?:Record<string,unknown>}){
 try{await recordRepairEvent(createSupabaseRepairEventStore(db),input);}catch{/* evidence only — never block the repair */}
}
/** Transitions originating at enqueue: a repair enters the ledger in
 * its initial queued state here, and every later state change is a
 * guarded transition on that original row (see update above and
 * updateOwnedRepair). */
export async function enqueueParisRepair(input:{actorId:string;goal:string;candidate?:any;fingerprint?:string;sourceJobId?:string}){
 const receipt=await enqueueParisRepairRow(input);
 // One intake queue, one repair ID: every admission — including a
 // deduped resubmission that returns the ORIGINAL receipt — is the
 // first entry in that repair's governed event log.
 const db=await requireAdminClient();
 await appendRepairGovernanceEvent(db,{repairId:receipt.id,actor:'PARIS',event:'intake',
  payload:{sourceJobId:input.sourceJobId??null,via:'enqueueParisRepair',...((receipt as any).intakeClass?{intakeClass:(receipt as any).intakeClass}:{})}});
 // Keep intake classification in the audit event. All enqueue paths return the same public receipt.
 return {id:receipt.id};
}
async function enqueueParisRepairRow({actorId,goal,candidate,fingerprint,sourceJobId}:{actorId:string;goal:string;candidate?:any;fingerprint?:string;sourceJobId?:string}){
 const db=await requireAdminClient();
 // A worker failure is durable across source releases. Reuse the original
 // receipt before upgrading legacy SHA-based fingerprints.
 let generationFingerprint:string|undefined;
 if(sourceJobId){
  // A terminal 'failed' row must never suppress a recurrence of the
  // same source failure (owner cure, Dec 23, 2026): reuse the oldest
  // live receipt; when only failed generations exist, fall through and
  // admit a fresh generation under a generation-scoped fingerprint.
  // Filter non-'failed' FIRST (review follow-up, Dec 24, 2026): reading
  // the oldest 25 generations unfiltered let 25+ failed generations hide
  // a live receipt beyond the window and admit a duplicate.
  const prior=await db.from('paris_code_repairs').select('id,status').eq('source_job_id',sourceJobId)
   .neq('status','failed').order('created_at',{ascending:true}).limit(1);
  if(prior.error)throw prior.error;
  const original=(prior.data??[])[0];
  if(original?.id)return {id:original.id};
  const failedPrior=await db.from('paris_code_repairs').select('id').eq('source_job_id',sourceJobId)
   .eq('status','failed').order('created_at',{ascending:false}).limit(1);
  if(failedPrior.error)throw failedPrior.error;
  const failed=(failedPrior.data??[])[0];
  if(failed?.id)generationFingerprint=`course:${sourceJobId}:quality:re:${String(failed.id).slice(0,8)}`;
 }
 if(fingerprint){
  // Fresh generation for an explicit fingerprint (owner directive,
  // Dec 26, 2026): a terminal 'failed' row must never suppress a
  // recurrence of the same owner-directed failure. Reuse a live receipt
  // when one exists; when only failed generations exist, admit a fresh
  // generation under a generation-scoped fingerprint, exactly as the
  // source-job path above does.
  const prior=await db.from('paris_code_repairs').select('id,status').eq('fingerprint',fingerprint)
   .neq('status','failed').order('created_at',{ascending:true}).limit(1);
  if(prior.error)throw prior.error;
  const original=(prior.data??[])[0];
  if(original?.id)return {id:original.id};
  const failedPrior=await db.from('paris_code_repairs').select('id').eq('fingerprint',fingerprint)
   .eq('status','failed').order('created_at',{ascending:false}).limit(1);
  if(failedPrior.error)throw failedPrior.error;
  const failed=(failedPrior.data??[])[0];
  if(failed?.id)generationFingerprint=`${fingerprint}:re:${String(failed.id).slice(0,8)}`;
 }
 // Dedup (2026-12-10): no explicit fingerprint and no source job used to
 // mean a random UUID per call, so the same repair submitted twice became
 // two rows (two agents/tasks for one repair). A deterministic goal
 // fingerprint lets the fingerprint upsert below dedupe resubmissions.
 const key=sourceJobId?(generationFingerprint??`course:${sourceJobId}:quality`):(generationFingerprint??fingerprint??repairGoalFingerprint(actorId,goal));
 // Intake guard (owner order, Dec 28, 2026): a goal whose cited defect
 // is database lesson state — the Dec 26 audit's "Reconcile the
 // published course" family — is not a code-patch repair. No source
 // edit flips an approved / is_published flag; all 23 such goals
 // admitted Dec 24-25 finished blocked with the planner correctly
 // reporting no justified edit exists. The row is still recorded —
 // under its deterministic fingerprint, so resubmissions dedupe to the
 // same receipt — as a named terminal disposition
 // (PARIS_INTAKE_DATA_RECONCILIATION), never queued for the planner
 // and never resting blocked. The execution guard admits inserts
 // only as 'queued' (PARIS_QUEUE_ONLY, proven live Dec 30, 2026), so
 // the row enters queued and is written off in this same admission
 // through the terminal writer the guard admits for queued rows —
 // the Course Builder data path named as its owner in the record.
 // (Audit 4.2, Dec 29: the previous born-blocked insert both named
 // a home no consumer exists for and is refused by the guard.)
 const intakeClass=classifyParisGoalIntake(goal);
 const admission=intakeClass==='data-reconciliation'
  ?{actor_id:actorId,goal:goal.slice(0,12000),fingerprint:key,status:'queued',error_code:PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE,candidate:candidate??null,source_job_id:sourceJobId??null,verification:{intake:{class:'data-reconciliation',disposition:'terminal-write-off-at-intake',owner:'course-builder-data-path',at:new Date().toISOString()}}}
  :{actor_id:actorId,goal:goal.slice(0,12000),fingerprint:key,status:'queued',candidate:candidate??null,source_job_id:sourceJobId??null};
 const {data,error}=await db.from('paris_code_repairs').upsert(admission,{onConflict:'fingerprint',ignoreDuplicates:true}).select('id').maybeSingle();
 if(error)throw error;
 if(data?.id){
  if(intakeClass==='data-reconciliation'){
   const inserted=await db.from('paris_code_repairs').select('id,status,ledger_revision,attempt_count,verification')
    .eq('id',data.id).maybeSingle();
   if(inserted.error)throw inserted.error;
   if(inserted.data){
    const settled=await failRepairTerminal(inserted.data,{errorCode:PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE,
     reason:'Intake classified this goal as database lesson state, not a code defect: no source edit reconciles published-course flags. The Course Builder data path owns it — re-publishing or re-aligning the course (persistBuilderAlignment) writes the canonical builder state onto the learner-visible records.',
     retryPath:'Re-publish or re-align the cited course through the Course Builder; a fresh audit of the course re-derives any remaining mismatch as a new finding.'});
    if(!settled)throw Error('PARIS_INTAKE_WRITE_OFF_UNCERTAIN');
   }
  }
  return {...data,intakeClass};
 }
 // ON CONFLICT DO NOTHING returns no row. Preserve the original repair and
 // return its receipt instead of acknowledging a queue item with a null ID.
 const existing=await db.from('paris_code_repairs').select('id').eq('fingerprint',key).maybeSingle();
 if(existing.error)throw existing.error;
 if(!existing.data?.id)throw Error('REPAIR_QUEUE_RECORD_REQUIRED');
 return {...existing.data,intakeClass};
}
function requirePatchDelta(comparison:any,candidate:any){
 if(comparison.status!=='ahead'||!(comparison.ahead_by>0)||comparison.merge_base_commit?.sha!==candidate.base_sha||
    candidate.branch.sha===candidate.base_sha||!Array.isArray(comparison.files)||!comparison.files.length||comparison.files.length>=300)
   throw Error('COMPLETE_REPAIR_FILE_INVENTORY_REQUIRED');
}
/** Translate an active-set unique violation raised by an admission or
 * claim write into its named PARIS_* code, carrying the occupying
 * repair's id as a diagnostic suffix (the route classifier reduces it
 * to the bare code for the workflow; the protected execution log keeps
 * the id). The candidate's row is left in its honest pre-dispatch state
 * either way — the violating write was rejected atomically. Any other
 * error passes through unchanged. */
async function activeSetConflictError(db:any,error:any,snapshot:any):Promise<any>{
 const kind=parisActiveIndexViolation(error);
 if(!kind)return error;
 const code=kind==='target'?'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED':'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED';
 try{
  const active=await readActiveRepairInventory(db);
  const occupier=kind==='target'
   ? active.find((row:any)=>row.source_job_id!=null&&row.source_job_id===snapshot?.source_job_id)
   : active[0];
  return Error(occupier?.id?`${code}: ${occupier.id}`:code);
 }catch{return Error(code);}
}
export async function prepareParisRepair(id:string,runId:number){
 if(!Number.isSafeInteger(runId)||runId<1)throw Error('REPAIR_RUN_REQUIRED');
 const run=await verifyParisRepairRun(id,runId);
 if(run.path!==`.github/workflows/${REPAIR_WORKFLOW}`||run.event!=='workflow_dispatch'||run.head_branch!=='main'||run.status!=='in_progress'||run.run_attempt!==1||run.display_title!==`PARIS repair ${id}`)throw Error('REPAIR_WORKFLOW_AUTHORITY_REQUIRED');
 const db=await requireAdminClient();
 const dispatched=await db.from('paris_code_repairs').select('*').eq('id',id).single();
 if(dispatched.error)throw dispatched.error;
 let snapshot=dispatched.data;
 // Owner-directed dispatch admission: a signed run can arrive for a
 // repair the monitor has not dispatched yet — the row is still
 // 'queued', so it carries no execution lease and the claim below
 // could never match. That is exactly how run 51683679479's prepare
 // phase job died: PARIS_LEASE_REQUIRED, the row untouched, the run
 // unrecorded. The verified live run above IS the dispatch evidence
 // the monitor's claim normally precedes, so admit the row through
 // the monitor's own guarded transition — the same dispatch values,
 // transition guard and ledger CAS as the tick's claim — and let the
 // normal claim bind this run. Attempt eligibility mirrors the
 // tick: an ineligible or replay-forbidden row is refused with its
 // classified reason and left queued for the tick's disposition.
 let admitted=false;
 if(snapshot.status==='queued'){
  if(!canDispatchParisRepairAttempt(snapshot)){
   const replayForbidden=snapshot.release_sha!=null||snapshot.verification?.reconciliation?.replay===false;
   throw Error(replayForbidden?'PARIS_REPAIR_REPLAY_FORBIDDEN':'PARIS_REPAIR_ATTEMPT_COUNT_INVALID');
  }
  // Bounded parallelism (Dec 24, 2026): admission is capped, not
  // single-slot. A full house refuses with the named waiting state and
  // the row stays queued — the same honest pre-dispatch state the
  // Dec 24 slot collision preserved, now by design instead of by a
  // raw unique violation.
  if((await countActiveRepairs(db))>=maxConcurrentParisRepairs())throw Error(PARIS_REPAIR_AT_CAPACITY);
  const admissionAt=new Date().toISOString();
  const admission=await db.from('paris_code_repairs').update({
   ...repairDispatchValues(snapshot),
   attempt_history:[...(snapshot.attempt_history??[]),{event:'owner-directed-dispatch-admitted',runId,at:admissionAt}],
   verification: snapshot.verification?.inProcessRunId!=null ?
    Object.fromEntries(Object.entries(snapshot.verification).filter(([key])=>!['inProcessRunId','crewTasks','crewDivision','crewJointClaimAt','checkpoint1','crewConvergence','inProcessPullRequest','inProcessValidation'].includes(key))) : snapshot.verification,
   transition_guard:{...executionGuard(snapshot),capacity:maxConcurrentParisRepairs()},
  }).eq('id',id).eq('status','queued').eq('ledger_revision',snapshot.ledger_revision)
   .eq('attempt_count',snapshot.attempt_count).select('*').maybeSingle();
  if(admission.error)throw await activeSetConflictError(db,admission.error,snapshot);
  if(!admission.data)throw Error('REPAIR_ALREADY_CLAIMED');
  snapshot=admission.data;
  admitted=true;
 }
 // A refusal raised before the claim (lease, stale, claim contention)
 // by the run that ALREADY owns this repair is that repair's failure,
 // and it must be recorded on the row like any engine failure. Before
 // this, the pre-claim throws bypassed recordOwnedParisPrepareFailure
 // entirely: run 51799345305's continuation died with PARIS_STALE_RUN
 // and the row kept status 'patching' with error_code NULL — a corpse
 // filed as live work, invisible to every downstream guardian. A
 // refusal against a row bound to a DIFFERENT run records nothing:
 // that run is superseded, and its noise must not clobber the owner.
 const recordOwnedPrepareRefusal=async(error:unknown)=>{
  try{
   const {data:current,error:readError}=await db.from('paris_code_repairs')
    .select('id,ledger_revision,workflow_run_id,status').eq('id',id).maybeSingle();
   if(readError||!current||current.workflow_run_id!==runId||current.status!=='patching')return;
   const rawMessage=String(error instanceof Error?error.message:error);
   await recordOwnedParisPrepareFailure(db,{id,runId,revision:current.ledger_revision,
    errorCode:namespacedParisRepairErrorCode(error),rawMessage});
  }catch{/* Recording must never mask the original refusal. */}
 };
 let claimed:any;
 let row:any=null;
 try{
 requireLease(snapshot);
 // An admission created in this call for this verified run has no
 // earlier dispatch to be stale against; the stale-run check keeps
 // guarding every pre-existing dispatch unchanged. A run continuing
 // the repair it already claimed is likewise never stale against its
 // own dispatch: the claim below binds workflow_run_id to the run, so
 // its follow-up calls are recognized by that binding, not by clock
 // order. (Owner-directed admission stamps dispatched_at when the
 // run's first prepare call lands — minutes after the run was created
 // whenever the Actions queue is busy — and the timestamp rule alone
 // misread every continuation of run 51799345305 as superseded and
 // killed it with PARIS_STALE_RUN. Monitor-dispatched repairs never
 // hit this because the tick stamps dispatched_at before creating
 // the run; claimed runs of either origin are now recognized the
 // same way.)
 const expectedRun=snapshot.verification?.inProcessRunId;
 if(expectedRun!=null&&expectedRun!==runId)throw Error('PARIS_STALE_RUN');
 if(expectedRun==null&&!admitted&&snapshot.workflow_run_id!==runId&&!(Date.parse(run.created_at)>=Math.floor(Date.parse(snapshot.dispatched_at)/1000)*1000))throw Error('PARIS_STALE_RUN');
 const claimResult=await db.from('paris_code_repairs').update({
  transition_guard:{...executionGuard(snapshot,'worker'),claim:runId},status:'patching',workflow_run_id:runId,updated_at:new Date().toISOString()}).eq('id',id).eq('status','dispatched').is('workflow_run_id',null).eq('ledger_revision',snapshot.ledger_revision).select('*').maybeSingle();
 if(claimResult.error)throw await activeSetConflictError(db,claimResult.error,snapshot);
 row=claimResult.data;
 claimed=row;
 if(!claimed){
  const existing=await db.from('paris_code_repairs').select('*').eq('id',id).eq('workflow_run_id',runId).eq('status','patching').maybeSingle();
  if(existing.error)throw existing.error;
  claimed=existing.data;
 }
 if(!claimed)throw Error('REPAIR_ALREADY_CLAIMED');
 requireLease(claimed);
 }catch(error){
  await recordOwnedPrepareRefusal(error);
  throw error;
 }
 let deferredInference:Error|undefined;
 try{
  // Queue admission is historical evidence, not continuing write authority.
  // Check before the engine runs, including continuations.
  const owner=await db.from('profiles').select('role').eq('id',claimed.actor_id).maybeSingle();
  if(owner.error||!claimed.actor_id||!['admin','super_admin'].includes(owner.data?.role??''))
   throw Error('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
  let candidate=claimed.candidate;
  let generationHistory=claimed.attempt_history??[];
  // Continuations already own this run; only the initial dispatched-to-patching claim can replan.
  if(untouchedPlannerNeedsFreshGeneration(claimed,Date.now(),Boolean(row))) {
   const priorCheckpoint=candidate.checkpoint;
   if(typeof priorCheckpoint.branch!=='string'||!/^studio\/[a-z0-9-]+$/.test(priorCheckpoint.branch))
    throw Error('PARIS_REPAIR_CHECKPOINT_INVALID');
   // Live-map law (owner order, Jan 1, 2027): the checkpoint names a
   // branch from an older map of the repository. When that branch no
   // longer exists on the live tree — deleted after its run ended —
   // the ref read 404s, and the bare throw killed the repair in
   // seconds with PARIS_GITHUB_HTTP_404, every re-drive, forever
   // (repairs 708a563b and b1ff821a, Jan 1, 2027: both checkpoints
   // named studio branches that return 404 today, both with head ==
   // base, so nothing was ever committed to lose). A generation this
   // gate admits is untouched by construction — zero writes — so a
   // missing branch loses nothing: archive the dead checkpoint into
   // attempt history with the reason named, and restage the
   // generation fresh from current main below. Only an authenticated
   // 404 restages; every other read failure keeps its existing throw.
   let deadBranchRestaged=false;
   let priorRef:any=null;
   try{
    priorRef=await gh('/git/ref/heads/'+encodeURIComponent(priorCheckpoint.branch));
   }catch(error){
    if(!(error instanceof Error&&error.message==='PARIS_GITHUB_HTTP_404'))throw error;
    const history=[...(claimed.attempt_history??[]),{event:'dead-checkpoint-branch-restaged',
     at:new Date().toISOString(),attempt:claimed.attempt_count,checkpoint:candidate.checkpoint,
     reason:'CHECKPOINT_BRANCH_NOT_FOUND_ON_LIVE_TREE',branch:priorCheckpoint.branch,
     headSha:priorCheckpoint.headSha??null,baseSha:priorCheckpoint.baseSha??null}];
    const archived=await db.from('paris_code_repairs').update({transition_guard:executionGuard(claimed,'worker'),candidate:null,attempt_history:history,
     updated_at:new Date().toISOString()}).eq('id',id).eq('workflow_run_id',runId).eq('status','patching')
     .eq('attempt_count',claimed.attempt_count).eq('ledger_revision',claimed.ledger_revision).select('id,ledger_revision').maybeSingle();
    if(archived.error)throw archived.error;
    if(!archived.data)throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST',{cause:error});
    claimed.ledger_revision=archived.data.ledger_revision;
    generationHistory=history;
    candidate=null;
    deadBranchRestaged=true;
   }
   if(!deadBranchRestaged){
   if(priorRef.object?.sha!==priorCheckpoint.headSha)throw Error('PARIS_REPAIR_CHECKPOINT_BRANCH_CHANGED');
   // Only a newly admitted attempt may replan. Keep the complete previous
   // checkpoint in history; never reset attempts or discard committed work.
   // Record how far the archived generation's inspection drifted off its
   // discovered-file set, so a wasted generation is visible in the ledger
   // rather than only in workflow logs.
   const priorInspections=Array.isArray(priorCheckpoint.inspectionHistory)?priorCheckpoint.inspectionHistory:[];
   const discovered=new Set((Array.isArray(priorCheckpoint.discoveredFiles)?priorCheckpoint.discoveredFiles:[]).map(path=>String(path).toLowerCase()));
   const offDiscovered=priorInspections.filter(key=>{const match=/^(?:read|list):(.+)$/.exec(String(key));return match&&!discovered.has(match[1]);}).length;
   const redirected=(Array.isArray(priorCheckpoint.observations)?priorCheckpoint.observations:[]).filter(value=>typeof value==='string'&&value.startsWith('INSPECTION REDIRECTED')).length;
   const history=[...(claimed.attempt_history??[]),{event:'unmodified-planner-generation-rebased',
    at:new Date().toISOString(),attempt:claimed.attempt_count,checkpoint:candidate.checkpoint,
    inspectionDrift:{inspected:priorInspections.length,offDiscovered,redirected}}];
   const archived=await db.from('paris_code_repairs').update({transition_guard:executionGuard(claimed,'worker'),candidate:null,attempt_history:history,
    updated_at:new Date().toISOString()}).eq('id',id).eq('workflow_run_id',runId).eq('status','patching')
    .eq('attempt_count',claimed.attempt_count).eq('ledger_revision',claimed.ledger_revision).select('id,ledger_revision').maybeSingle();
   if(archived.error)throw archived.error;
   if(!archived.data)throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
   claimed.ledger_revision=archived.data.ledger_revision;
   generationHistory=history;
   candidate=null;
   }
  }
  // OpenHands has been removed: there is no provider staging branch. A
  // historical OpenHands checkpoint is restaged on the owned internal
  // engine below rather than waiting for the removed provider.
  // Preserve historical provider checkpoints and their committed source
  // evidence in attempt history. New repairs and planner checkpoints use
  // the owned internal engine, and a historical OpenHands checkpoint is
  // restaged on the owned engine rather than waiting.
  // A stored candidate of a foreign kind that carries no branch evidence
  // can never be validated: it is residue from another surface (for
  // example a seat-time exception recorded against this ledger), not a
  // repair candidate. Archive it into attempt history and restage the
  // repair on the owned engine instead of dying on the evidence check
  // below with the stale candidate still attached, attempt after attempt.
  // A foreign candidate WITH valid branch evidence keeps its bypass and
  // its completion accounting. (Owner queue audit, Dec 25, 2026.)
  if(candidate && candidate.kind!=='planner-checkpoint' && candidate.kind!=='openhands-checkpoint' &&
   (!/^[a-f0-9]{40}$/.test(candidate.branch?.sha??'')||!/^[a-f0-9]{40}$/.test(candidate.base_sha??''))) {
   const history=[...(claimed.attempt_history??[]),{event:'foreign-candidate-without-evidence-archived',
    at:new Date().toISOString(),attempt:claimed.attempt_count,candidate}];
   const archived=await db.from('paris_code_repairs').update({transition_guard:executionGuard(claimed,'worker'),candidate:null,attempt_history:history,
    updated_at:new Date().toISOString()}).eq('id',id).eq('workflow_run_id',runId).eq('status','patching')
    .eq('attempt_count',claimed.attempt_count).eq('ledger_revision',claimed.ledger_revision).select('id,ledger_revision').maybeSingle();
   if(archived.error)throw archived.error;
   if(!archived.data)throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
   claimed.ledger_revision=archived.data.ledger_revision;
   generationHistory=history;
   candidate=null;
  }
  // A stored candidate of a foreign kind is the only shape that can skip
  // the owned engine below. Record that before staging replaces it, so the
  // completion accounting further down can be demanded of exactly the
  // candidates that never passed the planner's own gates.
  const bypassedEngine=Boolean(candidate) && candidate.kind!=='planner-checkpoint' &&
   candidate.kind!=='openhands-checkpoint';
  if(!candidate || candidate.kind==='planner-checkpoint' ||
   candidate.kind==='openhands-checkpoint') {
   let sourceEvidence;
   if(claimed.source_job_id){
    const source=await db.from('ultimate_build_jobs').select('id,build_id,job_type,last_error,payload,monitor').eq('id',claimed.source_job_id).single();
    if(source.error)throw source.error;
    sourceEvidence=await loadCourseRepairEvidence(db,claimed.source_job_id,source.data);
   }
   const provider=(process.env.AI_PROVIDER??'elevate').trim().toLowerCase();
   const prior=candidate?.kind==='planner-checkpoint'?candidate.checkpoint:null;
   let prepareProviderFallback=false;
   // The workflow cools down before making a new signed request. Check
   // provider health once before resuming with the larger safety reserve.
   if(provider==='elevate' && prior?.inferenceStrikes===1 &&
     String(prior.observations?.at(-1)??'').startsWith('INFERENCE_UNAVAILABLE:')){
    const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
    const probeStartedAt=Date.now();
    const health=await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'});
    await recordModelReadiness(health,probeStartedAt);
    if(!health.verified){
     // Busy is not dead (owner order, Dec 25, 2026 — the doctrine the
     // staging endpoint below already applies to its own probe): a
     // TRANSIENT verdict — the owned model did not answer inside its
     // deadline (request_failed) or answered with a gateway-class
     // status while saturated or cold-starting — DEFERS this run
     // through the same channel as a deferred inference turn: the
     // repair stays patching under its claim, the phase job requeues,
     // and a later probe that answers lets the same run proceed. This
     // gate never got that classification: its 55-second probe timeout
     // under contention was terminal, so repairs died here with
     // OWNED_MODEL_NOT_READY after their crew legs had signed, while
     // the model was simply busy (Dec 27, 2026: the principal crew run
     // and two more repairs blocked exactly this way). Non-transient
     // verdicts (not configured, authentication failed, model
     // unavailable, untrusted endpoint) keep failing loudly as
     // OWNED_MODEL_NOT_READY — those are configuration truth, not load.
     const transient=health.status==='request_failed'||[408,429,500,502,503,504].includes(health.httpStatus??0);
     if(transient){deferredInference=Error('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE');throw deferredInference;}
     // Fallback engagement (Item 7, Dec 28, 2026): a NON-transient
     // verdict is configuration truth — deferring can never heal it,
     // and failing loudly killed the repair. When a configured
     // fallback provider is available, staging proceeds on it (the
     // staging call below carries providerFallback and records the
     // engagement on the governance log); only when NO fallback is
     // available does the loud failure stand.
     const classification=classifyOwnedModelFailure(health);
     if(classification.engage){
      const {firstAvailableRepairFallbackProvider}=await import('@/lib/ai/ai-service');
      const fallbackProvider=firstAvailableRepairFallbackProvider();
      if(fallbackProvider){
       prepareProviderFallback=true;
       await appendRepairGovernanceEvent(db,{repairId:id,actor:'PARIS',event:'inference-fallback',
        payload:{provider:fallbackProvider,from:'elevate',kind:classification.kind,reason:classification.reason,phase:'engaged'}});
      }
     }
     if(!prepareProviderFallback)throw Error('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY');
    }
   }
   let savedCheckpoint:unknown;
   const {stageParisCodeRepair}=await import('@/lib/devstudio/paris-code-engineer');
   // A claim whose row carries this tick's deliverable-gate recovery
   // preflight for THIS checkpoint head resumes under the audited class:
   // the planner starts with a fresh forced-deliverable allowance. The
   // head-sha binding means a later, unrelated claim on a moved
   // checkpoint never inherits the allowance.
   const deliverableResume=Boolean(prior) &&
    (claimed.verification as any)?.deliverableRecoveryPreflight?.checkpointHeadSha===prior.headSha;
   const stagingOptions={
    checkpoint:candidate?.kind==='planner-checkpoint'?candidate.checkpoint:undefined,
    runId,
    deliverableResume,
    providerFallback:prepareProviderFallback||undefined,
    getRebasedBarredEdits:!candidate?(baseSha:string)=>barredEditsForAdmittedRebase(generationHistory,claimed.attempt_count,baseSha):undefined,
    sourceEvidence,
    save:async (checkpoint:any)=>{
     const saved=await db.from('paris_code_repairs').update({transition_guard:executionGuard(claimed,'worker'),candidate:{kind:'planner-checkpoint',checkpoint},updated_at:new Date().toISOString()}).eq('id',id).eq('workflow_run_id',runId).eq('status','patching').eq('ledger_revision',claimed.ledger_revision).select('id,ledger_revision').maybeSingle();
     if(saved.error)throw saved.error;
     if(!saved.data)throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
     claimed.ledger_revision=saved.data.ledger_revision;
     savedCheckpoint=checkpoint;
    },
   };
   const response=await stageParisCodeRepair(claimed.goal,id,claimed.actor_id,stagingOptions);candidate=await response.json();
   if(response.status===202 && candidate.pending===true)return {pending:true,provider:'internal',turn:candidate.turn};
   // Fallback engagement on an exhausted owned-model retry budget
   // (Item 7, Dec 28, 2026): a first-strike deferral below still owns
   // the transient case, but when staging reports
   // PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE with
   // reason=transient_retries_exhausted the owned model has had its
   // retries — the repair re-stages ONCE on the first available
   // configured fallback provider instead of settling blocked/failed.
   // The engagement is recorded on the repair's governance log before
   // the re-stage runs. canDeferOwnedInference is checked first, so a
   // deferrable first strike never reaches this block.
   let fallbackRecovered=false;
   if(response.status===503 && candidate?.error==='PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE' &&
      !canDeferOwnedInference({status:response.status,body:candidate,checkpoint:savedCheckpoint,provider})){
    const classification=classifyOwnedModelFailure(candidate);
    if(classification.engage){
     const {firstAvailableRepairFallbackProvider}=await import('@/lib/ai/ai-service');
     const fallbackProvider=firstAvailableRepairFallbackProvider();
     if(fallbackProvider){
      await appendRepairGovernanceEvent(db,{repairId:id,actor:'PARIS',event:'inference-fallback',
       payload:{provider:fallbackProvider,from:'elevate',kind:classification.kind,reason:classification.reason,phase:'engaged'}});
      const retryResponse=await stageParisCodeRepair(claimed.goal,id,claimed.actor_id,{...stagingOptions,checkpoint:savedCheckpoint as any,providerFallback:true});
      candidate=await retryResponse.json();
      if(retryResponse.status===202 && candidate.pending===true)return {pending:true,provider:'internal',turn:candidate.turn};
      if(!retryResponse.ok)throw Error('PARIS_PATCH_FAILED: '+String(candidate.error??'no patch').slice(0,300));
      fallbackRecovered=true;
     }
    }
   }
   if(!fallbackRecovered && canDeferOwnedInference({status:response.status,body:candidate,checkpoint:savedCheckpoint,provider})){
    deferredInference=Error('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE');
    throw deferredInference;
   }
   // Busy is not dead (owner order, Dec 25, 2026): the staging probe's
   // transient verdict — the owned model did not answer within its
   // deadline (request_failed) or answered with a gateway-class status
   // while saturated or cold-starting — defers exactly like an
   // inference-turn deferral. The repair is NOT failed and NOT blocked:
   // the row stays patching under this run's claim, the phase job
   // requeues under PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE, the
   // workflow waits and retries, and a later probe that answers lets
   // the same run proceed. Before this, the generic wrap below turned
   // the probe's 55-second timeout into PARIS_PATCH_FAILED and killed
   // repairs 016a94ce and 06d79803 while the model was simply busy.
   // Non-transient verdicts (OWNED_MODEL_NOT_READY: not configured,
   // authentication failed, model unavailable) keep failing loudly.
   if(!fallbackRecovered && response.status===503&&typeof candidate.error==='string'&&candidate.error.startsWith('OWNED_MODEL_TEMPORARILY_UNAVAILABLE:')){
    deferredInference=Error('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE');
    throw deferredInference;
   }
   if(!fallbackRecovered && !response.ok)throw Error('PARIS_PATCH_FAILED: '+String(candidate.error??'no patch').slice(0,300));
  }
  if(!/^[a-f0-9]{40}$/.test(candidate.branch?.sha??'')||!/^[a-f0-9]{40}$/.test(candidate.base_sha??''))throw Error('REPAIR_CANDIDATE_EVIDENCE_REQUIRED');
  const comparison=await gh(`/compare/${candidate.base_sha}...${candidate.branch.sha}`);
  requirePatchDelta(comparison,candidate);
  if(bypassedEngine){
   const completion=prebuiltCandidateCompletion(claimed.goal,comparison.files);
   if(completion.unaddressedParts.length)throw Error('PARIS_REPAIR_GOAL_PARTS_UNADDRESSED');
   if(completion.deliverablesMissing)throw Error('PARIS_REPAIR_DELIVERABLES_UNADDRESSED');
  }
  await updateOwnedRepair(id,runId,claimed.ledger_revision,'patching',{status:'validating',candidate});
  return {sha:candidate.branch.sha,baseSha:candidate.base_sha,branch:candidate.branch.name};
 }catch(error){
  // The same run owns the saved checkpoint during the workflow's 503 wait.
  if(deferredInference && error===deferredInference)throw error;
  // Failure reporting is conditional: an expired prepare must not clobber an
  // independent validation, protected release, or another owner's attempt.
  // The stored error_code is always a code: a raw transport abort/timeout
  // is stored under its namespaced code (PARIS_PATCH_FAILED:
  // PARIS_REPAIR_TIMEOUT), never as the raw Error.message — a raw message
  // is invisible to every settled backlog rule. When normalisation
  // changed the stored value, the raw message is kept on the row as
  // detail (verification.prepareErrorDetail) instead of being lost.
  const rawMessage=String(error instanceof Error?error.message:error);
  const errorCode=namespacedParisRepairErrorCode(error);
  await recordOwnedParisPrepareFailure(db,{id,runId,revision:claimed.ledger_revision,errorCode,rawMessage});
  // A settled claim must never advertise another same-run continuation.
  if(rawMessage.includes('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'))
   throw new Error('PARIS_INFERENCE_CONTINUATION_CLOSED',{cause:error});
  throw error;
 }
}
/** Independently authorize a protected merge against the durable repair record.
 * The signed merge workflow must not trust its own inputs: it proves the PR it
 * was asked to merge is the exact pull request this repair recorded, at the
 * exact head that was validated, while the repair is still awaiting merge. */
type MergeWorkflowIdentity={runId:number;runAttempt:number};
async function assertExactMergeWorkflowRun(identity:MergeWorkflowIdentity,title:string){
 const run=await gh('/actions/runs/'+identity.runId);
 if(run.id!==identity.runId||run.run_attempt!==identity.runAttempt||
   run.path?.split('@')[0]!=='.github/workflows/paris-protected-merge.yml'||
   run.event!=='workflow_dispatch'||run.head_branch!=='main'||run.head_repository?.full_name!==REPAIR_REPOSITORY||
   run.display_title!==title||run.status!=='in_progress')throw Error('PARIS_MERGE_CALLBACK_WORKFLOW_MISMATCH');
}
export async function authorizeParisProtectedMerge(
 id:string,prNumber:number,expectedHeadSha:string,identity:MergeWorkflowIdentity,nonce:string,checkOnly:boolean,
){
 const db=await requireAdminClient();
 const {data:row,error}=await db.from('paris_code_repairs').select('id,status,verification,ledger_revision').eq('id',id).single();
 if(error)throw error;
 const recorded=row?.verification?.pullRequest;
 if(row?.status!=='validating'||Number(recorded?.number)!==prNumber||recorded?.headSha!==expectedHeadSha)
  return {authorized:false,reasons:['The exact PR and head are not in the active validation phase.']};
 if(checkOnly)return {authorized:true,reasons:[]};
 const title=protectedMergeObservationTitle(id,prNumber,expectedHeadSha,nonce);
 if(!title||!Number.isSafeInteger(row.ledger_revision))return {authorized:false,reasons:['A current reserved merge intent is required.']};
 await assertExactMergeWorkflowRun(identity,title);
 const result=await db.rpc('claim_exact_paris_merge_owner_v3',{p_id:id,p_revision:row.ledger_revision,p_pr:prNumber,
  p_head:expectedHeadSha,p_run:identity.runId,p_attempt:identity.runAttempt,p_nonce:nonce});
 if(result.error)throw result.error;
 return Number.isSafeInteger(result.data)&&result.data>=0
  ? {authorized:true,reasons:[],ledgerRevision:result.data}
  : {authorized:false,reasons:['The merge intent is not owned by this workflow attempt.']};
}
// A signed worker may annotate only its exact, current, active merge receipt.
export async function recordParisMergeResult(id:string,result:{
 merged:boolean;mergeCommitSha?:string|null;reason?:string|null;reasons?:string[];ciIntent?:boolean;
 identity:MergeWorkflowIdentity;prNumber:number;expectedHeadSha:string;nonce:string;ledgerRevision:number;
}){
 const title=protectedMergeObservationTitle(id,result.prNumber,result.expectedHeadSha,result.nonce);
 if(!title)throw Error('PARIS_MERGE_CALLBACK_INTENT_MISMATCH');
 await assertExactMergeWorkflowRun(result.identity,title);
 let mergeCommitSha:string|null=null;
 if(result.merged){
  const pr=await gh('/pulls/'+result.prNumber);
  mergeCommitSha=infrastructureMergeEvidence(pr,result.expectedHeadSha);
  if(!mergeCommitSha||mergeCommitSha!==result.mergeCommitSha)throw Error('PARIS_MERGE_CALLBACK_EVIDENCE_MISMATCH');
 }
 const db=await requireAdminClient();
 const {data,error}=await db.rpc('record_exact_paris_merge_receipt_v3',{
  p_id:id,p_revision:result.ledgerRevision,p_pr:result.prNumber,p_head:result.expectedHeadSha,
  p_run:result.identity.runId,p_attempt:result.identity.runAttempt,p_nonce:result.nonce,
  p_receipt:{merged:result.merged,mergeCommitSha,reason:result.reason??null,reasons:result.reasons??null,ciIntent:result.ciIntent===true},
 });
 if(error)throw error;
 if(!Number.isSafeInteger(data)||data<0)throw Error('PARIS_MERGE_CALLBACK_INTENT_MISMATCH');
 return {recorded:true,ledgerRevision:data};
}
export async function publishParisRepair(id:string,runId:number){
 const db=await requireAdminClient();const {data:row,error}=await db.from('paris_code_repairs').select('*').eq('id',id).single();
 if(error)throw error;
 if(row.status!=='validating'||row.workflow_run_id!==runId)throw Error('REPAIR_PUBLICATION_STATE_MISMATCH');
 const candidate=row.candidate;
 if(isParisInProcessRunId(runId)){
  // In-process execution: the independent validation evidence is the
  // durable receipt validateParisRepairInProcess recorded from the
  // repository CI's Required Gate on the pull request for this exact
  // candidate head — the same evidence standard the release machinery
  // accepts — instead of a repair workflow run's jobs and artifacts,
  // which an in-process run by definition never has.
  const receipt=row.verification?.inProcessValidation;
  if(receipt?.status!=='passed'||receipt?.headSha!==candidate.branch.sha)throw Error('INDEPENDENT_REPAIR_VALIDATION_REQUIRED');
 }else{
  const jobs=await gh(`/actions/runs/${runId}/jobs?per_page=100`);
  if(!validationPassed(jobs.jobs??[]))throw Error('INDEPENDENT_REPAIR_VALIDATION_REQUIRED');
  const artifacts=await gh(`/actions/runs/${runId}/artifacts?per_page=100`);
  if(!(artifacts.artifacts??[]).some((a:any)=>!a.expired&&a.name===`paris-validated-${id}-${candidate.branch.sha}`))throw Error('EXACT_CANDIDATE_VALIDATION_RECEIPT_REQUIRED');
 }
 const ref=await gh('/git/ref/heads/'+encodeURIComponent(candidate.branch.name));
 if(ref.object?.sha!==candidate.branch.sha)throw Error('REPAIR_CANDIDATE_CHANGED_AFTER_VALIDATION');
 const comparison=await gh(`/compare/${candidate.base_sha}...${candidate.branch.sha}`);
 requirePatchDelta(comparison,candidate);
 requireLease(row);
 // Governed test gate: independent validation has passed for this
 // exact candidate (the receipt/artifact checks above), so the gate
 // result is recorded on the repair's own event log. The publish
 // driver's deploy claim refuses to advance this repair to
 // 'deploying' without this record (REPAIR_TEST_GATE_REQUIRED).
 await appendRepairGovernanceEvent(db,{repairId:id,actor:'PARIS',event:'test-gate-result',
  payload:{passed:true,basis:isParisInProcessRunId(runId)?'in-process-ci-receipt':'workflow-validation-artifact',headSha:candidate.branch.sha,runId}});
 const infrastructureRepair=comparison.files.some((file:any)=>infrastructureRepairPath(file.filename));
 const pullRequest=await openInfrastructureRepair({candidate,repairId:id,github:infrastructureGitHub});
 await updateOwnedRepair(id,runId,row.ledger_revision,'validating',{verification:{...row.verification,protectedMerge:true,infrastructureRepair,pullRequest}});
 return {status:'awaiting-protected-merge',pullRequest,verifiedLive:false};
}
/** Independent validation for an in-process repair (owner order,
 * Dec 26, 2026). The workflow path validates the candidate in its own
 * validate job and proves it with a run artifact; an in-process run
 * has no workflow, so its validator is the platform itself plus the
 * repository's own CI: (1) the patch-shape gate the validate job
 * enforces (add/modify only, no protected paths, a regression test is
 * required) re-checked here against the compare API; (2) the landing
 * pull request opened or reused through the same App path publish
 * uses; (3) the CI Required Gate's verdict on that pull request at
 * this exact candidate head, recorded on the row as the durable
 * receipt publish consumes. CI still running is a pending answer,
 * never a pass; a failed gate is recorded as failed, never hidden. */
export async function validateParisRepairInProcess(id:string,runId:number){
 if(!isParisInProcessRunId(runId))throw Error('PARIS_INPROCESS_RUN_REQUIRED');
 const db=await requireAdminClient();
 const {data:row,error}=await db.from('paris_code_repairs').select('*').eq('id',id).single();
 if(error)throw error;
 if(row.status!=='validating'||row.workflow_run_id!==runId)throw Error('REPAIR_PUBLICATION_STATE_MISMATCH');
 let candidate=row.candidate;
 const ref=await gh('/git/ref/heads/'+encodeURIComponent(candidate.branch.name));
 if(ref.object?.sha!==candidate.branch.sha){
  // Guard-rebase bookkeeping recovery (Dec 31, 2026): the stale-base
  // guard merges current main into the candidate branch through the
  // repository merge API and only then records the new head and base
  // on the row. If that recording write is lost — a compare-and-swap
  // race or a drive that died between the merge and the write — the
  // branch carries the guard's merge while the row still names the
  // pre-merge head, and the bare ref check bricked the repair
  // permanently: every later validation threw here, before the guard
  // could re-evaluate, no validation receipt was ever written, and
  // the row sat in 'validating' while its run flipped failed on the
  // throw (demonstration repair 1d807d2e, run 9000000000896: guard
  // merge 27509471 landed 2026-12-30T19:58:42Z; the row never
  // recorded it). When the branch head is exactly the guard's own
  // merge of the recorded head — first parent is the recorded head
  // and the commit carries the guard's message — adopt it: write
  // the candidate head/base and the rebase stamp the lost write
  // would have written, then validate the adopted head through the
  // normal path below. Any other divergence remains the hard stop
  // this check exists to be.
  const branchHead=String(ref.object?.sha??'');
  const headCommit=/^[a-f0-9]{40}$/.test(branchHead)?await gh('/commits/'+branchHead).catch(()=>null):null;
  const parents=(headCommit?.parents??[]) as any[];
  const guardMerge=parents.length===2&&String(parents[0]?.sha??'')===candidate.branch.sha&&String(headCommit?.commit?.message??'').startsWith('PARIS stale-base guard:');
  const adoptedBase=guardMerge?String(parents[1]?.sha??''):'';
  if(!guardMerge||!/^[a-f0-9]{40}$/.test(adoptedBase))throw Error('REPAIR_CANDIDATE_CHANGED_AFTER_VALIDATION');
  const {data:freshAdopt,error:freshAdoptError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
  if(freshAdoptError)throw freshAdoptError;
  if(!freshAdopt)throw Error('REPAIR_CANDIDATE_CHANGED_AFTER_VALIDATION');
  const adopted={...candidate,base_sha:adoptedBase,branch:{...candidate.branch,sha:branchHead}};
  await updateOwnedRepair(id,runId,freshAdopt.ledger_revision,'validating',{
   candidate:adopted,
   verification:{...(freshAdopt.verification??{}),inProcessRebase:{forHead:branchHead,fromBase:candidate.base_sha,toBase:adoptedBase,at:new Date().toISOString(),recovered:'GUARD_REBASE_BOOKKEEPING_LOST'}}});
  candidate=adopted;
 }
 const comparison=await gh(`/compare/${candidate.base_sha}...${candidate.branch.sha}`);
 requirePatchDelta(comparison,candidate);
 const files=(comparison.files??[]) as any[];
 const protectedPath=/^(apps\/admin\/app\/api\/(cron\/paris-code-repair|dev-studio|internal)(\/|$)|lib\/ai\/paid-inference[^/]*|\.github(\/|$)|scripts(\/|$)|lib\/(devstudio|ai\/runtime|auth|rbac|supabase|secrets)(\/|\.|$)|lib\/paris-workflow-identity\.ts$|AGENTS\.md$|Dockerfile(\.|$)|(package(-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$)/;
 const protectedName=/(^|\/)(tsconfig[^/]*\.json|vitest\.config\.[^/]+|eslint\.config\.[^/]+|\.npmrc|AGENTS\.md)$/;
 const unsafePath=/(^|\/)(node_modules|\.next)(\/|$)|(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519)[^/]*)$/i;
 const tests:string[]=[];
 for(const file of files){
  const path=String(file.filename??'');
  if(!['added','modified'].includes(String(file.status)))throw Error('PARIS_VALIDATION_PATCH_SHAPE_REJECTED');
  if(protectedPath.test(path)||protectedName.test(path))throw Error('PARIS_VALIDATION_PROTECTED_PATH');
  if(path.includes('..')||path.startsWith('/')||path.startsWith('.git/')||unsafePath.test(path))throw Error('PARIS_VALIDATION_PROTECTED_BOUNDARY');
  if(path.startsWith('tests/')&&/\.test\.(tsx?|mjs)$/.test(path))tests.push(path);
 }
 if(!tests.length)throw Error('PARIS_VALIDATION_REGRESSION_TEST_REQUIRED');
 let pullRequest=row.verification?.inProcessPullRequest??row.verification?.pullRequest??null;
 if(!pullRequest){
  pullRequest=await openInfrastructureRepair({candidate,repairId:id,github:infrastructureGitHub});
  await infrastructureGitHub('/pulls/'+pullRequest.number,{method:'PATCH',body:JSON.stringify({body:
   'PARIS in-process repair '+id+'. The engine claimed and patched this repair inside the platform (no GitHub Actions worker). Independent validation is the repository CI Required Gate on this pull request at the recorded head; the durable receipt is written to the repair record when the gate verdict lands. Landing stays protected-merge gated, exactly as designed.'})}).catch(()=>null);
  await updateOwnedRepair(id,runId,row.ledger_revision,'validating',{verification:{...(row.verification??{}),inProcessPullRequest:pullRequest}});
 }
 // Stale-base guard (owner order, Dec 30, 2026): the gate's verdict is
 // rendered on the candidate's tree, so before any verdict is consumed
 // the machinery brings a behind-base candidate onto current main and
 // the receipt names the base the verdict belongs to (the law lives in
 // candidateValidationBaseDecision). A candidate already carrying this
 // guard's rebase for its exact head validates on the stamped base
 // even if main has advanced since — one machinery rebase per head,
 // never a chase and never a park: a base that cannot be merged
 // forward settles as a failed validation receipt, which the bounded
 // candidate-ci-correction path already owns.
 const mainRef=await gh('/git/ref/heads/main');
 const mainTipSha=String(mainRef.object?.sha??'');
 const rebaseStamp=(row.verification as any)?.inProcessRebase??null;
 let baseBehindBy:number|null|undefined=undefined;
 if(candidate.base_sha!==mainTipSha&&!(rebaseStamp&&rebaseStamp.forHead===candidate.branch.sha&&rebaseStamp.toBase===candidate.base_sha)){
  const baseComparison=await gh(`/compare/${candidate.base_sha}...${mainTipSha}`);
  baseBehindBy=baseComparison?.status==='ahead'?Number(baseComparison.ahead_by??0):null;
 }
 const baseDecision=candidateValidationBaseDecision({candidateBaseSha:candidate.base_sha,candidateHeadSha:candidate.branch.sha,mainTipSha,baseBehindBy,rebaseStamp});
 if(baseDecision.action!=='validate'){
  const {data:freshBase,error:freshBaseError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
  if(freshBaseError)throw freshBaseError;
  if(baseDecision.action==='fail'){
   const receipt=inProcessValidationReceipt({status:'failed',reason:baseDecision.reason,headSha:candidate.branch.sha,tests,validatedBaseSha:baseDecision.validatedBaseSha});
   await updateOwnedRepair(id,runId,freshBase.ledger_revision,'validating',{status:'blocked',error_code:'PARIS_INPROCESS_CANDIDATE_CI_FAILED',verification:{...(freshBase.verification??{}),inProcessValidation:receipt}});
   await completeParisInProcessRun(runId,'failed');
   return {status:'failed',reason:baseDecision.reason,pullRequest};
  }
  // Rebase: merge current main into the candidate branch through the
  // repository's own merge machinery. The recorded base advances to
  // the tip merged in, so the patch delta stays exactly the
  // candidate's own changes and every downstream compare keeps its
  // merge-base invariant (requirePatchDelta).
  let rebaseConflict=false;
  try{
   await gh('/merges',{method:'POST',body:JSON.stringify({base:candidate.branch.name,head:mainTipSha,commit_message:'PARIS stale-base guard: bring the candidate onto current main '+mainTipSha+' before independent validation renders its verdict.'})});
  }catch(error){
   if(!/PARIS_GITHUB_HTTP_409/.test(String((error as Error)?.message??'')))throw error;
   rebaseConflict=true;
  }
  if(rebaseConflict){
   const receipt=inProcessValidationReceipt({status:'failed',reason:'CANDIDATE_REBASE_CONFLICT',headSha:candidate.branch.sha,tests,validatedBaseSha:candidate.base_sha});
   await updateOwnedRepair(id,runId,freshBase.ledger_revision,'validating',{status:'blocked',error_code:'PARIS_INPROCESS_CANDIDATE_CI_FAILED',verification:{...(freshBase.verification??{}),inProcessValidation:receipt}});
   await completeParisInProcessRun(runId,'failed');
   return {status:'failed',reason:'CANDIDATE_REBASE_CONFLICT',pullRequest};
  }
  const rebasedRef=await gh('/git/ref/heads/'+encodeURIComponent(candidate.branch.name));
  const rebasedHead=String(rebasedRef.object?.sha??'');
  if(!/^[a-f0-9]{40}$/.test(rebasedHead))throw Error('CANDIDATE_REBASE_HEAD_UNREADABLE');
  await updateOwnedRepair(id,runId,freshBase.ledger_revision,'validating',{
   candidate:{...candidate,base_sha:mainTipSha,branch:{...candidate.branch,sha:rebasedHead}},
   verification:{...(freshBase.verification??{}),inProcessRebase:{forHead:rebasedHead,fromBase:candidate.base_sha,toBase:mainTipSha,at:new Date().toISOString()}}});
  return {status:'pending',reason:'CANDIDATE_REBASED_ONTO_CURRENT_MAIN',validatedBaseSha:mainTipSha,pullRequest};
 }
 // Bounded validation wait (cancelled-gate root fix, Dec 30, 2026):
 // a pending answer stamps its (head, reason) once; the same wait
 // past the limit settles as a failed receipt instead of cycling
 // forever. The stamp is written once per wait — repeated pending
 // cycles write nothing, so the wait ages in silence and the stall
 // machinery can also see it.
 const settleValidationWaitExhausted=async(reason:string)=>{
  const receipt=inProcessValidationReceipt({status:'failed',reason:'VALIDATION_WAIT_EXHAUSTED:'+reason,headSha:candidate.branch.sha,tests,validatedBaseSha:baseDecision.validatedBaseSha});
  const {data:freshWait,error:freshWaitError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
  if(freshWaitError)throw freshWaitError;
  await updateOwnedRepair(id,runId,freshWait.ledger_revision,'validating',{status:'blocked',error_code:'PARIS_INPROCESS_CANDIDATE_CI_FAILED',verification:{...(freshWait.verification??{}),inProcessValidation:receipt}});
  await completeParisInProcessRun(runId,'failed');
  return {status:'failed',reason:'VALIDATION_WAIT_EXHAUSTED:'+reason,pullRequest};
 };
 const pendingValidation=async(reason:string,ciRunId?:number)=>{
  // A pending answer that names its CI run waits on a LIVE run: under
  // the Dec 31, 2026 live-run exemption (repair 930e4006) that wait
  // never exhausts into a candidate failure — the run's own terminal
  // state renders the verdict. Only a wait with no run behind it
  // (CI_RUN_NOT_YET_VISIBLE, called without a run id) keeps the
  // bounded exhaustion.
  const waitDecision=inProcessValidationWaitDecision({stamp:(row.verification as any)?.inProcessValidationWait,headSha:candidate.branch.sha,reason,now:Date.now(),ciRunInProgress:ciRunId!=null});
  if(waitDecision.action==='exhaust')return settleValidationWaitExhausted(reason);
  if(waitDecision.action==='stamp'){
   const {data:freshStamp,error:freshStampError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
   if(freshStampError)throw freshStampError;
   await updateOwnedRepair(id,runId,freshStamp.ledger_revision,'validating',{verification:{...(freshStamp.verification??{}),inProcessValidationWait:{forHead:candidate.branch.sha,reason,since:waitDecision.since,ciRunId:ciRunId??null}}});
  }
  return {status:'pending',reason,...(ciRunId?{ciRunId}:{}),pullRequest};
 };
 const runs=await gh(`/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(candidate.branch.name)}&event=pull_request&per_page=20`);
 const ciRun=(runs.workflow_runs??[]).find((run:any)=>run.head_sha===candidate.branch.sha&&run.path==='.github/workflows/ci.yml');
 if(!ciRun)return pendingValidation('CI_RUN_NOT_YET_VISIBLE');
 // Cancelled-gate law (owner regime, Dec 30, 2026): a cancelled run or
 // gate is not a verdict and never a parking state. The pure decision
 // in inProcessCiGateDecision governs: the machinery re-runs the
 // cancelled work itself (bounded per candidate head and run by the
 // inProcessCiRerun stamp) and the next cycle reads the fresh verdict;
 // a cancellation that outlives the bound settles as a failed receipt
 // on the same path a substantive gate failure takes.
 const rerunStamp=(row.verification as any)?.inProcessCiRerun??null;
 const rerunsUsed=rerunStamp&&rerunStamp.forHead===candidate.branch.sha&&Number(rerunStamp.ciRunId)===Number(ciRun.id)?Number(rerunStamp.count??0):0;
 let gate:any=null;
 if(ciRun.status==='completed'&&ciRun.conclusion!=='cancelled'){
  const jobs=await gh(`/actions/runs/${ciRun.id}/jobs?per_page=100`);
  gate=(jobs.jobs??[]).find((job:any)=>job.name==='CI Required Gate')??null;
 }
 const gateDecision=inProcessCiGateDecision({runStatus:ciRun.status,runConclusion:ciRun.conclusion,gateStatus:gate?.status,gateConclusion:gate?.conclusion,rerunsUsed});
 if(gateDecision.action==='pending')return pendingValidation(gateDecision.reason,ciRun.id);
 if(gateDecision.action==='rerun'){
  await gh(`/actions/runs/${ciRun.id}/${gateDecision.scope==='failed'?'rerun-failed-jobs':'rerun'}`,{method:'POST'});
  const {data:freshRerun,error:freshRerunError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
  if(freshRerunError)throw freshRerunError;
  await updateOwnedRepair(id,runId,freshRerun.ledger_revision,'validating',{verification:{...(freshRerun.verification??{}),inProcessCiRerun:{forHead:candidate.branch.sha,ciRunId:ciRun.id,count:gateDecision.rerunCount,scope:gateDecision.scope,reason:gateDecision.reason,at:new Date().toISOString()}}});
  return {status:'pending',reason:gateDecision.reason+'_RERUN_REQUESTED',ciRunId:ciRun.id,pullRequest};
 }
 if(gateDecision.action==='fail'){
  const receipt=inProcessValidationReceipt({status:'failed',reason:gateDecision.reason,ciRunId:ciRun.id,ciGateJobId:gate?.id??null,headSha:candidate.branch.sha,tests,validatedBaseSha:baseDecision.validatedBaseSha});
  const {data:freshExhausted,error:freshExhaustedError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
  if(freshExhaustedError)throw freshExhaustedError;
  await updateOwnedRepair(id,runId,freshExhausted.ledger_revision,'validating',{status:'blocked',error_code:'PARIS_INPROCESS_CANDIDATE_CI_FAILED',verification:{...(freshExhausted.verification??{}),inProcessValidation:receipt}});
  await completeParisInProcessRun(runId,'failed');
  return {status:'failed',reason:gateDecision.reason,ciRunId:ciRun.id,pullRequest};
 }
 const passed=gateDecision.action==='passed';
 const receipt=inProcessValidationReceipt({status:passed?'passed':'failed',ciRunId:ciRun.id,ciGateJobId:gate.id,headSha:candidate.branch.sha,tests,validatedBaseSha:baseDecision.validatedBaseSha});
 const {data:fresh,error:freshError}=await db.from('paris_code_repairs').select('ledger_revision,verification').eq('id',id).maybeSingle();
 if(freshError)throw freshError;
 await updateOwnedRepair(id,runId,fresh.ledger_revision,'validating',{
  ...(!passed?{status:'blocked',error_code:'PARIS_INPROCESS_CANDIDATE_CI_FAILED'}:{}),
  verification:{...(fresh.verification??{}),inProcessValidation:receipt}});
 if(!passed)await completeParisInProcessRun(runId,'failed');
 return {status:receipt.status,ciRunId:ciRun.id,pullRequest};
}
/**
 * A signed monitor reports a rejected GitHub dispatch through a guarded
 * compare-and-swap. An ambiguous upstream result remains blocked: never
 * silently retry a request that GitHub might have accepted.
 */
export async function reportParisDispatchFailure(id:string,revision:number) {
 if(!Number.isSafeInteger(revision)||revision<0)throw Error('PARIS_REPAIR_REVISION_REQUIRED');
 const db=await requireAdminClient();
 const state=await reconcileUnboundParisDispatch(db,{id,ledger_revision:revision},false);
 return {recorded:state==='blocked'||state==='requeued',retryAuthorized:state==='requeued'};
}

export async function reportParisRepairFailure(id:string,runId:number){
 const db=await requireAdminClient();const {data,error}=await db.from('paris_code_repairs').select('status,workflow_run_id,ledger_revision').eq('id',id).maybeSingle();
 if(error)throw error;
 if(data?.workflow_run_id!==runId)return {recorded:false,reason:'RUN_NOT_ASSOCIATED'};
 if(!['patching','validating'].includes(data.status))return {recorded:false,reason:'STATE_ALREADY_SETTLED'};
 const recorded=await updateOwnedRepair(id,runId,data.ledger_revision,data.status,{status:'blocked',error_code:'PATCH_OR_VALIDATION_FAILED_SEE_WORKFLOW'},true);
 return {recorded,reason:recorded?'FAILURE_RECORDED':'STATE_CHANGED'};
}
export async function tickParisCodeRepairs(options:{workflowOwnedDispatch?:boolean;platformOwned?:boolean}={}){
 const result=await runParisCodeRepairTick(options);
 // Only a signed workflow tick that reached the repair queue proves the monitor is alive.
 if(result.enabled&&!('awaitingWorkflow' in result&&result.awaitingWorkflow)){
  const db=await requireAdminClient();
  const {error}=await db.from('paris_autopilot_policy').update({last_tick_at:new Date().toISOString()}).eq('id',true);
  if(error&&!['42703','PGRST204'].includes(String(error.code)))throw error;
 }
 return result;
}
/** Bounded recovery of an in-flight repair that stopped progressing and no
 * longer has a live workflow run. Attempt count is intentionally preserved.
 * Returns 'recovered' (requeued with its checkpoint intact, so the next
 * claim resumes from the checkpoint), 'escalated' (attempt budget spent:
 * settled blocked with a stall receipt instead of requeueing into the
 * same timeout again), or false when the repair is not stalled or a live
 * run still owns it. A stalled repair is never silently parked. */
async function requeueTimedOutRepair(db:any,repair:any){
 // A published repair must remain with its exact-release reconciler. Even a
 // terminal controller must not turn an already committed change back into a
 // new patch attempt. Malformed release state is unknown, not replay authority.
 if(repair?.release_sha!=null||['deploying','verifying'].includes(repair?.status)){
  if(['deploying','verifying'].includes(repair?.status)&&/^[a-f0-9]{40}$/.test(repair.release_sha??''))return false;
  return 'deferred';
 }
 if(repair?.verification?.reconciliation?.replay===false)return 'deferred';
 // Exact-main CI has its own bounded, persisted observation contract. Never
 // erase dispatch intent via generic timeout before it records success/failure.
 if(hasDurableMainCIObservation(repair))return false;
 if(!inFlightRepairTimedOut(repair))return false;
 if(!Number.isSafeInteger(repair.ledger_revision)||repair.ledger_revision<0)return 'deferred';
 if(isParisInProcessRunId(repair.workflow_run_id)){
  const {data:run,error}=await db.from('paris_inprocess_runs').select('status,repair_id').eq('run_id',repair.workflow_run_id).maybeSingle();
  if(error||!run||run.repair_id!==repair.id)return 'deferred';
  if(run.status==='completed')return false;
  if(run.status==='in_progress'){
   // A run row that still says in_progress is live only while the repair
   // holds an unexpired worker lease (the lease is the liveness signal:
   // guard_paris_execution renews it on every durable worker write, so
   // an expired lease means no worker can be writing for this run).
   // This branch is reached only after inFlightRepairTimedOut(repair),
   // so an in_progress row with a dead lease is a corpse whose worker
   // died without settling it (turn budget, deadline, crash). Close the
   // run as failed and fall through to the escalation below; leaving it
   // open would orphan it -- the repair settles blocked while its run
   // row stays in_progress and poisons every later claim.
   const leaseAlive=Date.parse(repair.worker_lease_until??'')>Date.now();
   if(leaseAlive)return false;
   await completeParisInProcessRun(repair.workflow_run_id,'failed');
  }
  if(run.status==='failed'){
   // A `failed` run label is a locator, never authority (the crew
   // binding's own rule). The queue detector's earlier reconciliation
   // flipped live runs to `failed` during the crew-convergence wait
   // (Dec 28, 2026, run 9000000000253), stranding a repair whose crew
   // had already signed. Settling a repair on that label alone would
   // be a false settlement: when the run's phase reality shows no
   // failed/dead-letter phase job and no failed in-process validation
   // receipt, the run did not die — its label drifted. Defer: the
   // detector's inverse reconciliation resumes the run and the drive
   // folds the verdicts.
   const {data:phaseJobs,error:phaseError}=await db.from('paris_repair_phase_jobs')
    .select('status').eq('run_id',repair.workflow_run_id);
   if(phaseError)return 'deferred';
   const phaseFailed=(phaseJobs??[]).some((job:any)=>['failed','dead_letter'].includes(job.status));
   // A recorded driveError receipt for THIS run is settlement
   // evidence of the same weight (Dec 30, 2026): a direct-drive
   // throw produces neither a failed phase job nor a failed
   // validation receipt, and deferring on their absence was
   // permanent — the row's slot was never freed.
   const driveErrored=repair.verification?.driveError?.runId===repair.workflow_run_id;
   if(!phaseFailed&&repair.verification?.inProcessValidation?.status!=='failed'&&!driveErrored)return 'deferred';
  }
  const {data,error:writeError}=await db.from('paris_code_repairs').update({
   transition_guard:executionGuard(repair),status:'blocked',error_code:'REPAIR_INPROCESS_RUN_FAILED',updated_at:new Date().toISOString(),
  }).eq('id',repair.id).eq('status',repair.status).eq('ledger_revision',repair.ledger_revision)
   .eq('workflow_run_id',repair.workflow_run_id).select('id').maybeSingle();
  if(writeError)throw writeError;
  return data?'escalated':'deferred';
 }
 // Evidence errors must defer this repair, not terminate the entire bounded
 // sweep or let it fall through to another dispatch/reconciliation path.
 // Do not catch database writes here: uncertain mutations must still fail.
 let runs;
 try{runs=await readStalledRepairRunEvidence(repair,gh);}
 catch{return 'deferred';}
 const disposition=stalledRepairDisposition(repair,runs);
 if(disposition.action==='wait')return false;
 const at=new Date().toISOString();
 if(disposition.action==='escalate'||['patching','dispatched','validating'].includes(repair.status)){
  const escalated=await db.from('paris_code_repairs').update({
   transition_guard:executionGuard(repair),status:'blocked',error_code:'errorCode' in disposition?disposition.errorCode:'REPAIR_TIMEOUT_REVIEW_REQUIRED',
   attempt_history:[...(repair.attempt_history??[]),{error:'REPAIR_STALL_ESCALATED:'+repair.status,at,runId:repair.workflow_run_id??null,stateSince:repair.updated_at}],
   updated_at:at,
  }).eq('id',repair.id).eq('status',repair.status).eq('attempt_count',repair.attempt_count)
   .eq('updated_at',repair.updated_at).eq('ledger_revision',repair.ledger_revision).select('id').maybeSingle();
  if(escalated.error)throw escalated.error;
  return escalated.data?'escalated':'deferred';
 }
 const requeued=await db.from('paris_code_repairs').update({transition_guard:executionGuard(repair),
  status:'queued',workflow_run_id:null,error_code:null,
  attempt_history:[...(repair.attempt_history??[]),{error:'REPAIR_STATE_TIMEOUT:'+repair.status,at,runId:repair.workflow_run_id??null,stateSince:repair.updated_at,resumeFromCheckpoint:disposition.resumeFromCheckpoint}],
  updated_at:at,
 }).eq('id',repair.id).eq('status',repair.status).eq('attempt_count',repair.attempt_count)
  .eq('updated_at',repair.updated_at).eq('ledger_revision',repair.ledger_revision).select('id').maybeSingle();
 if(requeued.error)throw requeued.error;
 return requeued.data?'recovered':'deferred';
}
// The claim is authoritative even if GitHub's filtered listing is delayed or
// capped. A missing/invalid claimed run cannot authorize a standalone receipt.
async function resolveParisReleaseOwner({sha,runs,token,gh}:{
 sha:string;runs:any[];token:string|null|undefined;gh:(path:string)=>Promise<any>
}){
 if(!token?.trim()||!Array.isArray(runs))throw Error('PARIS_RELEASE_OWNER_EVIDENCE_REQUIRED');
 const marker=await readApprovedReleaseClaim({sha,token});
 if(!marker){
  const nativeCandidate=runs.some(run=>run?.head_sha===sha&&
   run.path==='.github/workflows/release-approved-google-web.yml'&&run.event!=='workflow_run');
  if(nativeCandidate)return {mode:'pending' as const,controller:null};
  // An empty workflow inventory can precede the first marker. Only code
  // verified to predate the marker contract may use standalone receipts.
  try {
   await gh('/contents/scripts/gcp/claim-approved-release.mjs?ref='+sha);
   return {mode:'pending' as const,controller:null};
  }catch(error){
   if(!(error instanceof Error)||error.message!=='PARIS_GITHUB_HTTP_404')throw error;
   return {mode:'legacy' as const,controller:null};
  }
 }
 let controller=canonicalCourseControllerRun(runs,sha,marker.runId);
 if(!controller){
  const exact=await gh('/actions/runs/'+marker.runId);
  controller=canonicalCourseControllerRun([exact],sha,marker.runId);
  if(!controller)throw Error('PARIS_RELEASE_OWNER_IDENTITY_MISMATCH');
 }
 return {mode:'native' as const,controller};
}

// Reconcile an immutable repair SHA to a newer main only through observed
// ancestry, independent CI/integrity evidence and required deployments.
// This never signs off the previous SHA or dispatches any deployment.
async function reconcileParisNewerMain({repair,gh,deployments,currentMain,evidenceToken}:{
 repair:any;gh:(path:string)=>Promise<any>;deployments:any[];currentMain?:any;evidenceToken?:string|null
}){
 const main=currentMain??await gh('/git/ref/heads/main');
 const currentSha=String(main?.object?.sha??'');
 // An unavailable comparison is not evidence that the immutable release
 // lacks ancestry. Let transient API failures retry without changing repair state.
 if(!/^[a-f0-9]{40}$/.test(currentSha))throw Error('PARIS_CURRENT_MAIN_SHA_UNVERIFIED');
 const comparison=await gh('/compare/'+repair.release_sha+'...'+currentSha);
 const ancestry=comparison?.status==='ahead'||comparison?.status==='identical';
 const candidateRuns=ancestry?await gh(`/actions/runs?head_sha=${currentSha}&per_page=100`):null;
 const candidateChecks=ancestry?candidateRuns?.workflow_runs:[];
 const ownership=ancestry?await resolveParisReleaseOwner({
  sha:currentSha,runs:candidateChecks,token:evidenceToken??currentWorkflowGitHubToken(),gh,
 }):null;
 // The latest exact-SHA attempt owns the decision. An older successful run
 // cannot mask a later failed CI or a failed required production deployment.
 const latest=(name:string)=>candidateChecks.filter((run:any)=>run.head_sha===currentSha&&run.name===name)
  .sort((a:any,b:any)=>(Date.parse(b.run_started_at??b.created_at??'')||0)-
   (Date.parse(a.run_started_at??a.created_at??'')||0)||(Number(b.id)||0)-(Number(a.id)||0))[0];
 const ci=latest('CI');
 const integrity=latest('Integrity Gate');
 const independentlyValidated=ci?.status==='completed'&&ci.conclusion==='success'&&
  integrity?.status==='completed'&&integrity.conclusion==='success';
 let deploymentState=ownership?.mode==='legacy'?repairDeploymentState(candidateChecks,currentSha,deployments):'pending';
 if(ownership?.mode==='native'){
   const {controller}=ownership;
   const inventory=await readOriginalJobInventory({api:path=>gh('/'+path),runId:controller.id});
   const native=inspectNativeWebJobs({inventory,parentRunId:controller.id,sha:currentSha,
    workflows:deployments.filter(d=>d.workflow!=='deploy-google-course-worker.yml').map(d=>d.workflow)});
   const courseJobs=[...latestOriginalNamedJobs(inventory,controller.id).values()];
   const course=inspectControlledCourseJobs({jobs:courseJobs,total_count:courseJobs.length});
   deploymentState=native.state==='verified'&&course.state==='passed'?'passed':
    native.state==='failed'||course.state==='failed'||course.state==='invalid'||controller.status==='completed'?'failed':'pending';
 }
 const failedGate=[ci,integrity].find((run:any)=>run?.status==='completed'&&run.conclusion!=='success');
 const candidateFailed=Boolean(failedGate)||deploymentState==='failed';
 const prior=repair.verification?.releaseReconciliation;
 const now=new Date().toISOString();
 // Do not refresh the start of a successor observation on every monitor tick.
 // A failed or never-observed successor must not hold the global repair queue.
 const priorSince=prior?.currentMainSha===currentSha?Date.parse(prior.observationStartedAt??prior.checkedAt??''):NaN;
 const observationStartedAt=Number.isFinite(priorSince)?new Date(priorSince).toISOString():now;
 const observationWindowMs=(IN_FLIGHT_REPAIR_TIMEOUT_MINUTES.deploying+IN_FLIGHT_REPAIR_TIMEOUT_MINUTES.verifying)*60000;
 const observationExpired=Date.now()-Date.parse(observationStartedAt)>=observationWindowMs;
 const candidatePassed=ancestry&&independentlyValidated&&deploymentState==='passed';
 const state=!ancestry?'release-not-ancestor-of-main':
  candidateFailed?'newer-main-validation-failed':
  candidatePassed?'validated-newer-target':
  observationExpired?'newer-main-validation-not-observed':'newer-main-needs-independent-validation';
 return {
  state,independentlyValidated,immutableReleaseSha:repair.release_sha,currentMainSha:currentSha,
  observationStartedAt,checkedAt:now,
  failedCheck:failedGate?{name:failedGate.name,runId:failedGate.id??null,conclusion:failedGate.conclusion}:null,
  deploymentState
 };
}
async function runParisCodeRepairTick({workflowOwnedDispatch=false,platformOwned=false}:{workflowOwnedDispatch?:boolean;platformOwned?:boolean}={}){
 const db=await requireAdminClient();
 const {data:policy,error:policyError}=await db.from('paris_autopilot_policy').select('*').eq('id',true).maybeSingle();
 if(policyError)throw policyError;
 if(!policy?.enabled)return {enabled:false,dispatched:0};
 // Pilot admission was removed entirely on the owner's order
 // (Dec 23, 2026: "Take the defense off"). No pilot pointer is
 // consulted anywhere in this tick — not in recovery, not in
 // blocked-replay, not in dispatch. The persisted policy row
 // (enabled, with its actor checked against the owner role below)
 // is the authorization; the database guard's pilot raise was
 // removed by migration 20261223080000. The integrity fencing —
 // revision fencing, worker-run binding, the execution lease —
 // is untouched.
 // Persisted authorization is checked against the current owner role on every tick.
 const {data:owner}=await db.from('profiles').select('role').eq('id',policy.actor_id).maybeSingle();
 if(!['admin','super_admin'].includes(owner?.role??''))throw Error('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
 // Background runtime polls retain the queue; only the verified Actions request
 // may advance repairs and dispatch deployments with its scoped job credential.
 // FULL CONVERSION (owner order, Dec 26, 2026): a platform-owned tick —
 // the platform scheduler's own identity, admitted at the route — is
 // the second legitimate driver, and the primary one: PARIS is the
 // worker now, advancing repairs on the platform's own GitHub App
 // credential (gh() resolves it whenever no workflow token is in
 // context). The workflow-owned admission is unchanged for the legacy
 // workflow's own ticks.
 const workflowToken=currentWorkflowGitHubToken();
 if(!platformOwned&&(!workflowOwnedDispatch||!workflowToken))return {enabled:true,dispatched:0,awaitingWorkflow:true};
 // Release-owner evidence (Dec 26, 2026): resolveParisReleaseOwner
 // demands a GitHub token for the approved-release marker read. A
 // workflow tick carries its job token; a PLATFORM tick carries none,
 // so its evidence credential is the PARIS GitHub App — the same
 // authority gh() resolves to in this context. Without this, every
 // platform tick died with PARIS_RELEASE_OWNER_EVIDENCE_REQUIRED in
 // the release-reconciliation sections before it could claim.
 const releaseEvidenceToken=workflowToken??(platformOwned?await getGitHubAppToken().catch(()=>null):null);
 const events=await readRecentRepairEvents(db);
 await reconcileRecoveredRepairs(db,events);
 const blocked=await db.from('paris_code_repairs') .select('*').eq('status','blocked')
  .or('error_code.is.null,error_code.neq.ORIGINAL_RELEASE_OWNER_UNVERIFIED').order('updated_at',{ascending:false}).limit(2000);
 if(blocked.error)throw blocked.error;
 if(blocked.data?.length===2000)throw Error('PARIS_BLOCKED_REPAIR_SCAN_LIMIT');
 // Retired provider checkpoints remain evidence only; owned recovery handles eligible repairs.
 let recoveredProviderThisTick=false;
 let recoveredTargetingThisTick=false;
 let recoveredDeliverableThisTick=false;
 let providerRecoveryHealth: boolean | undefined;
 let ownedProviderReadiness: {verified:boolean;status?:string} | undefined;
 let recoveredAppThisTick=false;
 let githubAppRecoveryHealth: boolean | undefined;
 let githubAppWriteHealth: boolean | undefined;
 const ownedTier=resolveOwnedModelConnection().tier;
 // Elizabeth's 2026-12-03 gate: a zero-write planner resume may stage only
 // when the serving build descends from the planner-proposal fix merge
 // (PR #3064). This tick executes in the Admin serving build — the same
 // engine that would execute the resumed attempt — so the build identity is
 // this app's own version provenance and descent is proven by GitHub
 // compare, the same ancestry idiom as reconcileParisNewerMain. Fail
 // closed: an unestablished serving build never resumes.
 let zeroWriteServingBuild:{sha:string;comparisonStatus:string|null}={sha:'',comparisonStatus:null};
 try{
  const servingSha=getAppVersion();
  if(/^[a-f0-9]{40}$/.test(servingSha)){
   const comparison=await gh('/compare/'+PLANNER_PROPOSAL_FIX_MERGE_SHA+'...'+servingSha);
   zeroWriteServingBuild={sha:servingSha,comparisonStatus:typeof comparison?.status==='string'?comparison.status:null};
  }
 }catch{/* Fail closed: the proof stays empty and no resume stages. */}
 // The attempt-3 resume class additionally requires the serving build to
 // descend from the planner targeting fix merge. While
 // PLANNER_TARGETING_FIX_MERGE_SHA holds its placeholder (not a SHA), no
 // compare is attempted and the proof stays empty — the class cannot
 // admit. Fail closed on any error, exactly as the zero-write proof.
 let targetingServingBuild:{sha:string;comparisonStatus:string|null}={sha:'',comparisonStatus:null};
 if(/^[a-f0-9]{40}$/.test(PLANNER_TARGETING_FIX_MERGE_SHA)){
  try{
   const servingSha=getAppVersion();
   if(/^[a-f0-9]{40}$/.test(servingSha)){
    const comparison=await gh('/compare/'+PLANNER_TARGETING_FIX_MERGE_SHA+'...'+servingSha);
    targetingServingBuild={sha:servingSha,comparisonStatus:typeof comparison?.status==='string'?comparison.status:null};
   }
  }catch{/* Fail closed: the proof stays empty and no resume stages. */}
 }
 // The deliverable-gate resume class (2026-12-27) additionally requires
 // the serving build to descend from the planner deliverable fix commit.
 // While PLANNER_DELIVERABLE_FIX_MERGE_SHA holds its placeholder (not a
 // SHA), no compare is attempted and the proof stays empty — the class
 // cannot admit. Fail closed on any error, exactly as the classes above.
 let deliverableServingBuild:{sha:string;comparisonStatus:string|null}={sha:'',comparisonStatus:null};
 if(/^[a-f0-9]{40}$/.test(PLANNER_DELIVERABLE_FIX_MERGE_SHA)){
  try{
   const servingSha=getAppVersion();
   if(/^[a-f0-9]{40}$/.test(servingSha)){
    const comparison=await gh('/compare/'+PLANNER_DELIVERABLE_FIX_MERGE_SHA+'...'+servingSha);
    deliverableServingBuild={sha:servingSha,comparisonStatus:typeof comparison?.status==='string'?comparison.status:null};
   }
  }catch{/* Fail closed: the proof stays empty and no resume stages. */}
 }
 // Owner-agent fold (owner order, Jan 1, 2027): fold the accountable
 // agent from each repair's claim event onto its row (see
 // foldParisRepairOwnerAgents). A fold failure never blocks the tick.
 try{await foldParisRepairOwnerAgents(db);}catch{console.warn('PARIS_OWNER_AGENT_FOLD_UNAVAILABLE');}
 for(const repair of blocked.data??[]){
  if(repair.verification?.reconciliation?.replay===false)continue;
  if(repair.error_code==='ORIGINAL_RELEASE_OWNER_UNVERIFIED')continue;
  // The observation may have updated this row since the blocked snapshot.
  // One post-fix replay for a source-free planner with an immutable zero-write
  // checkpoint. Do not reset attempts or override an existing source approval.
  if(!recoveredProviderThisTick && canResumeZeroWritePlannerRepair(repair,zeroWriteServingBuild)){
   const checkpoint=repair.candidate.checkpoint;
   const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
   if(providerRecoveryHealth===undefined){
    const health=await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'}).catch(()=>({verified:false}));
    ownedProviderReadiness=health;
    const identity=health.verified?await diagnoseParisGitHubCredential().catch(()=>null):null;
    providerRecoveryHealth=Boolean(health.verified && identity?.repository?.ok &&
     identity?.contents?.ok && identity?.workflow?.ok);
   }
   if(!providerRecoveryHealth)continue;
   const ref=await gh('/git/ref/heads/'+encodeURIComponent(checkpoint.branch)).catch(()=>null);
   if(ref?.object?.sha!==checkpoint.headSha)continue;
   const updated=await healTickGuardedWrite(db,repair,(fresh:any)=>{
    if(fresh.candidate?.checkpoint?.headSha!==checkpoint.headSha)return null;
    return {toStatus:'queued',values:{
     status:'queued',error_code:null,
     attempt_history:[...(fresh.attempt_history??[]),{
      error:fresh.error_code,at:fresh.updated_at,retryReason:'zero-write-planner-v2',
      checkpointHeadSha:fresh.candidate.checkpoint.headSha
     }],
     verification:{...fresh.verification,zeroWriteRecoveryPreflight:{
      ownedModelVerified:true,githubRepositoryRead:true,workflowEnabled:true,
      checkpointHeadSha:fresh.candidate.checkpoint.headSha,
      servingBuildSha:zeroWriteServingBuild.sha,
      plannerFixMergeSha:PLANNER_PROPOSAL_FIX_MERGE_SHA,
      servingBuildComparison:zeroWriteServingBuild.comparisonStatus,
      checkedAt:new Date().toISOString()
     }},
    },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]};
   });
   if(updated.error)throw updated.error;
   if(updated.data)recoveredProviderThisTick=true;
   continue;
  }
  // One audited third attempt for the fingerprint-scoped 2026-12-03 proof
  // row, only on a serving build proven to descend from the planner
  // targeting fix merge (see canResumeStrategyExhaustedPlannerRepair).
  // Same preflights as the zero-write resume: owned model verified,
  // GitHub identity verified, checkpoint branch ref unchanged. The CAS
  // compares the row's own attempt_count, the idiom of every resume path.
  if(!recoveredTargetingThisTick && canResumeStrategyExhaustedPlannerRepair(repair,targetingServingBuild)){
   const checkpoint=repair.candidate.checkpoint;
   const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
   if(providerRecoveryHealth===undefined){
    const health=await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'}).catch(()=>({verified:false}));
    ownedProviderReadiness=health;
    const identity=health.verified?await diagnoseParisGitHubCredential().catch(()=>null):null;
    providerRecoveryHealth=Boolean(health.verified && identity?.repository?.ok &&
     identity?.contents?.ok && identity?.workflow?.ok);
   }
   if(!providerRecoveryHealth)continue;
   const ref=await gh('/git/ref/heads/'+encodeURIComponent(checkpoint.branch)).catch(()=>null);
   if(ref?.object?.sha!==checkpoint.headSha)continue;
   const updated=await healTickGuardedWrite(db,repair,(fresh:any)=>{
    if(fresh.candidate?.checkpoint?.headSha!==checkpoint.headSha)return null;
    return {toStatus:'queued',values:{
     status:'queued',error_code:null,
     attempt_history:[...(fresh.attempt_history??[]),{
      error:fresh.error_code,at:fresh.updated_at,retryReason:'strategy-exhausted-targeting-v3',
      checkpointHeadSha:fresh.candidate.checkpoint.headSha
     }],
     verification:{...fresh.verification,targetingRecoveryPreflight:{
      ownedModelVerified:true,githubRepositoryRead:true,workflowEnabled:true,
      checkpointHeadSha:fresh.candidate.checkpoint.headSha,
      servingBuildSha:targetingServingBuild.sha,
      targetingFixMergeSha:PLANNER_TARGETING_FIX_MERGE_SHA,
      servingBuildComparison:targetingServingBuild.comparisonStatus,
      checkedAt:new Date().toISOString()
     }},
    },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]};
   });
   if(updated.error)throw updated.error;
   if(updated.data)recoveredTargetingThisTick=true;
   continue;
  }
  // One audited resume for a planner that starved at the deliverables
  // gate (patch-gate starvation cure, 2026-12-27): the checkpoint holds
  // a committed source correction and owes only its regression test.
  // Same preflights as the zero-write resume (owned model verified,
  // GitHub identity verified, checkpoint branch ref unchanged), plus
  // the source-linked revalidation: the originating Course Builder job
  // must still be failed, unleased, and the current disposition for its
  // build — a build 'blocked' on this very repair is the expected state,
  // not a disqualifier (courseDefectDisposition decides). The requeue
  // keeps the checkpoint intact; the resumed session runs in deliverable
  // mode under the bounded deliverable-completion extension and starts
  // with a fresh forced-deliverable allowance, stamped here as
  // deliverableRecoveryPreflight so prepare can recognize the claim.
  // One per tick, like the other recovery classes.
  if(!recoveredDeliverableThisTick && canResumeDeliverableGateRepair(repair,deliverableServingBuild)){
   const checkpoint=repair.candidate.checkpoint;
   const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
   if(providerRecoveryHealth===undefined){
    const health=await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'}).catch(()=>({verified:false}));
    ownedProviderReadiness=health;
    const identity=health.verified?await diagnoseParisGitHubCredential().catch(()=>null):null;
    providerRecoveryHealth=Boolean(health.verified && identity?.repository?.ok &&
     identity?.contents?.ok && identity?.workflow?.ok);
   }
   if(!providerRecoveryHealth)continue;
   if(repair.source_job_id){
    const source=await db.from('ultimate_build_jobs')
     .select('id,build_id,job_type,status,lease_owner,lease_expires_at')
     .eq('id',repair.source_job_id).maybeSingle();
    if(source.error)throw source.error;
    if(!source.data || source.data.status!=='failed' || source.data.lease_owner &&
       Date.parse(source.data.lease_expires_at??'')>Date.now())continue;
    const [build,latest]=await Promise.all([
     db.from('ultimate_course_builds').select('id,status,profile,findings').eq('id',source.data.build_id).maybeSingle(),
     db.from('ultimate_build_jobs').select('id,build_id,status').eq('build_id',source.data.build_id)
      .eq('job_type',source.data.job_type).order('created_at',{ascending:false}).limit(1).maybeSingle(),
    ]);
    if(build.error||latest.error)throw build.error??latest.error;
    if(!build.data || courseDefectDisposition({source:source.data,latest:latest.data,build:build.data})!=='repair')continue;
   }
   const ref=await gh('/git/ref/heads/'+encodeURIComponent(checkpoint.branch)).catch(()=>null);
   if(ref?.object?.sha!==checkpoint.headSha)continue;
   const updated=await healTickGuardedWrite(db,repair,(fresh:any)=>{
    if(fresh.candidate?.checkpoint?.headSha!==checkpoint.headSha)return null;
    return {toStatus:'queued',values:{
     status:'queued',error_code:null,
     attempt_history:[...(fresh.attempt_history??[]),{
      error:fresh.error_code,at:fresh.updated_at,retryReason:'deliverable-gate-v1',
      checkpointHeadSha:fresh.candidate.checkpoint.headSha
     }],
     verification:{...fresh.verification,deliverableRecoveryPreflight:{
      ownedModelVerified:true,githubRepositoryRead:true,workflowEnabled:true,
      checkpointHeadSha:fresh.candidate.checkpoint.headSha,
      servingBuildSha:deliverableServingBuild.sha,
      deliverableFixMergeSha:PLANNER_DELIVERABLE_FIX_MERGE_SHA,
      servingBuildComparison:deliverableServingBuild.comparisonStatus,
      checkedAt:new Date().toISOString()
     }},
    },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]};
   });
   if(updated.error)throw updated.error;
   if(updated.data)recoveredDeliverableThisTick=true;
   continue;
  }
  if(canResumePlannerInspectionRepair(repair)){
   // A source-linked planner failure may receive exactly one additional
   // bounded planning attempt, but only while the exact source defect remains
   // failed on the current active, explicitly unpaused build. Never revive
   // published work, a currently leased worker or a superseded incident.
   if(repair.source_job_id){
    const source=await db.from('ultimate_build_jobs')
     .select('id,build_id,job_type,status,lease_owner,lease_expires_at')
     .eq('id',repair.source_job_id).maybeSingle();
    if(source.error)throw source.error;
    if(source.data?.status!=='failed' || source.data.lease_owner &&
       Date.parse(source.data.lease_expires_at??'')>Date.now())continue;
    const [build,latest]=await Promise.all([
     db.from('ultimate_course_builds').select('id,status,profile').eq('id',source.data.build_id).maybeSingle(),
     db.from('ultimate_build_jobs').select('id').eq('build_id',source.data.build_id)
      .eq('job_type',source.data.job_type).order('created_at',{ascending:false}).limit(1).maybeSingle(),
    ]);
    if(build.error||latest.error)throw build.error??latest.error;
    if(build.data?.status!=='running' ||
       build.data?.profile?.ownerPaused!==false || latest.data?.id!==source.data.id)continue;
   }
   const restored=await healTickGuardedWrite(db,repair,(fresh:any)=>({toStatus:'queued',values:{
     status:'queued',error_code:null,
     attempt_history:[...(fresh.attempt_history??[]),{
      error:fresh.error_code,at:fresh.updated_at,retryReason:'planner-inspection-fix'
     }],
    },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]}));
   if(restored.error)throw restored.error;
   continue;
  }
  // Only a fresh, verified GitHub App identity may revive one historical
  // credential failure. Do not retry an exhausted attempt or a repair that
  // already has a release candidate. The branch-creation class may be
  // source-linked — the queue scan revalidates its source before a claim —
  // but it revives only on proven Contents write authority, below.
  if(!recoveredAppThisTick && canRetryVerifiedGithubAppRepair(repair)){
   if(githubAppRecoveryHealth===undefined){
    const token=await getGitHubAppToken().catch(()=>null);
    const diagnostic=token?await diagnoseParisGitHubCredential({
     Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json'
    }).catch(()=>null):null;
    githubAppRecoveryHealth=Boolean(token && diagnostic?.repository?.ok &&
     diagnostic?.contents?.ok && diagnostic?.workflow?.ok);
    // A branch-creation refusal is cured only by proven write authority:
    // the read preflight above would requeue that class into the same 403.
    // The diagnostic reports the freshly minted App token's own contents
    // permission, so require it explicitly for that failure class. An App
    // installation token reports none (null); getGitHubAppToken already
    // refused issuance unless the installation grants contents:write.
    githubAppWriteHealth=githubAppRecoveryHealth &&
     (diagnostic?.repository?.permissions?.contentsWrite===true ||
      diagnostic?.repository?.permissions?.contentsWrite===null);
   }
   const branchFailure=isGithubAppBranchFailure(repair);
   if(branchFailure?githubAppWriteHealth:githubAppRecoveryHealth){
    const updated=await healTickGuardedWrite(db,repair,(fresh:any)=>({toStatus:'queued',values:{
      status:'queued',error_code:null,
      attempt_history:[...(fresh.attempt_history??[]),{
       error:fresh.error_code,at:fresh.updated_at,
       retryReason:'verified-github-app-recovery'
      }],
      verification:{...fresh.verification,credentialRecoveryPreflight:{
       githubAppVerified:true,repositoryRead:true,workflowEnabled:true,
       ...(branchFailure?{contentsWrite:true}:{}),
       checkedAt:new Date().toISOString()
      }},
     },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]}));
    if(updated.error)throw updated.error;
    if(updated.data)recoveredAppThisTick=true;
   }
   continue;
  }
  // Provider outages are infrastructure failures, not proof that a source
  // patch passed. A signed repair workflow may retry one historical, unlinked
  // timeout only when the owned model and scoped GitHub read identity recover.
  // Preserve the earlier attempt and do not reset any course job state.
  const legacyCpuEdit=canResumeLegacyCpuEdit(repair,events,ownedTier);
  const contextBudgetRecovery=canResumeContextBudgetRepair(repair);
  if(!recoveredProviderThisTick && (legacyCpuEdit || contextBudgetRecovery || canRetryHealthyProviderRepair(repair))){
   if(providerRecoveryHealth===undefined){
    const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
    const health=await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'}).catch(()=>({verified:false}));
    ownedProviderReadiness=health;
    const identity=health.verified?await diagnoseParisGitHubCredential().catch(()=>null):null;
    providerRecoveryHealth=Boolean(health.verified&&identity?.repository?.ok&&identity?.contents?.ok&&identity?.workflow?.ok);
   }
   if(providerRecoveryHealth){
     if(repair.source_job_id){
      // A provider outage is not authorization to revive a paused, published,
      // superseded or already recovered lesson. Confirm the exact stage.
      const source=await db.from('ultimate_build_jobs')
       .select('id,build_id,job_type,status,last_error,monitor')
       .eq('id',repair.source_job_id).maybeSingle();
      if(source.error)throw source.error;
      if(!source.data || source.data.status!=='failed' || source.data.monitor?.enabled!==true)continue;
      const build=await db.from('ultimate_course_builds')
       .select('id,status,profile,findings').eq('id',source.data.build_id).maybeSingle();
      if(build.error)throw build.error;
      if(!build.data || !['running','queued','building','blocked'].includes(build.data.status)
       || build.data.profile?.ownerPaused===true)continue;
      const latest=await db.from('ultimate_build_jobs').select('id,build_id,status')
       .eq('build_id',source.data.build_id).eq('job_type',source.data.job_type)
       .order('created_at',{ascending:false}).limit(1).maybeSingle();
      if(latest.error)throw latest.error;
      if(courseDefectDisposition({source:source.data,latest:latest.data,build:build.data})!=='repair')continue;
     }
     const updated=await healTickGuardedWrite(db,repair,(fresh:any)=>{
      // The goal rewrite is computed from the row's goal; if the
      // goal moved under the tick, this recovery's premise is gone.
      if(contextBudgetRecovery&&fresh.goal!==repair.goal)return null;
      return {toStatus:'queued',values:{
       status:'queued',error_code:null,
       ...(contextBudgetRecovery?{goal:repairRetryGoal(fresh.goal,'The CPU immutable-task context budget has been corrected. Inspect the original defect and retain all authority and independent checks.')} : {}),
       attempt_history:[...(fresh.attempt_history??[]),{
        error:fresh.error_code,at:fresh.updated_at,retryReason:contextBudgetRecovery?'bounded-context-budget-recovery':legacyCpuEdit?'bounded-cpu-edit-recovery':'verified-owned-provider-recovery'
       }],
       verification:{...fresh.verification,providerRecoveryPreflight:{
        ownedModelVerified:true,githubRepositoryRead:true,workflowEnabled:true,
        checkedAt:new Date().toISOString(),writeAuthorityVerified:false
       }},
      },extraEq:[['attempt_count',fresh.attempt_count],['updated_at',fresh.updated_at]]};
     });
     if(updated.error)throw updated.error;
     if(updated.data)recoveredProviderThisTick=true;
   }
   continue;
  }
  if(!canRetryRepair(repair))continue;
  if (!repair.candidate?.branch?.sha) {
   // A dispatch failure has no patch or workflow run. Retry only the bounded
   // dispatch, without inventing evidence or treating it as code validation.
   const retry=await healTickGuardedWrite(db,repair,(fresh:any)=>({toStatus:'queued',values:{
     status:'queued',error_code:null,attempt_history:[...(fresh.attempt_history??[]),{error:fresh.error_code,at:fresh.updated_at}],
    },extraEq:[['attempt_count',fresh.attempt_count]]}));
   if(retry.error)throw retry.error;
   continue;
  }
  const comparison=await gh(`/compare/${repair.candidate.base_sha}...${repair.candidate.branch.sha}`);
  const jobs=await gh(`/actions/runs/${repair.workflow_run_id}/jobs?per_page=100`);
  const failed=(jobs.jobs??[]).filter((j:any)=>j.conclusion==='failure').map((j:any)=>({job:j.name,steps:(j.steps??[]).filter((s:any)=>s.conclusion==='failure').map((s:any)=>s.name)}));
  const evidence=JSON.stringify({failed,previousPatch:(comparison.files??[]).map((f:any)=>({path:f.filename,patch:f.patch}))}).slice(0,12000);
  const retry=await healTickGuardedWrite(db,repair,(fresh:any)=>{
   // The goal rewrite carries evidence computed from the snapshot's
   // candidate and run; if either moved, the evidence is stale and
   // this retry must not fire — the next tick recomputes it.
   if(fresh.candidate?.branch?.sha!==repair.candidate?.branch?.sha||fresh.workflow_run_id!==repair.workflow_run_id)return null;
   return {toStatus:'queued',values:{
    status:'queued',candidate:null,workflow_run_id:null,error_code:null,goal:repairRetryGoal(fresh.goal,evidence),attempt_history:[...(fresh.attempt_history??[]),{runId:fresh.workflow_run_id,sha:fresh.candidate.branch.sha,error:fresh.error_code}],
   },extraEq:[['attempt_count',fresh.attempt_count]]};
  },{runPolicy:'clear'});
  if(retry.error)throw retry.error;
 }
 // CURE REMAINDER PASS (owner directive, Dec 23, 2026): no blocked
 // resting state. Every row the recovery classes above left blocked is
 // dispositioned here, in this same pass: a row owned by a named
 // recovery class keeps its class with the required input recorded on
 // the row; a claim-admissible row is re-driven into the queue; every
 // other row is settled as a terminal 'failed' record with its reason
 // and retry path. 'blocked' may exist between a failure write and
 // this pass; it never survives a completed tick.
 const remainingBlocked=await db.from('paris_code_repairs').select('*').eq('status','blocked')
  .order('updated_at',{ascending:true}).limit(2000);
 if(remainingBlocked.error)throw remainingBlocked.error;
 if(remainingBlocked.data?.length===2000)throw Error('PARIS_BLOCKED_REPAIR_SCAN_LIMIT');
 for(const repair of remainingBlocked.data??[]){
  if(repair.verification?.reconciliation?.replay===false){
   await failRepairTerminal(repair,{errorCode:repair.error_code??'PARIS_REPAIR_REPLAY_FORBIDDEN',
    reason:'The repair\u2019s own reconciliation recorded replay=false: the work was superseded by that recorded reconciliation, so this row is the terminal record of it, not waiting work.',
    retryPath:'A recurrence of the underlying failure enqueues a fresh repair generation; the reconciliation record on this row is its durable evidence.'});
   continue;
  }
  const recoveryClass=parisBlockedRecoveryClass(repair,{events,ownedTier,zeroWriteServingBuild,targetingServingBuild,deliverableServingBuild});
  if(recoveryClass){
   if(repair.verification?.recoveryClass?.name!==recoveryClass.name){
    const noted=await db.from('paris_code_repairs').update({transition_guard:executionGuard(repair),
     verification:{...(repair.verification??{}),recoveryClass:{name:recoveryClass.name,inputNeeded:recoveryClass.inputNeeded,at:new Date().toISOString()}},
     updated_at:new Date().toISOString(),
    }).eq('id',repair.id).eq('status','blocked').eq('attempt_count',repair.attempt_count)
     .eq('ledger_revision',repair.ledger_revision).eq('updated_at',repair.updated_at).select('id').maybeSingle();
    if(noted.error)throw noted.error;
   }
   continue;
  }
  // Archive-candidate settle (hard-gate audit 4.1, Dec 29, 2026): a
  // superseded row whose recorded successor succeeded is terminal —
  // its work is done by the replacement. The gate below would park it
  // forever (the archive RPC refuses unverified rows and no retention
  // path exists), so it settles here through the same terminal writer
  // as every other write-off, successor evidence preserved on the row.
  const archiveSettle=archiveCandidateSettle(repair);
  if(archiveSettle){
   await failRepairTerminal(repair,{errorCode:archiveSettle.errorCode,
    reason:archiveSettle.reason,retryPath:archiveSettle.retryPath,
    verificationPatch:{archiveCandidate:{...archiveSettle.evidence,at:new Date().toISOString()}}});
   continue;
  }
  // Intake data-reconciliation settle (hard-gate audit 4.2, Dec 29,
  // 2026): a goal the intake guard classified as database lesson state
  // is not code work and must never rest blocked. Its owner is the
  // Course Builder data path, whose publish/alignment round-trip is
  // the reconciliation mechanism; the row settles terminally on this
  // pass with that path named, instead of parking behind the gate
  // under a home no consumer exists for.
  if(repair.error_code===PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE){
   await failRepairTerminal(repair,{errorCode:PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE,
    reason:'Intake classified this goal as database lesson state, not a code defect: no source edit reconciles published-course flags. The Course Builder data path owns it — re-publishing or re-aligning the course (persistBuilderAlignment) writes the canonical builder state onto the learner-visible records.',
    retryPath:'Re-publish or re-align the cited course through the Course Builder; a fresh audit of the course re-derives any remaining mismatch as a new finding.'});
   continue;
  }
  // CI-correction re-engagement (Dec 30, 2026): an in-process candidate
  // that failed independent validation gets exactly one bounded
  // corrective pass, mirroring the crew-dissent re-engagement. The
  // validator's settle code (PARIS_INPROCESS_CANDIDATE_CI_FAILED) was
  // unknown to the backlog classifier, so the gate below parked the
  // row as an unrecognised code and the candidate never received the
  // gate's evidence (repair 1d807d2e: its two-file builder change
  // failed the gate on a stale-base test that is green on current
  // main — the corrective pass's rebase is the remedy for that class,
  // and a genuine candidate failure gets the same evidence). The
  // candidate is rebuilt as a planner checkpoint on the same branch
  // with the gate receipt named in the corrective instruction; the
  // landing pull request and validation receipts are cleared because
  // they belong to the superseded head. The attempt stamp is the
  // bound for THIS corrective pass: a row already carrying it is not
  // corrected twice here — the backlog classifier re-enters it as a
  // fresh generation instead (INPROCESS_CANDIDATE_CI_FRESH_GENERATION,
  // classifier v8, Jan 1, 2027).
  if(repair.error_code==='PARIS_INPROCESS_CANDIDATE_CI_FAILED'&&repair.candidate?.branch?.sha&&
     !(repair.attempt_history??[]).some((entry:any)=>entry?.retryReason==='candidate-ci-correction')){
   const ciReceipt=(repair.verification as any)?.inProcessValidation??null;
   const ciInstruction='CI VALIDATION — CORRECTIVE PASS: independent validation of candidate '+(ciReceipt?.headSha??repair.candidate.branch.sha)+' failed the repository CI Required Gate (CI run '+(ciReceipt?.ciRunId??'recorded on the repair')+'). The failed gate evidence is recorded in the repair record\u2019s validation receipt and the gate run\u2019s jobs. Treat each genuine failure as a defect in the current candidate and CHANGE the code on this branch to resolve it. This pass is claimed on a checkpoint rebased onto current main, so re-verify the repair\u2019s own change on the current base before concluding: a failure inherited from the old base is resolved by the rebase, not by editing unrelated code. A re-vote on an unchanged candidate is not a round: if you conclude a named failure cannot be resolved by a code change on this branch, complete with an explicit summary naming that failure and why no code change resolves it.';
   const ciCheckpoint=reconstructPlannerCheckpoint(repair.candidate,ciInstruction,repair.workflow_run_id??0,new Date().toISOString());
   const ciVerification={...((repair.verification??{}) as Record<string,unknown>)};
   delete ciVerification.inProcessPullRequest;
   delete ciVerification.inProcessValidation;
   ciVerification.ciCorrection={fromReceipt:ciReceipt,at:new Date().toISOString()};
   const corrected=await db.from('paris_code_repairs').update({transition_guard:executionGuard(repair),
    status:'queued',error_code:null,candidate:{kind:'planner-checkpoint',checkpoint:ciCheckpoint},verification:ciVerification,
    attempt_history:[...(repair.attempt_history??[]),{error:'PARIS_INPROCESS_CANDIDATE_CI_FAILED',at:new Date().toISOString(),retryReason:'candidate-ci-correction',ciRunId:ciReceipt?.ciRunId??null,headSha:ciReceipt?.headSha??repair.candidate.branch.sha}],
    updated_at:new Date().toISOString(),
   }).eq('id',repair.id).eq('status','blocked').eq('attempt_count',repair.attempt_count)
    .eq('ledger_revision',repair.ledger_revision).eq('updated_at',repair.updated_at).select('id').maybeSingle();
   if(corrected.error)throw corrected.error;
   continue;
  }
  // Auto-advance gate (Dec 24, 2026): a row a human or a recorded
  // decision owns — manual_review under the settled backlog classifier
  // (canonically REPAIR_DISPATCH_FAILED_UNCONFIRMED), an
  // archive_candidate, or an evidence-only release-ownership
  // observation — is NEVER re-driven or terminal-settled by this pass.
  // It stays blocked with the gate recorded, until its gate clears
  // through its own path. This consultation was missing: on Dec 24 the
  // pass re-drove the gated ownership repair d94c4c8d on
  // claim-admissibility alone, the queue scan claimed it into the
  // single active slot, and an unrelated proof dispatch died on the
  // slot it occupied.
  const autoAdvanceGate=parisRepairAutoAdvanceGate(repair);
  if(autoAdvanceGate){
   if(repair.verification?.autoAdvanceGate?.reasonCode!==autoAdvanceGate.reasonCode){
    const noted=await db.from('paris_code_repairs').update({transition_guard:executionGuard(repair),
     verification:{...(repair.verification??{}),autoAdvanceGate:{gate:autoAdvanceGate.gate,disposition:autoAdvanceGate.disposition,reasonCode:autoAdvanceGate.reasonCode,at:new Date().toISOString()}},
     updated_at:new Date().toISOString(),
    }).eq('id',repair.id).eq('status','blocked').eq('attempt_count',repair.attempt_count)
     .eq('ledger_revision',repair.ledger_revision).eq('updated_at',repair.updated_at).select('id').maybeSingle();
    if(noted.error)throw noted.error;
   }
   continue;
  }
  // Backlog write-off settle (Dec 30, 2026): the settled classifier's
  // write_off verdict is terminal — the row already consumed its one
  // bounded recovery and failed again the same way, or it carries a
  // release or a recorded no-replay disposition. The gate above parks
  // only manual_review and archive_candidate rows, so a write_off row
  // fell through it into the redrive below: the redrive's own retry
  // stamps kept re-confirming the write_off classification while the
  // row looped at the head of the claim queue (6532af0b recorded 292
  // blocked-redrive cycles under one PARIS_PLANNER_REPEATED_INSPECTION
  // settle, each cycle claiming the single slot and failing prepare in
  // seconds). Settle it here, through the same terminal writer as
  // every other write-off in this pass, with the classifier's reason
  // and the disposition record preserved on the row.
  const backlogDecision=classifyBlockedRepair(repair);
  if(backlogDecision.disposition==='write_off'){
   await failRepairTerminal(repair,{errorCode:repair.error_code??backlogDecision.reasonCode,
    reason:backlogDecision.reason,
    retryPath:'A recurrence of the underlying failure enqueues a fresh repair generation.',
    verificationPatch:{backlogDisposition:{disposition:backlogDecision.disposition,reasonCode:backlogDecision.reasonCode,reason:backlogDecision.reason,family:backlogDecision.family,errorCode:repair.error_code??null,classifierVersion:BACKLOG_DISPOSITION_CLASSIFIER_VERSION,decidedAt:new Date().toISOString()}}});
   continue;
  }
  if(canDispatchParisRepairAttempt(repair)){
   const redriven=await db.from('paris_code_repairs').update({transition_guard:executionGuard(repair),
    status:'queued',error_code:null,
    attempt_history:[...(repair.attempt_history??[]),{error:repair.error_code,at:repair.updated_at,retryReason:'blocked-redrive'}],
    updated_at:new Date().toISOString(),
   }).eq('id',repair.id).eq('status','blocked').eq('attempt_count',repair.attempt_count)
    .eq('ledger_revision',repair.ledger_revision).eq('updated_at',repair.updated_at).select('id').maybeSingle();
   if(redriven.error)throw redriven.error;
   continue;
  }
  await failRepairTerminal(repair,{errorCode:repair.error_code??'PARIS_REPAIR_NO_ADMISSIBLE_PATH',
   reason:repair.release_sha!=null
    ? 'The repair already produced an immutable release; it cannot re-enter the queue. This row is the terminal record of that release attempt.'
    : 'No claim is admissible from this row (a recorded no-replay disposition or a malformed attempt count). Attempt counts no longer cap claims — owner directive, Dec 26, 2026.',
   retryPath:'A recurrence of the underlying failure enqueues a fresh repair generation.'});
 }
 const terminal=await db.from('paris_code_repairs').select('id,actor_id,status,release_sha,error_code,candidate,verification,source_job_id').in('status',['verified','blocked','failed']).order('updated_at',{ascending:false}).limit(2000);
 if(terminal.error)throw terminal.error;
 if(terminal.data?.length===2000)throw Error('PARIS_TERMINAL_REPAIR_SCAN_LIMIT');
 for(const repair of terminal.data??[]){
  // The retired provider has no observer. A blocked historical checkpoint is
  // terminal attention, not a reason to leave its linked control task running.
  // Legacy terminal dispositions must not complete downstream tasks or replay work.
  if(repair.status==='verified'&&!hasCertifiedRepair(repair))continue;
  // Receipt recovery links a lost response to the original task. Terminal
  // state is still written only by this existing evidence-verifying controller.
  const tasks=await db.from('ai_tasks')
   .select('id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message,attempts,started_at,execution_token')
   .eq('status','running').eq('user_id',repair.actor_id)
   .or(`tool_output->>repairId.eq.${repair.id},dispatch_recovery->>repair_id.eq.${repair.id}`);
  if(tasks.error)throw tasks.error;
  for(const task of tasks.data??[]){
   const acceptedSha=certifiedRepairSha(repair);
   // COMPLETION EVIDENCE GATE (2026-12-08): a linked task may only be
   // written 'completed' when the repair's record carries the full
   // production evidence. A repair that reads as certified under the
   // historical predicate but lacks a complete gate record keeps its
   // tasks running, with the refusal persisted on each task — never a
   // silent completion and never a false failure.
   const gate=repair.status==='verified'&&acceptedSha
     ? evaluateRepairCompletion(repair,repair.verification??{},acceptedSha) : null;
   if(gate&&!gate.complete){
    const refusal={
      ...task.result_json,completionBlocked:gate.missing,completionEvidence:gate.evidence,
    };
    const refusalWrite=db.from('ai_tasks').update({result_json:refusal,updated_at:new Date().toISOString()})
     .eq('id',task.id).eq('status','running').eq('user_id',repair.actor_id)
     .or(`tool_output->>repairId.eq.${repair.id},dispatch_recovery->>repair_id.eq.${repair.id}`);
    const sameStartR=task.started_at==null?refusalWrite.is('started_at',null):refusalWrite.eq('started_at',task.started_at);
    const sameAttemptR=task.attempts==null?sameStartR.is('attempts',null):sameStartR.eq('attempts',task.attempts);
    const sameTokenR=task.execution_token==null?sameAttemptR.is('execution_token',null):sameAttemptR.eq('execution_token',task.execution_token);
    const {data:refused,error:refusalError}=await sameTokenR.select('id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message').maybeSingle();
    if(refusalError)throw refusalError;
    if(refused){const {reconcileStudioRunFromTask}=await import('@/lib/devstudio/studio-run-reconciler');await reconcileStudioRunFromTask(db,refused);}
    continue;
   }
   const passed=acceptedSha!==null;
   const status=passed?'completed':'failed';
   const result={
     ...task.result_json,status,ok:passed,executed:passed,
     ...(gate?{completionEvidence:gate.evidence,completionBlocked:[]}:{}),
     payload:{
       ...task.tool_output,status,executed:passed,repairId:repair.id,
       release:{
         sha:acceptedSha,originalMergeSha:repair.release_sha,verifiedLive:passed,
         exactRuntimeSha:repair.verification?.exactRuntimeSha,
         runtimeVerifiedAt:repair.verification?.runtimeVerifiedAt,
         tests:repair.verification?.tests,deployments:repair.verification?.deployments,
       },
     },
   };
   const write=db.from('ai_tasks').update({status:passed?'completed':'failed',result_json:result,tool_output:result.payload,error_message:passed?null:repair.error_code,completed_at:new Date().toISOString(),updated_at:new Date().toISOString()})
    .eq('id',task.id).eq('status','running').eq('user_id',repair.actor_id)
    .or(`tool_output->>repairId.eq.${repair.id},dispatch_recovery->>repair_id.eq.${repair.id}`);
   const sameStart=task.started_at==null?write.is('started_at',null):write.eq('started_at',task.started_at);
   const sameAttempt=task.attempts==null?sameStart.is('attempts',null):sameStart.eq('attempts',task.attempts);
   const sameToken=task.execution_token==null?sameAttempt.is('execution_token',null):sameAttempt.eq('execution_token',task.execution_token);
   const {data:updated,error:taskError}=await sameToken.select('id,status,studio_run_id,studio_run_step_id,tool_name,result_json,tool_output,error_message').maybeSingle();
   if(taskError)throw taskError;
   if(updated){const {reconcileStudioRunFromTask}=await import('@/lib/devstudio/studio-run-reconciler');await reconcileStudioRunFromTask(db,updated);}
  }
  const {reconcileWorkflowRepairActions}=await import('@/lib/control-plane/workflow-repairs');
  await reconcileWorkflowRepairActions(db,repair);
 }
 // Read every bounded keyset page before mutating any active repair.
 // Stale rows that cannot yet advance must not conceal later active owners.
 const active={data:await readActiveRepairInventory(db)};
 const deferredStallEvidence:string[]=[];
 for(const repair of active.data??[]){
  const stallOutcome=await requeueTimedOutRepair(db,repair);
  if(stallOutcome==='deferred'){deferredStallEvidence.push(repair.id);continue;}
  if(stallOutcome==='recovered'){repair.status='queued';continue;}
  if(stallOutcome==='escalated'){repair.status='blocked';continue;}
  if(repair.status==='validating'&&repair.verification?.pullRequest){
   try{
    const pr=await gh('/pulls/'+repair.verification.pullRequest.number);
    const sha=infrastructureMergeEvidence(pr,repair.verification.pullRequest.headSha);
    if(!sha){
     // The PR is open and not yet merged. Nothing else in the system approves
     // or merges it, so dispatch the signed protected-merge workflow once. It
     // honors the independently read protected policy: no review is fabricated
     // when the owner configures zero approvals; positive review counts remain.
     const requestNumber=repair.verification?.protectedMergeRequest?.prNumber;
     const alreadyRequested=requestNumber===pr.number && repair.verification?.protectedMergeRequest?.headSha===repair.verification.pullRequest.headSha;
     if(!alreadyRequested){
      // Record a unique diagnostic correlation token before the only POST.
      // It confers no authority; the signed worker retains its own checks.
      const headSha=repair.verification.pullRequest.headSha;
      const nonce=crypto.randomUUID();
      if(pr.head?.sha!==headSha||!protectedMergeObservationTitle(repair.id,pr.number,headSha,nonce)){
       await update(repair,{status:'blocked',error_code:'PROTECTED_MERGE_INTENT_UNVERIFIED'});
       continue;
      }
      const requestReceipt={prNumber:pr.number,headSha,nonce};
      await update(repair,{verification:{...repair.verification,protectedMergeRequest:requestReceipt,
       protectedMergeRequestedAt:new Date().toISOString(),protectedMergeDispatchError:null,
       protectedMergeDispatchCount:1}});
      try{
       await gh('/actions/workflows/paris-protected-merge.yml/dispatches',{method:'POST',body:JSON.stringify({
        ref:'main',inputs:{repair_id:repair.id,pr_number:String(pr.number),expected_head_sha:headSha,request_nonce:nonce},
       })});
      }catch(error){
       const reason=protectedMergeDispatchFailure(error);
       await update(repair,{
        ...(reason==='PROTECTED_MERGE_DISPATCH_REJECTED'?{status:'blocked',error_code:reason}:{}),
        verification:{...repair.verification,protectedMergeDispatchError:reason},
       });
      }
     }else{
      // Recorded-refusal redrive (Jan 2, 2027): the dispatched merge
      // workflow already completed for this request and recorded a
      // refusal (protectedMergeResult.merged === false) — the merge
      // driver declined under the policy contract in force at the time.
      // Re-observing that same completed run can only settle this row
      // again (PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE — the
      // technicality that wrote off repair bf8bcf5a), so a bounded
      // redrive under the CURRENT contract takes precedence: rotate the
      // request nonce (the observation inventory matches runs by the
      // nonce-bearing title, so a second dispatch under the old nonce
      // would read as an ambiguous duplicate), clear the refusal and
      // the observation, and dispatch again. Bounded at three
      // dispatches per candidate head; beyond the bound the observation
      // path below resumes and the classifier's named rule for this
      // code dispositions the row.
      const refusal=repair.verification?.protectedMergeResult;
      const dispatchCount=Number(repair.verification?.protectedMergeDispatchCount??1);
      if(refusal?.merged===false&&refusal?.prNumber===pr.number&&
         refusal?.headSha===repair.verification.pullRequest.headSha&&
         Number.isSafeInteger(dispatchCount)&&dispatchCount<3&&
         pr.head?.sha===repair.verification.pullRequest.headSha){
       const headSha=repair.verification.pullRequest.headSha;
       const nonce=crypto.randomUUID();
       if(protectedMergeObservationTitle(repair.id,pr.number,headSha,nonce)){
        const requestReceipt={prNumber:pr.number,headSha,nonce};
        const redriveVerification={...repair.verification,protectedMergeRequest:requestReceipt,
         protectedMergeRequestedAt:new Date().toISOString(),protectedMergeDispatchError:null,
         protectedMergeResult:null,protectedMergeDispatchObservation:null,
         protectedMergeDispatchCount:dispatchCount+1};
        await update(repair,{verification:redriveVerification});
        try{
         await gh('/actions/workflows/paris-protected-merge.yml/dispatches',{method:'POST',body:JSON.stringify({
          ref:'main',inputs:{repair_id:repair.id,pr_number:String(pr.number),expected_head_sha:headSha,request_nonce:nonce},
         })});
        }catch(error){
         const reason=protectedMergeDispatchFailure(error);
         await update(repair,{
          ...(reason==='PROTECTED_MERGE_DISPATCH_REJECTED'?{status:'blocked',error_code:reason}:{}),
          verification:{...redriveVerification,protectedMergeDispatchError:reason},
         });
        }
       }
       continue;
      }
      const requestedAt=repair.verification?.protectedMergeRequestedAt;
      const requested=Date.parse(requestedAt??'');
      const now=Date.now();
      const title=protectedMergeObservationTitle(repair.id,pr.number,repair.verification.pullRequest.headSha,
       repair.verification.protectedMergeRequest?.nonce);
      let inventory;
      if(title&&Number.isFinite(requested)&&now-requested>=PROTECTED_MERGE_OBSERVE_AFTER_MS){
       const query=new URLSearchParams({branch:'main',event:'workflow_dispatch',per_page:'100',
        created:'>='+new Date(Math.floor(requested/1000)*1000).toISOString()});
       // Transport/metadata errors do not prove absence. The observation
       // deadline eventually blocks them, but never authorizes another POST.
       try{inventory=await gh('/actions/workflows/paris-protected-merge.yml/runs?'+query);}
       catch{inventory=undefined;}
      }
      const observation=protectedMergeDispatchObservation({requestedAt,title,inventory,now});
      if(observation.state==='blocked')await update(repair,{status:'blocked',error_code:observation.reason,
       verification:{...repair.verification,protectedMergeDispatchObservation:observation}});
     }
     continue;
    }
    // Record the actual merge before the follow-on CI handoff can fail.
    // Do not advance state until the immutable signed merge is readable.
    if(repair.verification?.protectedMergeRequest?.nonce&&
       (repair.verification?.protectedMergeResult?.merged!==true||
        repair.verification?.protectedMergeResult?.mergeCommitSha!==sha)){
     const requested=Date.parse(repair.verification?.protectedMergeRequestedAt??'');
     if(!Number.isFinite(requested)||Date.now()-requested>=PROTECTED_MERGE_MAX_OBSERVATION_MS)
      await update(repair,{status:'blocked',error_code:'PROTECTED_MERGE_FINAL_RECEIPT_UNVERIFIED'});
     continue;
    }
    const protectedEvidence=await verifyProtectedParisMerge({
     pr,expectedHeadSha:repair.verification.pullRequest.headSha,gh,
     policyGh:parisPolicyGitHub, // policy credential with Administration: read
    });
    if(!protectedEvidence.accepted){
     await update(repair,{
      status:'blocked',
      error_code:'PROTECTED_PR_ACCEPTANCE_EVIDENCE_REQUIRED',
      verification:{...repair.verification,protectedReviewAcceptance:protectedEvidence},
     });
     continue;
    }
    // Governed deploy identity (Dec 27, 2026): before this repair may
    // advance to 'deploying', claim its ONE deployment in the event
    // log — coordinator only, a passing test-gate result on record,
    // and no earlier claim for this repair ID. A refusal throws its
    // named code into the catch below, which blocks the repair with
    // that code (REPAIR_DEPLOY_ALREADY_CLAIMED /
    // REPAIR_TEST_GATE_REQUIRED). If the event log itself is not yet
    // wired in this environment (REPAIR_EVENT_LOG_UNAVAILABLE), the
    // legacy per-SHA release claim remains the deploy control and the
    // transition proceeds exactly as before — the supervision view
    // labels that state "not yet wired" rather than pretending the
    // per-repair claim happened.
    try{
     await claimRepairDeployment(createSupabaseRepairEventStore(db),{repairId:repair.id,actor:'PARIS',releaseSha:sha});
    }catch(claimError){
     const code=claimError instanceof RepairGovernanceError?claimError.code:'REPAIR_DEPLOY_CLAIM_FAILED';
     if(code!=='REPAIR_EVENT_LOG_UNAVAILABLE')throw Error(code,{cause:claimError});
    }
    await update(repair,{status:'deploying',release_sha:sha,verification:{...repair.verification,protectedReviewAcceptance:protectedEvidence,requestedDeployments:[]}});
   }catch(error){await update(repair,{status:'blocked',error_code:String(error instanceof Error?error.message:error).slice(0,500)});}
   continue;
  }
  if(repair.status==='dispatched'&&!repair.workflow_run_id){
   const expired=await expireUnclaimedRepairDispatch(db,repair);
   if(expired)repair.status=expired==='requeued'?'queued':'blocked';
   continue;
  }
  if(['dispatched','patching','validating'].includes(repair.status)&&repair.workflow_run_id&&!isParisInProcessRunId(repair.workflow_run_id)){
   const run=await gh(`/actions/runs/${repair.workflow_run_id}`);
   await recordFailedRepairWorkflow(db,repair,run);
  }
  if(repair.release_sha&&['deploying','verifying'].includes(repair.status)){
   const targetSha=repair.verification?.releaseReconciliation?.state==='validated-newer-target' ? repair.verification.releaseReconciliation.currentMainSha : repair.release_sha;
   const deployments=repair.verification?.protectedMerge?[...REPAIR_DEPLOYMENTS,STORE_REPAIR_DEPLOYMENT]:REPAIR_DEPLOYMENTS;
   const runs=await gh(`/actions/runs?head_sha=${targetSha}&per_page=100`);
   // Workflow-token merges suppress push events. Only the full exact-main CI
   // and its successful required gate can release the recorded squash SHA.
   const mergeReceipt=repair.verification?.protectedMergeResult;
   const nativeMergeCI=repair.verification?.protectedMergeCiDisposition;
   const priorCIRequest=repair.verification?.mainCIRequest??(nativeMergeCI?.sha===targetSha?nativeMergeCI:undefined)??(
    ['PARIS_MERGE_MAIN_CI_REQUESTED','PARIS_MERGE_MAIN_CI_DISPATCH_FAILED'].includes(mergeReceipt?.reason)&&mergeReceipt?.mergeCommitSha===targetSha
     ?{sha:targetSha,requestedAt:mergeReceipt.at}:undefined);
   const mainCI=await ensureRepairMainCI({repository:REPAIR_REPOSITORY,sha:targetSha,runs:runs.workflow_runs,priorRequest:priorCIRequest,gh,
    observationWindowMs:IN_FLIGHT_REPAIR_TIMEOUT_MINUTES.deploying*60*1000,
    persistIntent:async(intent:any)=>{await update(repair,{verification:{...repair.verification,mainCIRequest:intent}});}});
   if(mainCI.state==='pending')continue;
   if(mainCI.state==='superseded'){
    const releaseReconciliation=await reconcileParisNewerMain({repair,gh,deployments,evidenceToken:releaseEvidenceToken});
    const terminalErrors:Record<string,string>={
     'newer-main-validation-failed':'REPAIR_NEWER_MAIN_VALIDATION_FAILED',
     'newer-main-validation-not-observed':'REPAIR_NEWER_MAIN_VALIDATION_NOT_OBSERVED',
     'release-not-ancestor-of-main':'REPAIR_RELEASE_NOT_ANCESTOR_OF_MAIN'
    };
    const errorCode=terminalErrors[releaseReconciliation.state];
    // Terminal evidence releases the queue but preserves the immutable SHA,
    // attempted dispatches, cumulative history and the successor diagnostic.
    // A NON-terminal reconciliation of an unchanged successor target is a
    // wait, and a wait writes nothing (cycling class root fix, Dec 30,
    // 2026): this write re-stamped checkedAt and updated_at on every
    // monitor tick while the successor observation aged. The observation
    // bound itself is keyed on the preserved observationStartedAt inside
    // the receipt, so skipping the identical rewrite loses no evidence —
    // the first write of a state (or of a new target) still lands, and
    // every terminal state still lands.
    const priorReconciliation=(repair.verification as any)?.releaseReconciliation;
    const reconciliationWaitUnchanged=!errorCode&&repair.status==='verifying'&&
     priorReconciliation?.state===releaseReconciliation.state&&
     priorReconciliation?.currentMainSha===releaseReconciliation.currentMainSha;
    if(!reconciliationWaitUnchanged){
     await update(repair,{
      status:errorCode?'blocked':'verifying',
      ...(errorCode?{error_code:errorCode}:{}),
      verification:{...repair.verification,releaseReconciliation}
     });
    }
    continue;
   }
   // Only exact-main CI with a successful required gate can advance release.
   // Superseded, failed or unknown evidence must never reach deployment or
   // runtime acceptance on the previous immutable target SHA.
   if(!isVerifiedMainCIReceipt(mainCI)){
    await update(repair,{status:'blocked',error_code:mainCI.state==='blocked'
     ?mainCI.reason:mainCI.state==='superseded'?'REPAIR_MAIN_CI_SUPERSEDED':'REPAIR_MAIN_CI_UNVERIFIED'});
    continue;
   }
   const ownership=await resolveParisReleaseOwner({sha:targetSha,runs:runs.workflow_runs,token:releaseEvidenceToken,gh});
   if(ownership.mode==='pending')continue;
   const {controller}=ownership;

   let webDeploymentEvidence:Record<string,unknown>|null=null;
   let nativeInventory;
   let state;
   if(controller){
    const webTargets=deployments.filter(d=>d.workflow!=='deploy-google-course-worker.yml');
    nativeInventory=await readOriginalJobInventory({api:path=>gh('/'+path),runId:controller.id});
    const native=inspectNativeWebJobs({
     sha:targetSha,parentRunId:controller.id,workflows:webTargets.map(d=>d.workflow),inventory:nativeInventory,
    });
    webDeploymentEvidence={parentRunId:native.parentRunId,sha:native.sha,components:native.components,productionJobIds:native.productionJobIds};
    state=native.state==='verified'?'passed':native.state==='failed'||controller.status==='completed'?'failed':'pending';
   }else{
    state=repairDeploymentState(runs.workflow_runs??[],targetSha,deployments);
   }
   if(state==='failed'){await update(repair,{status:'blocked',error_code:'DEPLOYMENT_FAILED_SAVED_WORK_PRESERVED'});continue;}
   if(state!=='passed'){
    if(controller)continue; // Unclaimed same-head runs cannot drive accepted work or timeout.
    const deploymentIntent=repair.verification?.deploymentIntentBySha?.[targetSha];
    const requested=deploymentIntent?.requestedDeployments??(targetSha===repair.release_sha?repair.verification?.requestedDeployments??[]:[]);
    const requestedAt=deploymentIntent?.requestedDeploymentAt??(targetSha===repair.release_sha?repair.verification?.requestedDeploymentAt??{}:{});
    const missing=unobservedRepairDeployment(runs.workflow_runs??[],targetSha,requested,requestedAt,repair.updated_at,Date.now(),deployments);
    if(missing){await update(repair,{status:'blocked',error_code:'REPAIR_DEPLOYMENT_NOT_OBSERVED',verification:{...repair.verification,missingDeployment:missing}});continue;}
    // Exact-main CI and the existing release controller own deployment
    // dispatch for all destinations, including Course Builder. PARIS only
    // observes and reconciles those exact-target receipts.
    continue;
   }
   let courseDeploymentEvidence:Record<string,unknown>;
   if(controller){
    const courseJobs=[...latestOriginalNamedJobs(nativeInventory,controller.id).values()];
    const courseProof=inspectControlledCourseJobs({jobs:courseJobs,total_count:courseJobs.length});
    if(courseProof.state!=='passed'){
     if(['failed','invalid'].includes(courseProof.state)||controller.status==='completed'){
      await update(repair,{status:'blocked',error_code:'REPAIR_COURSE_WORKER_EXACT_DEPLOYMENT_EVIDENCE_REQUIRED'});
     }
     continue;
    }
    courseDeploymentEvidence={...courseProof,approvedSha:targetSha,controllerRunId:controller.id};
   }else{
    const worker=originalCourseWorkerDeploymentRun(runs.workflow_runs??[],targetSha);
    if(!worker||!hasVerifiedCourseDeploymentJobs(await gh(`/actions/runs/${worker.id}/jobs?per_page=100`))){
     await update(repair,{status:'blocked',error_code:'REPAIR_COURSE_WORKER_EXACT_DEPLOYMENT_EVIDENCE_REQUIRED'});
     continue;
    }
    courseDeploymentEvidence={approvedSha:targetSha,legacyRunId:worker.id};
   }
   // Exact immutable runtime identity is required on all three production apps.
   // Keep the immutable release verification receipt while its course runs.
   // A later unrelated deployment must not erase an already verified rollout.
   const origins=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org',...(repair.verification?.protectedMerge?['https://store.elevateforhumanity.org']:[])];
   // Never reuse a prior receipt to certify the current serving revision.
   // Failed/unreachable health probes are negative evidence, not success.
   const runtimeEvidence=await verifyParisRuntimeOrigins({origins,releaseSha:targetSha,protectedMerge:Boolean(repair.verification?.protectedMerge)});
   const verification:any={...repair.verification,tests:'passed',deployments:'passed',
    ciEvidence:{runId:mainCI.runId,sha:targetSha,workflow:'ci.yml',gate:'CI Required Gate',conclusion:'success',verifiedAt:new Date().toISOString()},
    webDeploymentEvidence,courseDeploymentEvidence,exactRuntimeSha:runtimeEvidence.passed,runtimeLastCheckedAt:runtimeEvidence.checkedAt,
    runtimeOrigins:runtimeEvidence.origins,
    runtimeVerifiedAt:runtimeEvidence.passed?runtimeEvidence.checkedAt:null};
   if(!runtimeEvidence.passed){
    // Bounded runtime wait (cycling class root fix, Dec 30, 2026):
    // this branch used to rewrite the row on EVERY monitor tick while
    // the origins did not serve the target SHA — the verification
    // payload carries fresh probe timestamps each pass, and update()
    // stamps a fresh updated_at, so the verifying stall leg (which
    // reads updated_at, and whose settler defers for verifying rows)
    // could never see the wait age. A release stuck behind a jammed
    // promotion cycled forever, re-probing every tick. The wait is
    // now stamped once per (target SHA, failing-origin signature):
    // an unchanged wait inside the limit writes nothing, a changed
    // failure signature is new evidence and re-stamps, and past the
    // limit the wait settles blocked under REPAIR_RUNTIME_NOT_OBSERVED
    // — the same named-settle vocabulary as the deployment and
    // main-CI observation bounds — where the cure pass owns it.
    const failingSignature=runtimeEvidence.origins.filter((o:any)=>!o.verified)
     .map((o:any)=>`${o.origin}:${o.reason}`).sort().join('|');
    const waitDecision=parisBoundedWaitDecision({stamp:(repair.verification as any)?.runtimeWait,
     key:`${targetSha}:${failingSignature}`,now:Date.now(),limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS});
    if(waitDecision.action==='exhaust'){
     await update(repair,{status:'blocked',error_code:'REPAIR_RUNTIME_NOT_OBSERVED',
      verification:{...verification,runtimeWait:{key:waitDecision.key,since:waitDecision.since,exhaustedAt:new Date().toISOString()}}});
    }else if(waitDecision.action==='stamp'){
     await update(repair,{status:'verifying',verification:{...verification,
      runtimeWait:{key:waitDecision.key,since:waitDecision.since}}});
    }
    continue;
   }
   delete verification.runtimeWait;
   // ZORA — independent verification, recorded in parallel (Item 4,
   // 2026-12-07, decoupled by Elizabeth's NO-BOTTLENECK rule,
   // 2026-12-08). Zora re-derives the completion accounting herself
   // from artifacts — the declared goal and the candidate's real
   // compare diff — never from the producer's claims, and her signed
   // verdict is recorded on the repair as a QA signal. She cannot run
   // (no signing secret, no candidate evidence, no complete diff):
   // the reason is recorded and the repair proceeds on its own
   // evidence. She rejects: the verdict is recorded and can flag the
   // repair for rework. Neither case stalls progression or
   // certification — course-execution evidence below is recorded and
   // certification is decided on the independent evidence alone. The
   // agents work all together; none is a dependency of another.
   const zoraSecret=await zoraSigningSecret();
   let zoraRecord:Record<string,unknown>|null=null;
   let zoraUnavailable:string|null=null;
   if(!zoraSecret)zoraUnavailable='ZORA_SIGNING_SECRET_REQUIRED';
   else if(!/^[a-f0-9]{40}$/.test(repair.candidate?.branch?.sha??'')||!/^[a-f0-9]{40}$/.test(repair.candidate?.base_sha??''))zoraUnavailable='ZORA_CANDIDATE_EVIDENCE_REQUIRED';
   else{
    try{
     const comparison=await gh(`/compare/${repair.candidate.base_sha}...${repair.candidate.branch.sha}`);
     if(!Array.isArray(comparison.files)||comparison.files.length>=300)zoraUnavailable='ZORA_CANDIDATE_DIFF_INCOMPLETE';
     else {
      let releaseFiles;
      if(targetSha!==repair.candidate.branch.sha){
       const accepted=await gh(`/compare/${repair.candidate.base_sha}...${targetSha}`);
       if(accepted.merge_base_commit?.sha!==repair.candidate.base_sha||!Array.isArray(accepted.files)||accepted.files.length>=300){
        zoraUnavailable='ZORA_ACCEPTED_RELEASE_DIFF_INCOMPLETE';
       }else releaseFiles=accepted.files;
      }
      if(!zoraUnavailable)zoraRecord=verifyRepairCandidate({repairId:repair.id,goal:repair.goal,
       candidateSha:repair.candidate.branch.sha,baseSha:repair.candidate.base_sha,
       files:comparison.files,releaseFiles,acceptedReleaseSha:targetSha,secret:zoraSecret}) as Record<string,unknown>;
     }
    }catch{zoraUnavailable='ZORA_VERIFICATION_UNAVAILABLE';}
   }
   if(!zoraRecord){
    verification.zoraVerification=null;
    verification.zoraGate={state:'unavailable',reason:zoraUnavailable,checkedAt:new Date().toISOString()};
   }else{
    verification.zoraVerification=zoraRecord;
   }
   // The signed verdict ALSO lands in the compliance ledger (Dec 27,
   // 2026). The team's design names compliance_events as where ZORA's
   // verdicts live — the unified surface's ZORA executor writes
   // 'zora.verdict_signed' rows there — but this repair path, the only
   // path that actually produces her verdicts, never wrote one, so the
   // ledger sat at zero while verdicts accumulated on repair rows and
   // no repair could ever show a compliance stage. Recorded once per
   // verdict signature: the monitor's later passes over the same
   // evidence see the stamp and skip. NO-BOTTLENECK (Dec 8, 2026): a
   // ledger failure never gates the repair — it is stamped on the
   // verification record and certification proceeds on the independent
   // evidence alone, exactly like an unavailable ZORA above.
   if(zoraRecord&&verification.zoraLedger?.signature!==zoraRecord.signature){
    try{
     const {recordComplianceEvent}=await import('@/lib/ai/compliance-ledger');
     const ledgerEvent=await recordComplianceEvent(db,{agentType:'ZORA',action:'zora.verdict_signed',
      verdict:String(zoraRecord.verdict??''),signature:String(zoraRecord.signature??''),
      details:{tool:'zora.verification',repairId:repair.id,
       candidateSha:repair.candidate?.branch?.sha??null,baseSha:repair.candidate?.base_sha??null,
       acceptedReleaseSha:targetSha,
       reasons:Array.isArray(zoraRecord.reasons)?zoraRecord.reasons:[]}});
     verification.zoraLedger={recorded:true,eventId:ledgerEvent.id,signature:zoraRecord.signature,at:new Date().toISOString()};
    }catch(ledgerError){
     verification.zoraLedger={recorded:false,signature:zoraRecord.signature,
      error:String((ledgerError as Error)?.message??ledgerError).slice(0,200),at:new Date().toISOString()};
    }
   }
   if(repair.source_job_id){
    const {data:source,error:sourceError}=await db.from('ultimate_build_jobs').select('*').eq('id',repair.source_job_id).single();
    if(sourceError)throw sourceError;
    const {data:build,error:buildError}=await db.from('ultimate_course_builds').select('id,course_id,status,profile').eq('id',source.build_id).single();
    if(buildError)throw buildError;
    const alreadyResumed=source.payload?.codeRepairId===repair.id && source.payload?.codeRepairSha===targetSha;
    if(!verification.resumedJobId && (source.status==='failed'||alreadyResumed) && source.monitor?.enabled && !['published','archived'].includes(build.status) && build?.profile?.ownerPaused!==true && !/owner|pause/i.test(source.monitor?.reason??'')){
     // enqueue() preserves the failed lesson cursor and reuses any active job.
     // Persist correlation before dispatch so retries cannot launch a second job.
     const {resumeRepairedJob}=await import('@/lib/ultimate-course-builder/worker/resume-repaired-job.mjs');
     const resumed=await resumeRepairedJob({db,source,repair:{...repair,verification},deploymentTargetSha:targetSha});
     if(resumed?.payload?.codeRepairId===repair.id && resumed?.payload?.codeRepairSha===targetSha){
      verification.resumedJobId=resumed.id;
      await update(repair,{status:'verifying',verification});
      const {requestCourseWorker}=await import('@/lib/gcp/course-worker-launch');await requestCourseWorker();
     }
    }
    let resumed=null;
    if(verification.resumedJobId){
     const result=await db.from('ultimate_build_jobs').select('id,build_id,status,payload,execution_generation').eq('id',verification.resumedJobId).single();
     if(result.error)throw result.error;resumed=result.data;
    }
    const outcome=await readCourseOutcome(db,repair,targetSha,resumed,build);
    verification.courseExecution=outcome;
    verification.symptom=outcome.reason;
    if(outcome.state==='passed'){
     delete verification.courseWait;
     await certifyVerifiedRepair(repair,verification,targetSha);
    }else if(outcome.state==='failed'){
     delete verification.courseWait;
     await update(repair,{status:'blocked',error_code:'COURSE_REPAIR_EXECUTION_FAILED',verification});
    }else{
     // Bounded course-execution wait (cycling class root fix, Dec 30,
     // 2026): the pending outcome is a pure {state, reason} pair —
     // byte-identical on every tick while the resumed job works — yet
     // this branch rewrote the row (and its updated_at) on every tick,
     // the same self-refreshing wait as the runtime branch above. An
     // unchanged pending outcome inside the limit writes nothing; the
     // wait is stamped once per (target SHA, outcome reason), and past
     // the limit it settles blocked under
     // COURSE_REPAIR_EXECUTION_NOT_OBSERVED.
     // Settling the repair never touches the course job itself: its
     // own record stands, and the cure pass re-drives the repair row.
     // One payload must never be swallowed by the skip: a ZORA ledger
     // stamp recorded THIS tick (the signature guard above re-records
     // the compliance event whenever the row lacks the stamp, so
     // losing the stamp would duplicate the ledger row next tick).
     const priorOutcome=(repair.verification as any)?.courseExecution;
     const outcomeUnchanged=priorOutcome?.state===outcome.state&&priorOutcome?.reason===outcome.reason;
     const ledgerRecordedThisTick=Boolean(zoraRecord)&&
      (repair.verification as any)?.zoraLedger?.signature!==(zoraRecord as any)?.signature;
     const waitDecision=parisBoundedWaitDecision({stamp:(repair.verification as any)?.courseWait,
      key:`${targetSha}:${outcome.reason}`,now:Date.now(),limitMs:VERIFYING_COURSE_WAIT_LIMIT_MS});
     if(waitDecision.action==='exhaust'){
      await update(repair,{status:'blocked',error_code:'COURSE_REPAIR_EXECUTION_NOT_OBSERVED',
       verification:{...verification,courseWait:{key:waitDecision.key,since:waitDecision.since,exhaustedAt:new Date().toISOString()}}});
     }else if(waitDecision.action==='stamp'||!outcomeUnchanged||ledgerRecordedThisTick){
      await update(repair,{status:'verifying',verification:{...verification,
       courseWait:{key:waitDecision.key,since:waitDecision.since}}});
     }
    }
   }else{
    await certifyVerifiedRepair(repair,{...verification,symptom:'Independent regression tests and exact production runtime verified.'},targetSha);
   }
  }
 }
 const base=await gh('/git/ref/heads/main');const sha=String(base.object?.sha??'');
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error('PARIS_CURRENT_MAIN_SHA_UNVERIFIED');
 // A busy repository can exceed GitHub's first 100 workflow runs within
 // minutes. Inspect a bounded run history so failures on the exact current
 // main commit are not starved by unrelated PR and scheduled checks.
 const releaseRuns: any[] = [];
 for(let page=1;page<=5;page++){
  const batch=await gh('/actions/runs?branch=main&per_page=100&page='+page);
  const rows=batch.workflow_runs;
  if(!Array.isArray(rows))throw Error('PARIS_WORKFLOW_RUN_INVENTORY_INVALID');
  releaseRuns.push(...rows);
  if(rows.length<100)break;
 }
 const releaseOwner=await resolveParisReleaseOwner({sha,runs:releaseRuns,token:releaseEvidenceToken,gh});
 const original=releaseOwner.controller;
 const incidentInventory=original?[...releaseRuns.filter(run=>run.id!==original.id),original]:releaseRuns;
 if(releaseOwner.mode==='pending'){
  // Persist only authenticated diagnostic evidence. These are blocked incident
  // observations, never dispatch candidates; preserve prior failure records.
  for(const candidate of unclaimedReleaseFailureObservations(incidentInventory,sha)){
   let exact;
   try{exact=await gh('/actions/runs/'+candidate.id);}
   catch{continue;} // Do not lose other independently readable incidents.
   if(!authenticateUnclaimedReleaseObservation(candidate,exact,sha))continue;
   const observation={sha,runId:exact.id,runAttempt:exact.run_attempt,path:exact.path,conclusion:exact.conclusion,verified:false};
   // Owner cure (Dec 23, 2026): an observation is an evidence record,
   // never waiting work. The ledger insert guard admits only 'queued'
   // rows, so the observation enters as queued and is settled as a
   // terminal 'failed' record in this same pass — it never rests in a
   // blocked or queued state.
   const retained=await db.from('paris_code_repairs').upsert({
    actor_id:policy.actor_id,goal:'Resolve protected release ownership before acting on the observed failure.',
    fingerprint:`release-owner-observation:${sha}:${exact.id}:${exact.run_attempt}`,
    status:'queued',error_code:'ORIGINAL_RELEASE_OWNER_UNVERIFIED',
    verification:{unclaimedReleaseObservation:observation},
   },{onConflict:'fingerprint',ignoreDuplicates:true})
    .select('id,ledger_revision,attempt_count,verification');
   if(retained.error)throw retained.error;
   const inserted=Array.isArray(retained.data)?retained.data[0]:retained.data;
   if(inserted?.id){
    await failRepairTerminal(
     {id:inserted.id,status:'queued',ledger_revision:inserted.ledger_revision??0,
      attempt_count:inserted.attempt_count??0,verification:inserted.verification??{unclaimedReleaseObservation:observation}},
     {errorCode:'ORIGINAL_RELEASE_OWNER_UNVERIFIED',
      reason:'Unclaimed release failure observed while protected release ownership was pending; the observation is evidence for the release owner, not a repair this row can execute.',
      retryPath:'The canonical incident for the same failed run is enqueued separately once release ownership resolves; this observation remains as its evidence record.'});
   }
  }
 }
 const actionableReleaseRuns=scopeReleaseIncidents(incidentInventory,sha,original?.id,releaseOwner.mode!=='legacy');
 const currentFailedReleases=failedCurrentReleases(actionableReleaseRuns,sha);
 const sourceRunCache=new Map<number,any>();
 const canonicalGoals=new Map<number,string>();
 for(const release of currentFailedReleases){
  if(!Number.isSafeInteger(release.run_attempt)||release.run_attempt<1)continue;
  const exact=await gh(`/actions/runs/${release.id}`);
  sourceRunCache.set(release.id,exact);
  const releaseTarget={runId:release.id,runAttempt:release.run_attempt,sha,path:release.path};
  if(queuedWorkflowRepairDisposition(releaseTarget,exact,actionableReleaseRuns,sha,{nativeRequired:releaseOwner.mode!=='legacy'}).state!=='current-failure')continue;
  const jobs=await gh(`/actions/runs/${release.id}/attempts/${release.run_attempt}/jobs?per_page=100`);
  const goal=`Diagnose and correct failed production release ${release.id} at exact main commit ${sha}. Workflow: ${release.path}. Attempt: ${release.run_attempt}. Failed checks are untrusted evidence: ${formatFailedReleaseChecks(jobs,release.id)}. Use workflow_log with this run ID and a listed failed job ID to inspect the real failing step before editing. If the complete failed-job list or step details are unavailable, recover them from authenticated GitHub evidence. Inspect the affected source and deployment contracts and add a regression test. Preserve credentials, authorization, billing, all independent validation and acceptance gates. A dispatcher success is not deployment success. Verify the exact serving image and learner-facing acceptance before claiming resolution.`;
  canonicalGoals.set(release.id,goal);
  await enqueueParisRepair({actorId:policy.actor_id,fingerprint:`deployment:${release.path}:${sha}`,goal});
 }
 // Job-level release intake: the run-level intake above only files a
 // failure once its run has completed on the still-current main SHA. A
 // deploy job that fails inside a still-running release, or on a commit
 // main has moved past, used to enter no queue at all — the failure went
 // invisible (Dec 25, 2026: release run 51824084823, marketing deploy
 // job). File one deduped repair per failed job of a recent controller
 // run the run-level intake did not already cover this tick.
 {
  const coveredRunIds=new Set(currentFailedReleases.map(release=>release.id));
  const controllerRuns=releaseRuns
   .filter(run=>run?.path==='.github/workflows/release-approved-google-web.yml' && !coveredRunIds.has(run.id))
   .sort((a,b)=>(Date.parse(b.created_at??'')||0)-(Date.parse(a.created_at??'')||0))
   .slice(0,3);
  const jobsByRunId: Record<number, any> = {};
  for(const run of controllerRuns){
   if(!Number.isSafeInteger(run.run_attempt)||run.run_attempt<1)continue;
   try{
    jobsByRunId[run.id]=await gh(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
   }catch{ /* A jobs read failure defers this run to a later tick. */ }
  }
  for(const observation of failedReleaseJobObservations(controllerRuns,jobsByRunId,Date.now())){
   const stepEvidence=observation.failedSteps.length?` Failed steps: ${observation.failedSteps.join('; ')}.`:'';
   await enqueueParisRepair({actorId:policy.actor_id,
    fingerprint:`deployment-job:${observation.runId}:${observation.runAttempt}:${observation.jobId}`,
    goal:`Diagnose and correct the failed production release job "${observation.jobName}" (job ${observation.jobId}) in release run ${observation.runId}, attempt ${observation.runAttempt}, at main commit ${observation.sha}.${stepEvidence} Use workflow_log with this run ID and the failed job ID to inspect the real failing step before editing. The failure may live in deployment scripts, config or binding contracts, or live infrastructure expectations recorded in the repo; inspect the affected source and contracts and add a regression test where the defect is in code. If the root cause is live infrastructure state that no repo change can correct, stop blocked with the exact named cause instead of guessing. Preserve credentials, authorization, billing, all independent validation and acceptance gates. A dispatcher success is not deployment success. Verify the exact serving image and learner-facing acceptance before claiming resolution.`});
  }
 }
 // Read-only bounded sweep of ALL unresolved failures, not only the five
 // newest failures within the past 24 hours. The previous filter permanently
 // starved older jobs even when their exact defect remained repairable.
 // Rotate a stable 20-record page each monitor interval; never requeue here.
 const failedPageSize=20;
 const failedCount=await db.from('ultimate_build_jobs').select('id',{head:true,count:'exact'})
  .eq('status','failed').eq('monitor->>enabled','true');
 if(failedCount.error)throw failedCount.error;
 const failedPages=Math.max(1,Math.ceil((failedCount.count??0)/failedPageSize));
 const failedPage=Math.floor(Date.now()/600000)%failedPages;
 const failedJobs=await db.from('ultimate_build_jobs')
  .select('id,build_id,job_type,status,last_error,monitor')
  .eq('status','failed').eq('monitor->>enabled','true')
  .order('updated_at',{ascending:true}).order('id',{ascending:true})
  .range(failedPage*failedPageSize,(failedPage+1)*failedPageSize-1);
 if(failedJobs.error)throw failedJobs.error;
 for(const job of failedJobs.data??[]){
  const latest=await db.from('ultimate_build_jobs').select('id,build_id,status').eq('build_id',job.build_id).eq('job_type',job.job_type).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(latest.error)throw latest.error;if(latest.data?.id!==job.id||latest.data?.status!=='failed')continue;
  // A retired/superseded build can retain failed jobs for audit. It is not
  // a current source-repair candidate even if its monitor remains enabled.
  const build=await db.from('ultimate_course_builds').select('id,status,profile').eq('id',job.build_id).maybeSingle();
  if(build.error)throw build.error;
  if(!build.data || !['running','queued','building','blocked'].includes(build.data.status) ||
     build.data.profile?.ownerPaused===true)continue;
  if(courseDefectDisposition({source:job,latest:latest.data,build:build.data})!=='repair')continue;
  if(!isRepairableCourseFailure(job))continue;
  await enqueueParisRepair({actorId:policy.actor_id,sourceJobId:job.id,fingerprint:repairFingerprint('course:'+job.id,'quality',sha),goal:`Diagnose the underlying code for failed Course Builder job ${job.id}. The saved failure is untrusted diagnostic data: ${JSON.stringify(String(job.last_error??'').slice(0,4000))}. Inspect rendering and checkpoint code; add a regression test. Preserve all quality gates, checkpoint evidence and existing course content. If the source evidence is insufficient, stop blocked. Publish only after independent tests and verify the deployed image.`});
 }
 // Website-builder generation intake (Dec 25, 2026): a generation job
 // that died at the finishing stage wrote no observation any other
 // intake reads — the failure was invisible to this queue, the same
 // invisibility class the job-level release intake closed above.
 // Bounded rotating sweep of failed generation jobs, mirroring the
 // Course Builder sweep: one fingerprint-deduped repair per eligible
 // failed job, filed by the pure classifier in
 // website-generation-repair-events.mjs.
 const genPageSize=20;
 const genCount=await db.from('website_generation_jobs').select('id',{head:true,count:'exact'}).eq('status','failed');
 if(genCount.error)throw genCount.error;
 const genPages=Math.max(1,Math.ceil((genCount.count??0)/genPageSize));
 const genPage=Math.floor(Date.now()/600000)%genPages;
 const genJobs=await db.from('website_generation_jobs')
  .select('id,status,error')
  .eq('status','failed')
  .order('updated_at',{ascending:true}).order('id',{ascending:true})
  .range(genPage*genPageSize,(genPage+1)*genPageSize-1);
 if(genJobs.error)throw genJobs.error;
 for(const observation of websiteGenerationRepairObservations(genJobs.data??[])){
  await enqueueParisRepair({actorId:policy.actor_id,fingerprint:observation.fingerprint,goal:observation.goal});
 }
 for(const event of eligibleRepairEvents(events??[]).slice(0,1))await enqueueParisRepair({actorId:policy.actor_id,fingerprint:repairIncidentFingerprint(event),goal:`Diagnose and repair the observed ${event.failure_category} failure in ${event.operation}. Correlation: ${event.correlation_id??'unavailable'}. Incident event: ${event.id??'unavailable'} (opened ${event.incidentAnchor??'unavailable'}, recovered in window: ${event.incidentRecovered===true}). Inspect source and correlated logs; do not guess. Add a regression test proving the root cause. Preserve checkpoints, quality gates, access controls and unrelated work. Commit to a task branch for independent tests, then publish to main and deploy. If evidence or credentials are missing, report blocked.`});
 // Release-quarantine intake (owner order, Dec 30, 2026 — the
 // receiving end of the release director's repair directives; see
 // release-quarantine-intake.mjs for the full diagnosis). One
 // fingerprint-deduped repair per standing register entry,
 // designated priority so the platform's own release-line breakage
 // is claimed ahead of the FIFO queue. A register read failure
 // defers the intake to the next tick; it never blocks the tick.
 try{
  const registerFile=await gh('/contents/scripts/gcp/release-quarantine.json?ref=main');
  const registerText=typeof registerFile?.content==='string'
   ?Buffer.from(registerFile.content.replace(/\s/g,''),'base64').toString('utf8'):null;
  const registerEntries=parseReleaseQuarantineRegistry(registerText);
  if(registerEntries)for(const plan of planReleaseQuarantineIntake(registerEntries)){
   const receipt=await enqueueParisRepair({actorId:policy.actor_id,fingerprint:plan.fingerprint,goal:plan.goal});
   if(receipt?.id){
    // Raise the row into the priority group while it still waits:
    // guarded to a queued, not-yet-priority row, so a row the claim
    // already took is never mutated under its worker.
    const raised=await db.from('paris_code_repairs').update({priority:true,priority_designation:plan.priorityDesignation,updated_at:new Date().toISOString()})
     .eq('id',receipt.id).eq('status','queued').eq('priority',false).select('id');
    if(raised.error)console.warn('PARIS_RELEASE_QUARANTINE_PRIORITY_RAISE_FAILED',{id:receipt.id});
   }
  }
 }catch{console.warn('PARIS_RELEASE_QUARANTINE_INTAKE_UNAVAILABLE');}
 // Reconcile monitoring incidents without granting new repair authority.
 // The existing approval handoff remains the sole incident dispatch path.
 // An incident read failure must not prevent unrelated repair progression.
 try {
  const incidentOutcomes=await dispatchMonitoringIncidents(db,{enqueue:enqueueParisRepair,certifiedSha:(repair:any)=>certifiedRepairSha(repair),actorId:policy.actor_id});
  if(incidentOutcomes.some(outcome=>outcome.outcome==='error')) console.warn('PARIS_INCIDENT_RECONCILIATION_PARTIAL_FAILURE');
 } catch {
  console.warn('PARIS_INCIDENT_RECONCILIATION_UNAVAILABLE');
 }
 // Record new incidents even while other repairs are validating (above).
 // Bounded parallelism (Dec 24, 2026): the queue scan below stands down
 // only when the house is actually full — the count is taken from the
 // stall pass's own inventory, whose local status mutations (stall
 // recoveries requeued, escalations blocked) already reflect this
 // tick's dispositions. Publication stays serialized by the
 // protected-merge claim, not by holding the whole queue.
 const activeNow=(active.data??[]).filter(r=>PARIS_ACTIVE_REPAIR_STATUSES.includes(r.status)).length;
 if(activeNow>=maxConcurrentParisRepairs())return {enabled:true,dispatched:0,active:true,atCapacity:true,activeCount:activeNow,reason:PARIS_REPAIR_AT_CAPACITY,deferredStallEvidence};
 // Owner-authorized automatic repairs have no daily quota. The active-repair
 // guard above still serializes releases through independent validation.
 // Do not let an ineligible oldest repair starve a later eligible incident.
 // Inspect a bounded page; disposition decisions preserve source evidence.
 // An ineligible source is a state/eligibility decision, never missing owner authorization.
 // Do not replay completed, queued, paused, published or superseded jobs to clear the queue.
 // Signed monitor only. Stage at most one untouched checkpoint. Never
 // displace existing queued work. (Owner cure, Dec 23, 2026: the former
 // serving-build gate around this block was a rollout gate that parked
 // backlog work until a fixed planner build served; it is removed. The
 // real safety is unchanged and stays: checkpoint revalidation inside
 // applyBlockedRepairDispositions, and the queued-work serialization
 // below.)
 {
  if(!await queuedWorkExists(db)){
   const eligible=(blocked.data??[]).filter(r=>r.actor_id===policy.actor_id&&backlogRetryCheckpoint(r)&&
    backlogReleaseIsCurrent(r,canonicalGoals));
   // Rotate branch checks so missing refs cannot starve later rows.
   const offset=Math.floor(Date.now()/600000)%Math.max(1,eligible.length);
   for(const repair of eligible.slice(offset).concat(eligible.slice(0,offset)).slice(0,3)){
    const now=new Date().toISOString();
    const result=await applyBlockedRepairDispositions(db,[repair],{
     now,authorization:automaticBacklogDispositionAuthorization({actor:policy.actor_id,now}),
     verifyCheckpoint:async(checkpoint:{branch:string;headSha:string})=>{
      const ref=await gh('/git/ref/heads/'+encodeURIComponent(checkpoint.branch)).catch(()=>null);
      return ref?.object?.sha===checkpoint.headSha;
     },
    });
    if(result.requeueError)return {enabled:true,dispatched:0,active:true,reason:result.requeueError};
    for(const failure of result.recordErrors){
     if(failure.outcome!=='stale'&&failure.outcome!=='invalid')throw Error('PARIS_BACKLOG_WRITE_UNCERTAIN');
     console.warn('PARIS_BACKLOG_ROW_DEFERRED',{id:failure.id,error:failure.error});
    }
    if(result.requeued||result.queueOccupied)break;
   }
  }
 }
 const queued=await db.from('paris_code_repairs').select('id,ledger_revision,status,attempt_count,source_job_id,attempt_history,workflow_run_id,candidate,goal,verification,fingerprint,release_sha,dispatched_at,error_code,priority,created_at')
  .eq('status','queued').order('created_at',{ascending:true}).limit(1000);
 if(queued.data?.length===1000)throw Error('PARIS_QUEUED_REPAIR_SCAN_LIMIT');
 if(queued.error)throw queued.error;
 let pending: {id:string;ledger_revision:number;attempt_count:number;source_job_id:string|null;attempt_history:unknown;workflow_run_id:number|null;candidate:unknown}|null=null;
 // Claim rounds (Dec 30, 2026): the scan collects EVERY claimable
 // candidate, not only the first, so one tick can fill every free
 // slot up to the concurrency cap instead of claiming a single
 // repair per tick and leaving the other slots for later ticks.
 const pendingCandidates: NonNullable<typeof pending>[]=[];
 const collectPending=(candidate: NonNullable<typeof pending>)=>{
  pendingCandidates.push(candidate);
  if(candidate.source_job_id)activeSourceIds.add(candidate.source_job_id);
 };
 const queueScan={scanned:0,attemptBudgetExhausted:0,replayForbidden:0,workflowEvidenceRejected:0,courseEvidenceRejected:0,targetOccupied:0};
 // Targets already under repair, from the stall pass's inventory (its
 // local status mutations reflect this tick's dispositions): a queued
 // generation of an active repair's source job waits — the per-source
 // unique index is the database backstop, this is the scan declining
 // to walk into it.
 const activeSourceIds=new Set((active.data??[]).filter(r=>PARIS_ACTIVE_REPAIR_STATUSES.includes(r.status)&&r.source_job_id!=null).map(r=>r.source_job_id));
 let awaitingCurrentWorkflowEvidence=0;
 for(const candidate of dispatchOrder(queued.data??[])){
  queueScan.scanned++;
  // The production CHECK constraint was reconciled by the reviewed
  // paris_bounded_context_retry_contract migration. The policy below is the
  // sole application preflight; Postgres enforces the identical bound.
  // A missing deployment environment toggle must not starve an authorized
  // source-free bounded recovery while the underlying DB is already ready.
  // Never reset or increment attempts outside the atomic claim below.
  if(!canDispatchParisRepairAttempt(candidate)){
   const replayForbidden=candidate.release_sha!=null||candidate.verification?.reconciliation?.replay===false;
   // Owner cure (Dec 23, 2026): a claim-inadmissible row is a terminal
   // failure record, never a blocked resting state. No claim, attempt
   // reset, or worker restart — the row settles as 'failed' with its
   // reason and retry path recorded.
   const failed=await failRepairTerminal(candidate,{
    errorCode:replayForbidden?'PARIS_REPAIR_REPLAY_FORBIDDEN':'PARIS_REPAIR_ATTEMPT_COUNT_INVALID',
    reason:replayForbidden
     ? 'The repair already produced an immutable release or its reconciliation forbids replay; this row can never be claimed again.'
     : 'The row carries a malformed attempt count, so no claim is admissible from it. (Attempt counts no longer cap claims — owner directive, Dec 26, 2026.)',
    retryPath:'A recurrence of the underlying failure enqueues a fresh repair generation.'});
   if(!failed)throw Error('PARIS_REPAIR_DISPOSITION_LOST_CAS');
   if(replayForbidden)queueScan.replayForbidden++;else queueScan.attemptBudgetExhausted++;
   continue;
  }
  if(candidate.source_job_id&&activeSourceIds.has(candidate.source_job_id)){
   // No two active repairs on the same target: the row stays queued,
   // untouched, and the scan moves on to later eligible work.
   queueScan.targetOccupied++;
   continue;
  }
  if(!candidate.source_job_id){
   const target=queuedWorkflowRepairTarget(candidate.goal);
   if(!target&&(candidate.fingerprint?.startsWith('deployment:')||candidate.goal?.startsWith('Diagnose and correct failed production release '))){
    // Owner cure (Dec 23, 2026): invalid source evidence is a terminal
    // failure record, never a blocked resting state.
    const failed=await failRepairTerminal(candidate,{
     errorCode:'SOURCE_WORKFLOW_EVIDENCE_INVALID',
     reason:'The repair names no readable workflow run for its source failure; there is no defect evidence this row can be executed against.',
     retryPath:'A recurrence of the source failure enqueues a fresh repair generation carrying the failed run\u2019s identity.',
     verificationPatch:{queuedWorkflowEvidence:{state:'invalid-source',currentMainSha:sha,verified:false}}});
    if(!failed)throw Error('PARIS_REPAIR_DISPOSITION_LOST_CAS');
    queueScan.workflowEvidenceRejected++;
    continue;
   }
   if(target){
    if(!sourceRunCache.has(target.runId)){
     try{sourceRunCache.set(target.runId,await gh(`/actions/runs/${target.runId}`));}
     catch(error){if(error instanceof Error&&error.message==='PARIS_GITHUB_HTTP_404')sourceRunCache.set(target.runId,null);else throw error;}
    }
    const disposition=queuedWorkflowRepairDisposition(target,sourceRunCache.get(target.runId),actionableReleaseRuns,sha,
     {nativeRequired:releaseOwner.mode!=='legacy'});
    if(disposition.state==='awaiting-current-execution'){awaitingCurrentWorkflowEvidence++;continue;}
    if(disposition.state==='superseded-current-source'&&target.sha===sha&&'currentRunId' in disposition&&
       Number.isSafeInteger(disposition.currentRunId)){
     const canonicalGoal=canonicalGoals.get(disposition.currentRunId);
     const correction=canonicalGoal?queuedWorkflowRepairRebind(candidate,sourceRunCache.get(disposition.currentRunId),canonicalGoal):null;
     if(correction){
      const rebound=await db.from('paris_code_repairs').update({transition_guard:executionGuard(candidate),...correction,updated_at:new Date().toISOString()})
       .eq('id',candidate.id).eq('ledger_revision',candidate.ledger_revision).eq('status','queued').eq('attempt_count',0)
       .select('id,ledger_revision').maybeSingle();
      if(rebound.error)throw rebound.error;
      if(!rebound.data){awaitingCurrentWorkflowEvidence++;continue;}
      collectPending({...candidate,ledger_revision:rebound.data.ledger_revision});continue;
     }
     // A listing/direct-read disagreement must not turn the original row into
     // a permanent block before the provider has settled on the real attempt.
     if(!canonicalGoal){awaitingCurrentWorkflowEvidence++;continue;}
    }
    if(disposition.state!=='current-failure'){
     const supersessionAction=queuedWorkflowSupersessionAction(disposition);
     if(supersessionAction==='fail'){
      // 'invalid-source' only: the row names no readable workflow run
      // at all — a malformed record, not supersession. It keeps the
      // Dec 23, 2026 terminal disposition.
      const failed=await failRepairTerminal(candidate,{
       errorCode:'SOURCE_WORKFLOW_EVIDENCE_INVALID',
       reason:'The repair names no readable workflow run for its source failure; there is no defect evidence this row can be executed against.',
       retryPath:'A recurrence of the source failure enqueues a fresh repair generation carrying the failed run\u2019s identity.',
       verificationPatch:{queuedWorkflowEvidence:disposition}});
      if(!failed)throw Error('PARIS_REPAIR_DISPOSITION_LOST_CAS');
      queueScan.workflowEvidenceRejected++;
      continue;
     }
     // SUPERSESSION IMMUNITY (owner order, Jan 1, 2027: "Make sure
     // that they never supersede repair — never superseded"). Before
     // this law, every superseded disposition was written off here as
     // a terminal failure, SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_
     // VERIFIED — 241 rows, the largest failure family in the ledger.
     // Supersession of a workflow run is a release-train event, never
     // a repair verdict: the repair STAYS QUEUED, its verification
     // state is re-derived from the current release record and
     // recorded on the row (including, on current success, that the
     // defect is not present on the current release), and the scan
     // re-evaluates it next pass — reattaching through the rebind
     // above when a current failure exists, exactly as the Dec 23,
     // 2026 course-repair cure keeps waiting rows queued with their
     // disposition recorded. The write happens only when the recorded
     // evidence changes, so a stable hold costs no churn. (The
     // execution guard admits no queued -> verified write, so a
     // superseded row is never dressed up as a verified repair
     // either; its re-derived state lives in queuedWorkflowEvidence.)
     const evidence={...disposition,currentMainSha:sha,
      defectPresentOnCurrentRelease:disposition.state==='superseded-current-success'?false:null,
      currentRunId:('currentRunId' in disposition&&Number.isSafeInteger((disposition as any).currentRunId))?(disposition as any).currentRunId as number:null,
      at:new Date().toISOString()};
     const priorEvidence=(candidate.verification as any)?.queuedWorkflowEvidence;
     if(priorEvidence?.state!==evidence.state||priorEvidence?.currentRunId!==evidence.currentRunId||priorEvidence?.currentMainSha!==sha){
      const retained=await db.from('paris_code_repairs').update({transition_guard:executionGuard(candidate),
       status:'queued',error_code:'SOURCE_WORKFLOW_SUPERSEDED_HELD',
       verification:{...((candidate.verification??{}) as Record<string,unknown>),queuedWorkflowEvidence:evidence},
       updated_at:new Date().toISOString(),
      }).eq('id',candidate.id).eq('ledger_revision',candidate.ledger_revision).eq('status','queued').eq('attempt_count',candidate.attempt_count).select('id').maybeSingle();
      if(retained.error)throw retained.error;
      if(!retained.data?.id)throw Error('PARIS_REPAIR_DISPOSITION_LOST_CAS');
     }
     queueScan.workflowEvidenceRejected++;
     continue;
    }
   }
   collectPending(candidate);continue;
  }
  const source=await db.from('ultimate_build_jobs').select('id,build_id,job_type,status,last_error').eq('id',candidate.source_job_id).single();
  if(source.error)throw source.error;
  const latest=await db.from('ultimate_build_jobs').select('id,build_id,status').eq('build_id',source.data.build_id).eq('job_type',source.data.job_type).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(latest.error)throw latest.error;
  const build=await db.from('ultimate_course_builds').select('id,status,profile,findings').eq('id',source.data.build_id).single();
  if(build.error)throw build.error;
  // Gate-bypass closure (Dec 29, 2026): the dependency test reads the
  // repair's OWN recorded diagnostic (its goal carries the original
  // failure verbatim) as well as the source job's current last_error.
  // Reading only the job's mutable field let supersession un-hold a
  // held repair: once the job's last_error was overwritten with
  // ULTIMATE_AUTOPILOT_SUCCESSOR_REQUIRED, the 32 source-revision rows
  // fell through to courseDefectDisposition — whose failed-latest rule
  // never examines the error text — and were claimed again.
  const disposition=(isCourseDependencyFailure(source.data.last_error)||isCourseDependencyFailure(candidate.goal))?'dependency':courseDefectDisposition({source:source.data,latest:latest.data,build:build.data});
  if(disposition==='repair'){collectPending(candidate);continue;}
  // Owner cure (Dec 23, 2026): a course repair whose source is not in a
  // repairable state is genuinely waiting on its source — it STAYS
  // QUEUED with the disposition and the named input recorded on the
  // row, and the scan re-evaluates it on the next pass. It is never
  // parked in a blocked state. The write happens only when the
  // recorded disposition changes, so a stable wait costs no churn.
  const courseErrorCode=disposition==='dependency'?'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED':
   disposition==='acceptance_pending'?'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING':
   disposition==='evidence_required'?'SOURCE_DEFECT_EVIDENCE_REQUIRED':
   'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE';
  const courseInputNeeded=disposition==='dependency'
   ? 'The source job\u2019s dependency evidence: its recorded failure is a dependency failure, not a code defect this repair can patch.'
   : disposition==='acceptance_pending'
   ? 'Source acceptance: the source worker completed and its acceptance is pending.'
   : disposition==='evidence_required'
   ? 'Defect evidence from the source job sufficient to localize the code defect.'
   : 'A source state in which the defect is repairable: the build is paused, superseded, published or otherwise not currently repairable.';
  const priorDisposition=(candidate.verification as any)?.queuedDisposition;
  if(priorDisposition?.state!==disposition||priorDisposition?.errorCode!==courseErrorCode){
   const retained=await db.from('paris_code_repairs').update({transition_guard:executionGuard(candidate),
    status:'queued',error_code:courseErrorCode,
    verification:{...((candidate.verification??{}) as Record<string,unknown>),
     queuedDisposition:{state:disposition,errorCode:courseErrorCode,inputNeeded:courseInputNeeded,at:new Date().toISOString()}},
    updated_at:new Date().toISOString(),
   }).eq('id',candidate.id).eq('ledger_revision',candidate.ledger_revision).eq('status','queued').eq('attempt_count',candidate.attempt_count).select('id').maybeSingle();
   if(retained.error)throw retained.error;
   if(!retained.data?.id)throw Error('PARIS_REPAIR_DISPOSITION_LOST_CAS');
  }
  // Machinery-gap loop (owner doctrine, Dec 24, 2026): a dependency
  // disposition whose source error is a machinery refusal — the
  // source-reconciliation planner rejecting a revision shape — is not
  // only this repair's wait; it is a wall holding every repair behind
  // the same gate. File it as a machinery gap so the missing machinery
  // itself becomes a build item. recordMachineryGap classifies first:
  // a dependency error that is not a machinery wall files nothing.
  // The filing must never strand the tick.
  if(disposition==='dependency'){
   try{
    const {recordMachineryGap}=await import('@/lib/ai/paris/machinery-gaps');
    await recordMachineryGap(db,{component:'planDraftSourceReconciliation',code:String(source.data.last_error??''),blockedWork:[{kind:'repair',id:candidate.id}]});
   }catch{/* the gap loop is a safety net, never a tick dependency */}
  }
  queueScan.courseEvidenceRejected++;
 }
 if(pendingCandidates.length===0)return {enabled:true,dispatched:0,reason:awaitingCurrentWorkflowEvidence?'CURRENT_WORKFLOW_EVIDENCE_PENDING':'NO_ELIGIBLE_REPAIR_IN_SCANNED_QUEUE',awaitingCurrentWorkflowEvidence,queueScan};
 pending=pendingCandidates[0];
 // OpenHands has been removed: every repair — new, planner checkpoint or
 // historical OpenHands checkpoint — is admitted on the owned internal
 // engine. No OpenHands readiness probe gates admission; the only
 // provider gate left is the owned model's own readiness, checked below.
 if((process.env.AI_PROVIDER??'elevate').trim().toLowerCase()==='elevate'){
  const {probeOwnedModel}=await import('@/lib/ai/providers/owned-model-health.mjs');
  const probeStartedAt=Date.now();
  const health=ownedProviderReadiness??await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'}).catch(()=>({verified:false,status:'request_failed'}));
  await recordModelReadiness(health,probeStartedAt);
  if(!health.verified){
   // Fallback admission (Item 7, Dec 28, 2026): a NOT-READY verdict
   // (configuration truth) no longer freezes dispatch when a
   // configured fallback provider can serve — the claimed repair's
   // prepare/staging path engages and records the fallback. Transient
   // verdicts keep the existing wait: busy is not dead.
   const classification=classifyOwnedModelFailure(health);
   let fallbackReady=false;
   if(classification.engage){
    const {firstAvailableRepairFallbackProvider}=await import('@/lib/ai/ai-service');
    fallbackReady=Boolean(firstAvailableRepairFallbackProvider());
   }
   if(!fallbackReady)return {enabled:true,dispatched:0,awaitingProvider:true,
    reason:'OWNED_MODEL_READINESS_UNVERIFIED',providerStatus:health.status??'request_failed'};
  }
 }
 // New active owners could have appeared during evidence reconciliation.
 // Bounded parallelism (Dec 24, 2026): the recheck is a count against
 // the cap, re-read immediately before the claim write — at capacity
 // the candidate simply keeps waiting in the queue.
 const activeCount=await countActiveRepairs(db);
 if(activeCount>=maxConcurrentParisRepairs())return {enabled:true,dispatched:0,active:true,atCapacity:true,activeCount,reason:PARIS_REPAIR_AT_CAPACITY,queueScan};
 const division={
  PARIS:'lead — root cause, the code fix in-process, landing via the PARIS GitHub App',
  ELLIE:'curriculum — impact map and the acceptance walk (user-verified)',
  LIZZY:'logistics — landing map, release sequencing, version read-back (landed clean)',
  ZORA:'compliance — the rules check before landing and the run-record audit (rules clean)',
 };
 // Claim rounds (Dec 30, 2026): claim every collected candidate
 // until the house is full. Before this, the tick claimed at most
 // one repair and returned, so at a cap of 3 the extra slots could
 // only fill on later ticks — and a single 'stale' claim outcome
 // wasted the whole tick (both ticks after the cap raise to 3,
 // 20:21Z and 20:31Z on Dec 30, claimed nothing for exactly that
 // reason). The claim gate now heals its own staleness the same
 // way the execution writes do: the scan snapshot went stale
 // because the row advanced legitimately during this tick's own
 // passes, so the row is re-read and the claim retried once on its
 // fresh anchors. A row that left 'queued' is never retried.
 const claimedRepairs:{repairId:string;runId:number}[]=[];
 for(const candidate of pendingCandidates){
  if(claimedRepairs.length>0){
   const nowActive=await countActiveRepairs(db);
   if(nowActive>=maxConcurrentParisRepairs())break;
  }
  const attemptClaim=(pending: typeof candidate)=>db.rpc('claim_paris_core_dispatch',{
   p_repair_id:pending.id,p_revision:pending.ledger_revision,p_attempt:pending.attempt_count,
   p_capacity:maxConcurrentParisRepairs(),p_specs:parisCrewTaskSpecs(pending),
   p_division:division,p_signing:CREW_SIGNING_APPS,
  });
  let claim=await attemptClaim(candidate);
  if(!claim.error&&claim.data?.state==='stale'){
   const fresh=await db.from('paris_code_repairs').select('id,ledger_revision,attempt_count,status')
    .eq('id',candidate.id).maybeSingle();
   if(!fresh.error&&fresh.data?.status==='queued')
    claim=await attemptClaim({...candidate,ledger_revision:fresh.data.ledger_revision,attempt_count:fresh.data.attempt_count});
  }
  if(claim.error){
   if(isParisAttemptConstraintMismatch(claim.error)){
    if(claimedRepairs.length>0)break;
    return {enabled:true,dispatched:0,reason:'PARIS_SCHEMA_MIGRATION_REQUIRED',retryAuthorized:false};
   }
   // The scan's same-target exclusion is a snapshot; a target claimed
   // since is a named wait, never a raw SQLSTATE out of the tick.
   const claimConflict=parisActiveIndexViolation(claim.error);
   if(claimConflict==='target'){
    if(claimedRepairs.length>0)continue;
    return {enabled:true,dispatched:0,reason:'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED',repairId:candidate.id,queueScan};
   }
   if(claimConflict==='slot'){
    if(claimedRepairs.length>0)continue;
    return {enabled:true,dispatched:0,reason:'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED',repairId:candidate.id,queueScan};
   }
   throw claim.error;
  }
  if(claim.data?.state==='capacity'){
   if(claimedRepairs.length>0)break;
   return {enabled:true,dispatched:0,active:true,atCapacity:true,activeCount:claim.data.activeCount,reason:PARIS_REPAIR_AT_CAPACITY,queueScan};
  }
  if(claim.data?.state==='stale'){
   if(claimedRepairs.length>0)continue;
   return {enabled:true,dispatched:0};
  }
  if(claim.data?.state!=='claimed'||claim.data.repairId!==candidate.id||!isParisInProcessRunId(claim.data.runId))
   throw Error('PARIS_CORE_DISPATCH_RECEIPT_INVALID');
  // Governed event log: the joint claim and each lane's assignment are
  // recorded under the repair's one ID, so the team's shared record
  // shows who holds which lane from the moment of the claim.
  await appendRepairGovernanceEvent(db,{repairId:candidate.id,actor:'PARIS',event:'claim',
   payload:{runId:claim.data.runId,coordinator:'PARIS'}});
  for(const spec of parisCrewTaskSpecs(candidate)){
   await appendRepairGovernanceEvent(db,{repairId:candidate.id,actor:spec.lane as 'ZORA'|'ELLIE'|'LIZZY',event:'lane-assignment',
    payload:{lane:spec.lane,runId:claim.data.runId,title:spec.title}});
  }
  claimedRepairs.push({repairId:claim.data.repairId,runId:claim.data.runId});
 }
 if(claimedRepairs.length===0)return {enabled:true,dispatched:0};
 const firstClaim=claimedRepairs[0];
 return {enabled:true,dispatched:0,inProcess:true,repairId:firstClaim.repairId,runId:firstClaim.runId,
  ...(claimedRepairs.length>1?{claimedRepairIds:claimedRepairs.map(claimed=>claimed.repairId)}:{})};
}



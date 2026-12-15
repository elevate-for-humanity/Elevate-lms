import {canDispatchParisRepairAttempt, REPAIR_REPOSITORY, REPAIR_WORKFLOW} from './code-repair-policy.mjs';
import {queuedWorkflowRepairTarget} from './deployment-repair-events.mjs';
import {recordFailedRepairWorkflow} from './repair-workflow-reconciliation.mjs';
import {certifiedRepairSha} from './repair-certification.server.mjs';
import {evaluateRepairCompletion,evaluateRunProducedEvidence} from './completion-evidence.mjs';
import {classifyBlockedRepair,backlogRetryCheckpoint} from './repair-backlog-disposition.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sha = /^[a-f0-9]{40}$/;
const positive = value => Number.isSafeInteger(value) && value > 0;

export function requireSingleRepairCandidate(repair) {
  if (!uuid.test(repair?.id ?? '') || !uuid.test(repair?.actor_id ?? '') || !['queued','blocked'].includes(repair.status) ||
      repair.release_sha != null ||
      !Number.isSafeInteger(repair.ledger_revision) || repair.ledger_revision < 0 ||
      !canDispatchParisRepairAttempt(repair)) throw Error('PARIS_ADMISSION_SOURCE_CHANGED');
  if(repair.status==='queued'&&(repair.candidate!=null||repair.workflow_run_id!=null))throw Error('PARIS_ADMISSION_SOURCE_CHANGED');
  if(repair.status==='blocked'&&(repair.attempt_count>=2||classifyBlockedRepair(repair).disposition!=='requeue_eligible'||
    (repair.candidate!=null&&!backlogRetryCheckpoint(repair))||repair.verification?.pullRequest||repair.verification?.protectedMergeRequest||
    (repair.workflow_run_id==null&&(repair.attempt_count>0||repair.dispatched_at!=null))))
    throw Error('PARIS_ADMISSION_RESUME_INELIGIBLE');
  const target = queuedWorkflowRepairTarget(repair.goal);
  if (!repair.source_job_id && (!target || !positive(target.runAttempt)))
    throw Error('PARIS_ADMISSION_SOURCE_EVIDENCE_REQUIRED');
  if (repair.source_job_id && !uuid.test(repair.source_job_id))
    throw Error('PARIS_ADMISSION_SOURCE_EVIDENCE_REQUIRED');
  return repair;
}

async function rpc(db, name, args = {}) {
  const {data,error} = await db.rpc(name,args);
  if (error) {
    if (['PGRST202','42P01','42883'].includes(error.code)) throw Error('PARIS_ADMISSION_SCHEMA_REQUIRED');
    throw error;
  }
  return data;
}

export async function authorizeSingleRepair(db, {requestId,repairId,reviewerId,expectedRevision,expectedAttempt,expiresAt,expectedMainSha}) {
  if (![requestId,repairId,reviewerId].every(value => uuid.test(value ?? '')) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      !Number.isSafeInteger(expectedAttempt) || expectedAttempt < 0 || !sha.test(expectedMainSha ?? ''))
    throw Error('PARIS_ADMISSION_REQUEST_INVALID');
  const {data:repair,error} = await db.from('paris_code_repairs').select('*').eq('id',repairId).maybeSingle();
  if (error) throw error;
  // A repeated authorization request may already have been consumed. The
  // atomic RPC returns that immutable receipt without reissuing authority.
  const existing = await db.from('paris_repair_admissions').select('id').eq('id',requestId).maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) requireSingleRepairCandidate(repair);
  return rpc(db,'authorize_paris_repair_admission_v1',{
    p_id:requestId,p_repair_id:repairId,p_authorizer_id:reviewerId,
    p_expected_revision:expectedRevision,p_expected_attempt:expectedAttempt,p_expires_at:expiresAt,
    p_expected_main_sha:expectedMainSha,
  });
}

export async function loadSingleRepairAdmission(db) {
  const admission = await rpc(db,'load_open_paris_repair_admission_v1');
  if (admission == null) return null;
  if (!uuid.test(admission.id ?? '') || !uuid.test(admission.repair_id ?? '') ||
      !uuid.test(admission.actor_id ?? '') || !uuid.test(admission.authorized_by ?? '') ||
      !uuid.test(admission.dispatch_nonce ?? '') || !['approved','active'].includes(admission.state) ||
      !sha.test(admission.expected_main_sha ?? '') ||
      admission.closed_at != null || !Number.isSafeInteger(admission.expected_attempt) ||
      !Number.isSafeInteger(admission.expected_revision)) throw Error('PARIS_ADMISSION_RECEIPT_INVALID');
  return admission;
}

export async function revokeSingleRepair(db, {admissionId,reviewerId}) {
  if (![admissionId,reviewerId].every(value => uuid.test(value ?? ''))) throw Error('PARIS_ADMISSION_REQUEST_INVALID');
  return rpc(db,'revoke_paris_repair_admission_v1',{p_id:admissionId,p_authorizer_id:reviewerId});
}

export async function claimRepairDispatch(db, repair, {admission,identity,sourceEvidence} = {}) {
  if (!canDispatchParisRepairAttempt(repair)) throw Error('PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED');
  const result = await rpc(db,'claim_paris_repair_dispatch_v1',{
    p_repair_id:repair.id,p_expected_revision:repair.ledger_revision,p_expected_attempt:repair.attempt_count,
    p_admission_id:admission?.id ?? null,p_monitor_run_id:identity?.runId ?? null,
    p_monitor_run_attempt:identity?.runAttempt ?? null,p_source_evidence:sourceEvidence ?? null,
  });
  if (result == null) return null;
  if (result.id !== repair.id || !Number.isSafeInteger(result.ledger_revision) ||
      typeof result.dispatchRequired !== 'boolean' ||
      (result.dispatchRequired && (result.status !== 'dispatched' || result.ledger_revision !== repair.ledger_revision+1)))
    throw Error('PARIS_ADMISSION_CLAIM_READBACK_INVALID');
  return result;
}

export function scopedRepairRunTitle(admission) {
  if (![admission?.repair_id,admission?.id,admission?.dispatch_nonce].every(value => uuid.test(value ?? '')))
    throw Error('PARIS_ADMISSION_RECEIPT_INVALID');
  return `PARIS repair ${admission.repair_id} admission ${admission.id} dispatch ${admission.dispatch_nonce}`;
}

export function validScopedRepairRun(run,admission) {
  const created = Date.parse(run?.created_at ?? '');
  const dispatched = Date.parse(admission?.dispatched_at ?? '');
  return positive(run?.id) && run.run_attempt === 1 && sha.test(run.head_sha ?? '') &&
    run.head_sha === admission?.expected_main_sha &&
    run.path === `.github/workflows/${REPAIR_WORKFLOW}` && run.event === 'workflow_dispatch' &&
    run.head_branch === 'main' && run.head_repository?.full_name === REPAIR_REPOSITORY &&
    run.actor?.login === 'github-actions[bot]' && run.actor?.type === 'Bot' &&
    run.display_title === scopedRepairRunTitle(admission) &&
    Number.isFinite(created) && Number.isFinite(dispatched) && created >= Math.floor(dispatched/1000)*1000;
}

/** One POST is authorized by the claim, never by this observer. A complete
 * inventory and exact immutable run identity are required before any worker
 * can write code. Incomplete/lost observations leave the same claim waiting. */
export async function observeSingleRepairDispatch(db,admission,github) {
  if (!admission || admission.state !== 'active' || admission.revoked_at) return admission;
  let run;
  if (admission.worker_run_id) {
    run = await github(`/actions/runs/${admission.worker_run_id}`);
    if (!validScopedRepairRun(run,admission) || run.id !== admission.worker_run_id ||
        run.run_attempt !== admission.worker_run_attempt || run.head_sha !== admission.worker_sha)
      throw Error('PARIS_ADMISSION_WORKFLOW_CHANGED');
    return admission;
  }
  const created = new Date(Math.floor(Date.parse(admission.dispatched_at)/1000)*1000).toISOString();
  const query = new URLSearchParams({branch:'main',event:'workflow_dispatch',created:'>='+created,per_page:'100'});
  const inventory = await github(`/actions/workflows/${REPAIR_WORKFLOW}/runs?${query}`);
  if (!Array.isArray(inventory?.workflow_runs) || !Number.isSafeInteger(inventory.total_count) ||
      inventory.total_count !== inventory.workflow_runs.length || inventory.total_count > 100)
    throw Error('PARIS_ADMISSION_DISPATCH_INVENTORY_INCOMPLETE');
  const matching = inventory.workflow_runs.filter(row => row?.display_title === scopedRepairRunTitle(admission));
  if (!matching.length) return admission;
  if (matching.length !== 1) throw Error('PARIS_ADMISSION_DISPATCH_AMBIGUOUS');
  run = await github(`/actions/runs/${matching[0].id}`);
  if (!validScopedRepairRun(run,admission) || run.id !== matching[0].id)
    throw Error('PARIS_ADMISSION_WORKFLOW_MISMATCH');
  const bound = await rpc(db,'bind_paris_repair_dispatch_v1',{
    p_admission_id:admission.id,p_nonce:admission.dispatch_nonce,p_run_id:run.id,
    p_run_attempt:run.run_attempt,p_sha:run.head_sha,
    p_observation:{runId:run.id,runAttempt:run.run_attempt,sha:run.head_sha,observedAt:new Date().toISOString()},
  });
  if (bound !== true) throw Error('PARIS_ADMISSION_DISPATCH_READBACK_INVALID');
  return {...admission,worker_run_id:run.id,worker_run_attempt:run.run_attempt,worker_sha:run.head_sha};
}

export async function assertSingleRepairAuthority(db,repairId,worker) {
  if (worker && (!uuid.test(worker.admissionId ?? '') || !uuid.test(worker.dispatchNonce ?? '') ||
      !positive(worker.runId) || worker.runAttempt !== 1 || !sha.test(worker.sha ?? '')))
    throw Error('PARIS_ADMISSION_WORKFLOW_MISMATCH');
  return rpc(db,'check_paris_repair_admission_v1',{
    p_repair_id:repairId,p_admission_id:worker?.admissionId ?? null,p_nonce:worker?.dispatchNonce ?? null,
    p_run_id:worker?.runId ?? null,p_run_attempt:worker?.runAttempt ?? null,p_sha:worker?.sha ?? null,
  });
}

/** Failure evidence remains recordable after revocation, but only from the
 * already bound execution. This is observation, never write authority. */
export async function readSingleRepairAttempt(db,repairId) {
  const repair=await db.from('paris_code_repairs').select('id,attempt_count').eq('id',repairId).maybeSingle();
  if(repair.error)throw repair.error;
  if(!repair.data)return null;
  const admission=await db.from('paris_repair_admissions').select('*').eq('repair_id',repairId)
    .eq('expected_attempt',repair.data.attempt_count-1).not('dispatched_at','is',null).maybeSingle();
  if(admission.error)throw admission.error;
  return admission.data;
}

export function requireBoundRepairWorker(admission,worker,runId) {
  if(!worker||worker.admissionId!==admission.id||worker.dispatchNonce!==admission.dispatch_nonce||
    worker.runId!==runId||worker.runId!==admission.worker_run_id||worker.runAttempt!==admission.worker_run_attempt||
    worker.runAttempt!==1||worker.sha!==admission.expected_main_sha||worker.sha!==admission.worker_sha)
    throw Error('PARIS_ADMISSION_WORKFLOW_MISMATCH');
}

/** Checkpoint persistence records work already observed. Revocation must stop
 * new effects without losing a commit whose readback preceded the stop. */
export async function recordOwnedRepairCheckpoint(db,{repairId,runId,attempt,checkpoint,worker}) {
  if(!positive(runId)||!positive(attempt)||checkpoint?.version!==1||
    !/^studio\/[a-z0-9-]+$/.test(checkpoint?.branch??'')||!sha.test(checkpoint?.baseSha??'')||
    !sha.test(checkpoint?.headSha??'')||!Number.isSafeInteger(checkpoint?.nextTurn)||checkpoint.nextTurn<0)
    throw Error('PARIS_REPAIR_CHECKPOINT_INVALID');
  const current=await db.from('paris_code_repairs').select('id,status,workflow_run_id,attempt_count,ledger_revision,candidate')
    .eq('id',repairId).maybeSingle();
  if(current.error)throw current.error;
  const row=current.data;
  if(!row||row.workflow_run_id!==runId||row.attempt_count!==attempt||
    !['patching','blocked'].includes(row.status)||!Number.isSafeInteger(row.ledger_revision))
    throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
  const admission=await readSingleRepairAttempt(db,repairId);
  if(admission)requireBoundRepairWorker(admission,worker,runId);
  else if(worker)throw Error('PARIS_ADMISSION_REQUIRED');
  const prior=row.candidate;
  if(prior&&(prior.kind!=='planner-checkpoint'||prior.checkpoint?.branch!==checkpoint.branch||
    prior.checkpoint?.baseSha!==checkpoint.baseSha||prior.checkpoint?.nextTurn>checkpoint.nextTurn))
    throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
  if(prior&&JSON.stringify(prior.checkpoint)===JSON.stringify(checkpoint))return true;
  const saved=await db.from('paris_code_repairs').update({candidate:{kind:'planner-checkpoint',checkpoint},updated_at:new Date().toISOString()})
    .eq('id',repairId).eq('workflow_run_id',runId).eq('attempt_count',attempt).eq('status',row.status)
    .eq('ledger_revision',row.ledger_revision).select('id').maybeSingle();
  if(saved.error)throw saved.error;
  if(!saved.data)throw Error('PARIS_REPAIR_CHECKPOINT_OWNERSHIP_LOST');
  return true;
}

export async function claimSingleRepairWorker(db,repairId,worker) {
  await assertSingleRepairAuthority(db,repairId,worker);
  return rpc(db,'claim_paris_repair_worker_v1',{
    p_repair_id:repairId,p_admission_id:worker.admissionId,p_nonce:worker.dispatchNonce,
    p_run_id:worker.runId,p_run_attempt:worker.runAttempt,p_sha:worker.sha,
  });
}

/** Revocation is observation-only. An ambiguous live execution or outstanding
 * PR/release retains the reservation; it never permits a replacement repair. */
export async function settleSingleRepairAdmission(db,admission,github) {
  if (!admission || admission.state!=='active' || !admission.dispatched_at) return false;
  const {data:repair,error} = await db.from('paris_code_repairs').select('*').eq('id',admission.repair_id).maybeSingle();
  if (error) throw error;
  if (!repair) throw Error('PARIS_ADMISSION_REPAIR_REQUIRED');
  let stoppedRunId = null;
  if (admission.revoked_at) {
    if (!admission.worker_run_id) return false; // A POST may still be unobserved.
    const run = await github(`/actions/runs/${admission.worker_run_id}`);
    if (!validScopedRepairRun(run,admission) || run.id !== admission.worker_run_id || run.status !== 'completed') return false;
    if (['patching','validating'].includes(repair.status)) {
      const recorded = await recordFailedRepairWorkflow(db,repair,run);
      if (recorded) return settleSingleRepairAdmission(db,admission,github);
    }
    stoppedRunId = run.id;
  }
  if (!['blocked','verified'].includes(repair.status)) return false;
  if (repair.status==='verified') {
    const accepted=certifiedRepairSha(repair);
    if(admission.state!=='active'||!admission.dispatched_at||!positive(admission.worker_run_id)||
      repair.workflow_run_id!==admission.worker_run_id||repair.attempt_count!==admission.expected_attempt+1||
      !accepted||!repair.verification?.completionEvidence||
      !evaluateRepairCompletion(repair,repair.verification,accepted).complete||
      !evaluateRunProducedEvidence(repair.candidate).complete||repair.candidate?.base_sha!==admission.expected_main_sha)
      return false;
  }
  return rpc(db,'settle_paris_repair_admission_v1',{
    p_id:admission.id,p_expected_revision:repair.ledger_revision,p_stopped_run_id:stoppedRunId,
  });
}

import { requireAdminClient } from '@/lib/supabase/admin';
import { runWithOwnedModelPool } from '@/lib/ai/providers/owned-model-config.mjs';
import { completeParisInProcessRun, enqueueParisCrewRejudgment, handleParisCrewDissent, prepareParisRepair, publishParisRepair, readParisCrewConvergence, recordParisCheckpoint1, recordParisCrewConvergence, settleParisDriveError, validateParisRepairInProcess } from './code-repair';
import {
  REPAIR_PHASE_LEASE_MS,
  REPAIR_PHASE_MAX_ATTEMPTS,
  classifyRepairPhaseFailure,
  deadLetterValues,
  heartbeatValues,
  recordRepairPhaseCompletion,
  repairPhaseIdempotencyKey,
  requeueValues,
  resumeCheckpoint,
  shouldDeadLetter,
  uncertainWriteAlreadyRecorded,
} from './repair-phase-queue.mjs';

/** The full journey vocabulary (owner order, Jan 1, 2027): 'prepare'
 * and 'publish' execute through this queue; 'diagnose', 'implement',
 * 'validate', 'deploy', 'verify' and 'certify' are recorded as
 * completed phase jobs at the seams where their evidence is produced
 * (see REPAIR_PHASES in repair-phase-queue.mjs for the stage map). */
export type RepairPhase = 'prepare' | 'publish' | 'diagnose' | 'implement' | 'validate' | 'deploy' | 'verify' | 'certify';
export type RepairPhaseJob = {
  id: string;
  repair_id: string;
  phase: RepairPhase;
  run_id: number | null;
  idempotency_key: string;
  status: 'queued' | 'leased' | 'completed' | 'failed' | 'dead_letter';
  attempt_count: number;
  max_attempts: number;
  lease_count: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  heartbeat_at: string | null;
  checkpoint: any;
  result: any;
  last_error: string | null;
  error_code: string | null;
  dead_lettered_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type Db = any;
type Handler = (repairId: string, runId: number) => Promise<any>;

const ms = (value: number | Date) => (value instanceof Date ? value.getTime() : value);

export async function enqueueParisRepairPhase({
  repairId,
  phase,
  runId,
  db,
}: {
  repairId: string;
  phase: RepairPhase;
  runId?: number | null;
  db?: Db;
}): Promise<RepairPhaseJob & { created: boolean }> {
  const client = db ?? await requireAdminClient();
  const key = repairPhaseIdempotencyKey(repairId, phase, String(runId ?? 'manual'));
  const { data, error } = await client.from('paris_repair_phase_jobs')
    .upsert({
      repair_id: repairId,
      phase,
      run_id: runId ?? null,
      idempotency_key: key,
      status: 'queued',
      max_attempts: REPAIR_PHASE_MAX_ATTEMPTS,
    }, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (data) return { ...data, created: true };
  const existing = await client.from('paris_repair_phase_jobs')
    .select('*').eq('idempotency_key', key).maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) throw Error('REPAIR_PHASE_QUEUE_RECORD_REQUIRED');
  return { ...existing.data, created: false };
}

export async function getParisRepairPhaseJob({
  repairId,
  phase,
  runId,
  db,
}: {
  repairId: string;
  phase: RepairPhase;
  runId?: number | null;
  db?: Db;
}): Promise<RepairPhaseJob | null> {
  const client = db ?? await requireAdminClient();
  const key = repairPhaseIdempotencyKey(repairId, phase, String(runId ?? 'manual'));
  const { data, error } = await client.from('paris_repair_phase_jobs')
    .select('*').eq('idempotency_key', key).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/** Return a COMPLETED phase job to 'queued' so the same run executes
 * the phase again. Used by the verdict fold's corrective pass (owner
 * ruling, Dec 28, 2026): a signed crew dissent sends the work back to
 * the planner inside the same run, so the run's prepare job — already
 * completed for the superseded candidate — must run once more against
 * the dissent-corrected checkpoint. Only a completed job requeues;
 * anything else is left exactly as it stands. */
export async function requeueCompletedParisRepairPhaseJob({
  repairId,
  phase,
  runId,
  db,
}: {
  repairId: string;
  phase: RepairPhase;
  runId?: number | null;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const key = repairPhaseIdempotencyKey(repairId, phase, String(runId ?? 'manual'));
  const at = new Date().toISOString();
  const { data, error } = await client.from('paris_repair_phase_jobs')
    .update({
      status: 'queued',
      result: null,
      completed_at: null,
      lease_owner: null,
      lease_expires_at: null,
      last_error: null,
      error_code: null,
      updated_at: at,
    })
    .eq('idempotency_key', key).eq('status', 'completed')
    .select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** The repair row's dispatch state, read for the entry route's refusal
 * check: status, the run the row is bound to, and its recorded error
 * code. Null when the repair does not exist. */
export async function getParisRepairDispatchState({
  repairId,
  db,
}: {
  repairId: string;
  db?: Db;
}): Promise<{ status: string; workflow_run_id: number | null; error_code: string | null } | null> {
  const client = db ?? await requireAdminClient();
  const { data, error } = await client.from('paris_code_repairs')
    .select('status,workflow_run_id,error_code').eq('id', repairId).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function claimParisRepairPhaseJob({
  workerId,
  now = Date.now(),
  leaseMs = REPAIR_PHASE_LEASE_MS,
  repairId,
  db,
}: {
  workerId: string;
  now?: number | Date;
  leaseMs?: number;
  repairId?: string;
  db?: Db;
}): Promise<RepairPhaseJob | null> {
  const client = db ?? await requireAdminClient();
  const { data, error } = await client.rpc('claim_paris_repair_phase_job', {
    p_worker_id: workerId,
    p_now: new Date(ms(now)).toISOString(),
    p_lease_ms: leaseMs,
    p_repair_id: repairId ?? null,
  });
  if (error) throw error;
  return Array.isArray(data) ? data[0] ?? null : data ?? null;
}

export async function heartbeatParisRepairPhaseJob({
  jobId,
  workerId,
  now = Date.now(),
  leaseMs = REPAIR_PHASE_LEASE_MS,
  db,
}: {
  jobId: string;
  workerId: string;
  now?: number | Date;
  leaseMs?: number;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const { data, error } = await client.from('paris_repair_phase_jobs')
    .update(heartbeatValues(workerId, ms(now), leaseMs))
    .eq('id', jobId).eq('lease_owner', workerId).eq('status', 'leased')
    .select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function completeParisRepairPhaseJob({
  jobId,
  workerId,
  result,
  checkpoint,
  now = Date.now(),
  db,
}: {
  jobId: string;
  workerId: string;
  result: any;
  checkpoint?: any;
  now?: number | Date;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const at = new Date(ms(now)).toISOString();
  const { data, error } = await client.from('paris_repair_phase_jobs')
    .update({
      status: 'completed',
      result: result ?? null,
      checkpoint: checkpoint ?? null,
      completed_at: at,
      last_error: null,
      error_code: null,
      lease_owner: null,
      lease_expires_at: null,
      updated_at: at,
    })
    .eq('id', jobId).eq('lease_owner', workerId).eq('status', 'leased')
    .select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function requeueParisRepairPhaseJob({
  jobId,
  workerId,
  checkpoint,
  error,
  attemptCount,
  now = Date.now(),
  db,
}: {
  jobId: string;
  workerId: string;
  checkpoint?: any;
  error?: any;
  attemptCount?: number;
  now?: number | Date;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const values: any = requeueValues(null, error, ms(now));
  if (checkpoint !== undefined) values.checkpoint = checkpoint;
  if (attemptCount !== undefined) values.attempt_count = attemptCount;
  const { data, error: writeError } = await client.from('paris_repair_phase_jobs')
    .update(values)
    .eq('id', jobId).eq('lease_owner', workerId).eq('status', 'leased')
    .select('id').maybeSingle();
  if (writeError) throw writeError;
  return Boolean(data);
}

export async function deadLetterParisRepairPhaseJob({
  jobId,
  workerId,
  error,
  errorCode,
  attemptCount,
  now = Date.now(),
  db,
}: {
  jobId: string;
  workerId: string;
  error: any;
  errorCode?: string;
  attemptCount?: number;
  now?: number | Date;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const values: any = deadLetterValues(null, error, ms(now));
  if (errorCode) values.error_code = errorCode;
  if (attemptCount !== undefined) values.attempt_count = attemptCount;
  const { data, error: writeError } = await client.from('paris_repair_phase_jobs')
    .update(values)
    .eq('id', jobId).eq('lease_owner', workerId).eq('status', 'leased')
    .select('id').maybeSingle();
  if (writeError) throw writeError;
  return Boolean(data);
}

export async function failParisRepairPhaseJob({
  jobId,
  workerId,
  error,
  errorCode,
  attemptCount,
  now = Date.now(),
  db,
}: {
  jobId: string;
  workerId: string;
  error: any;
  errorCode?: string;
  attemptCount?: number;
  now?: number | Date;
  db?: Db;
}): Promise<boolean> {
  const client = db ?? await requireAdminClient();
  const at = new Date(ms(now)).toISOString();
  const values: any = {
    status: 'failed',
    lease_owner: null,
    lease_expires_at: null,
    last_error: String(error?.message ?? error ?? 'PARIS_REPAIR_PHASE_FAILED').slice(0, 500),
    error_code: errorCode ?? 'PARIS_REPAIR_PHASE_FAILED',
    updated_at: at,
  };
  if (attemptCount !== undefined) values.attempt_count = attemptCount;
  const { data, error: writeError } = await client.from('paris_repair_phase_jobs')
    .update(values)
    .eq('id', jobId).eq('lease_owner', workerId).eq('status', 'leased')
    .select('id').maybeSingle();
  if (writeError) throw writeError;
  return Boolean(data);
}

/**
 * Claim one durable repair-phase job and advance exactly one AI turn. The
 * repair row's checkpoint is the source of truth; a pending turn releases the
 * lease and requeues the same job so the next worker continues from it.
 */
export async function runParisRepairPhaseJob({
  workerId,
  now = Date.now(),
  leaseMs = REPAIR_PHASE_LEASE_MS,
  repairId,
  runId,
  db,
  handlers,
}: {
  workerId: string;
  now?: number | Date;
  leaseMs?: number;
  repairId?: string;
  runId?: number | null;
  db?: Db;
  handlers?: Partial<Record<RepairPhase, Handler>>;
}): Promise<any> {
  const client = db ?? await requireAdminClient();
  const job = await claimParisRepairPhaseJob({ workerId, now, leaseMs, repairId, db: client });
  if (!job) {
    if (repairId) {
      // A run-scoped caller (the signed workflow driving its own repair)
      // is only ever answered by a phase job of its own run. A terminal
      // job left behind by an earlier run is that run's outcome, not
      // this one's: reporting it here killed a fresh owner dispatch in
      // about a second on the previous run's stale failure, before its
      // own phase job was ever enqueued (run 51681851186, 2026-12-24).
      // Unscoped callers (the monitor tick) keep the repair-wide read.
      let latestQuery = client.from('paris_repair_phase_jobs')
        .select('*').eq('repair_id', repairId);
      if (runId != null) latestQuery = latestQuery.eq('run_id', runId);
      const latest = await latestQuery
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (latest.error) throw latest.error;
      if (latest.data?.status === 'completed') {
        return { claimed: false, status: 'completed', jobId: latest.data.id, result: latest.data.result };
      }
      if (latest.data?.status === 'dead_letter' || latest.data?.status === 'failed') {
        return { claimed: false, status: latest.data.status, jobId: latest.data.id, errorCode: latest.data.error_code };
      }
    }
    return { claimed: false };
  }

  let leaseLost = false;
  const heartbeat = setInterval(() => {
    void heartbeatParisRepairPhaseJob({
      jobId: job.id,
      workerId,
      now: Date.now(),
      leaseMs,
      db: client,
    }).then((held) => { if (!held) leaseLost = true; }).catch(() => { leaseLost = true; });
  }, Math.max(1000, Math.floor(leaseMs / 3)));
  heartbeat.unref?.();

  try {
    const repair = await client.from('paris_code_repairs')
      .select('candidate').eq('id', job.repair_id).maybeSingle();
    if (repair.error) throw repair.error;
    if (job.last_error && uncertainWriteAlreadyRecorded(repair.data, job.last_error)) {
      await requeueParisRepairPhaseJob({
        jobId: job.id,
        workerId,
        checkpoint: job.checkpoint,
        error: null,
        now: Date.now(),
        db: client,
      });
      return { claimed: true, status: 'resumed', jobId: job.id, checkpoint: resumeCheckpoint(repair.data) };
    }

    const handler = handlers?.[job.phase] ??
      (job.phase === 'prepare' ? prepareParisRepair : job.phase === 'publish' ? publishParisRepair
        // Recorded journey stages are inserted already completed and
        // are never enqueued for execution; if one is ever claimed,
        // its evidence is its result — completing it as a recorded
        // stage is the only honest outcome (falling through to the
        // publish handler, the old two-phase default, would have run
        // a protected merge for a bookkeeping row).
        : async () => ({ stageRecorded: true, phase: job.phase }));
    if (!job.run_id) throw Error('REPAIR_PHASE_RUN_REQUIRED');
    // Engine separation (Dec 29, 2026): every inference call a repair
    // makes beneath its handler resolves to the HOUSE pool — the
    // crew's own seats, never shared with customer load.
    const result = await runWithOwnedModelPool('house', () => handler(job.repair_id, job.run_id as number));
    if (leaseLost) return { claimed: true, status: 'lease_lost', jobId: job.id };

    if (job.phase === 'prepare' && result?.pending === true) {
      await requeueParisRepairPhaseJob({
        jobId: job.id,
        workerId,
        checkpoint: { ...(job.checkpoint ?? {}), nextTurn: result.turn ?? 0 },
        error: null,
        now: Date.now(),
        db: client,
      });
      return { claimed: true, status: 'pending', turn: result.turn ?? 0, jobId: job.id };
    }

    await completeParisRepairPhaseJob({
      jobId: job.id,
      workerId,
      result,
      checkpoint: job.checkpoint,
      now: Date.now(),
      db: client,
    });
    return { claimed: true, status: 'completed', jobId: job.id, result };
  } catch (error) {
    const failure = classifyRepairPhaseFailure(error);
    const nextAttempt = Number(job.attempt_count ?? 0) + 1;
    const maxAttempts = Number(job.max_attempts ?? REPAIR_PHASE_MAX_ATTEMPTS);
    if (nextAttempt >= maxAttempts || shouldDeadLetter({ ...job, attempt_count: nextAttempt })) {
      await deadLetterParisRepairPhaseJob({
        jobId: job.id,
        workerId,
        error,
        errorCode: failure.errorCode,
        attemptCount: nextAttempt,
        now: Date.now(),
        db: client,
      });
      return { claimed: true, status: 'dead_letter', errorCode: failure.errorCode, attemptCount: nextAttempt, jobId: job.id };
    }
    if (failure.resumable) {
      await requeueParisRepairPhaseJob({
        jobId: job.id,
        workerId,
        error,
        attemptCount: nextAttempt,
        now: Date.now(),
        db: client,
      });
      return { claimed: true, status: 'requeued', errorCode: failure.errorCode, attemptCount: nextAttempt, resumable: true, jobId: job.id };
    }
    await failParisRepairPhaseJob({
      jobId: job.id,
      workerId,
      error,
      errorCode: failure.errorCode,
      attemptCount: nextAttempt,
      now: Date.now(),
      db: client,
    });
    return { claimed: true, status: 'failed', errorCode: failure.errorCode, attemptCount: nextAttempt, jobId: job.id };
  } finally {
    clearInterval(heartbeat);
  }
}

/**
 * Drive one in-process repair end to end inside this service (owner
 * order, Dec 26, 2026): claim its durable phase jobs one turn at a
 * time, and when prepare completes, run the platform's independent
 * validation and then the publish phase — all under the repair's
 * platform-issued run identity, with no GitHub workflow dispatch and
 * no runner between claim and execution.
 *
 * SINGLE CONCURRENT RUN (owner design ruling, Dec 26, 2026: "It
 * shouldn't be in phases no more because they're all working together
 * so it should be at one time."): a crew repair executes as ONE run —
 * this loop consumes the run's internal durable steps in a single
 * sitting, and the four lanes work their automatically-divided parts
 * concurrently from the claim (their ai_tasks drain in parallel; no
 * lane waits on another's diagnosis, and there is no agreement step).
 * The durable step records exist only so a crashed sitting resumes
 * the SAME run instead of losing it — they are not separate queued
 * handoffs between sittings. Run status is written by the run itself
 * as it goes (completeParisInProcessRun on publish/failure), and the
 * queue detector reconciles any label that drifts from phase reality.
 * Returns the last observed state; the repair row and the run ledger
 * are the durable evidence.
 */
export async function driveParisRepairExecution(args: {
  repairId: string;
  runId: number;
  budgetMs?: number;
  db?: Db;
}): Promise<any> {
  // A drive that throws must not leave its run open (Dec 30, 2026):
  // the run is closed failed here, and the tick route settles the
  // repair row itself via settleParisDriveError, so an errored drive
  // releases its concurrency slot in the same tick instead of
  // squatting it across every later tick.
  try {
    return await driveParisRepairExecutionUnchecked(args);
  } catch (error) {
    await completeParisInProcessRun(args.runId, 'failed').catch(() => null);
    throw error;
  }
}

async function driveParisRepairExecutionUnchecked({
  repairId,
  runId,
  budgetMs = 120000,
  db,
}: {
  repairId: string;
  runId: number;
  budgetMs?: number;
  db?: Db;
}): Promise<any> {
  const client = db ?? await requireAdminClient();
  const started = Date.now();
  const steps: any[] = [];
  let phase: RepairPhase = 'prepare';
  for (let iteration = 0; iteration < 80; iteration++) {
    if (Date.now() - started > budgetMs) return { status: 'budget-exhausted', phase, steps };
    const outcome = await runParisRepairPhaseJob({
      workerId: `inprocess:${runId}:${Date.now()}`,
      now: Date.now(),
      leaseMs: REPAIR_PHASE_LEASE_MS,
      repairId,
      runId,
      db: client,
    });
    steps.push({ phase, claimed: outcome?.claimed ?? false, status: outcome?.status ?? null, turn: outcome?.turn ?? null, errorCode: outcome?.errorCode ?? null });
    if (outcome?.status === 'dead_letter' || outcome?.status === 'failed') {
      // A terminal phase outcome settles the ROW too (Dec 30, 2026),
      // not just the phase job and the run: leaving the row in its
      // active status held the concurrency slot for a drive that
      // will never run again.
      await settleParisDriveError({ repairId, runId, errorCode: outcome?.errorCode ?? 'PARIS_REPAIR_PHASE_FAILED' }).catch(() => null);
      await completeParisInProcessRun(runId, 'failed').catch(() => null);
      return { status: outcome.status, phase, steps };
    }
    const { data: row } = await client.from('paris_code_repairs')
      .select('status,verification,candidate').eq('id', repairId).maybeSingle();
    // NO ROOT-CAUSE AGREEMENT STEP (owner design ruling, Dec 26,
    // 2026): the division was automatic at claim — the machinery read
    // the job and routed each lane its part (claim_paris_core_dispatch
    // records the division + per-lane specs in the claim event), and
    // every lane started its part at claim, concurrently. Nothing in
    // this drive waits for lanes to agree on what is broken. The only
    // convergence left is live verification before the verdict
    // (Checkpoint 2, inside certification).
    if (phase === 'prepare' && outcome?.status === 'completed') {
      if (row?.status !== 'validating') return { status: 'prepare-completed', rowStatus: row?.status ?? null, steps };
      // A corrective planner pass (signed crew dissent, below) changed
      // the candidate: before any checkpoint records the crew's view,
      // the lanes must hold fresh tasks against the NEW head — their
      // earlier verdicts judged the superseded candidate and sign
      // nothing now. Enqueue the re-judgment first so Checkpoint 1
      // records the pieces actually working the current head.
      if ((row as any)?.verification?.crewDissent?.awaitingRejudge) {
        await enqueueParisCrewRejudgment(repairId, runId);
      }
      // Checkpoint 1 (protocol Step 3): the four pieces met at root
      // cause before the fix finished drafting; prepare completing is
      // that moment in the drive. recordParisCheckpoint1 has existed
      // since the protocol landed but no driver ever called it, so
      // the receipt was never written — and Checkpoint 2's run-record
      // audit requires it, which made the crew four-signature close
      // unreachable no matter how the lanes voted. Record it here,
      // once, whatever the convergence outcome (the function's own
      // contract: convergence, wait, or dissent — the record shows
      // the pieces actually met). The write also renews the repair's
      // execution lease under the in-process guard leg, so a long
      // crew wait is a live wait, not a stall.
      if (!(row as any)?.verification?.checkpoint1) {
        await recordParisCheckpoint1(repairId, runId);
      }
      // Convergence checkpoint (owner unification ruling, Dec 26,
      // 2026): the crew's pieces were divided up front and worked
      // concurrently; the verdict path opens only when every piece
      // has landed in its own lane's records. A piece still working
      // is a wait, a piece that ended blocked or failed is a named
      // stop — neither is silently skipped.
      const convergence = await readParisCrewConvergence(client, repairId, runId);
      steps.push({ crew: convergence.pieces.map((p: any) => ({ lane: p.lane, status: p.status, verdict: p.verdict })) });
      if (!convergence.landed) {
        // Dissent routing (protocol Step 6, root-fixed Dec 28, 2026 —
        // the owner's ruling the same night). The pre-fix drive
        // reopened only the dissenting lane, with that lane's own
        // prior verdict as the reopen's only new input: the candidate
        // never changed, the planner was never re-engaged, and no
        // round counter existed anywhere — enqueueParisCrewReopen
        // minted round N+1 whenever the previous reopen reached a
        // terminal state and the lane's latest verdict was still
        // BLOCKING, which it always was, since nothing the lane was
        // asked to judge had changed. One repair reached 14 rounds;
        // 37102c30 passed round 10 with the queue growing behind it.
        // The law now (crew-dissent.mjs, applied by
        // handleParisCrewDissent): a BLOCKING with no named blocker
        // is not a signed dissent — the lane is re-asked to name it, a
        // bounded number of times; a signed dissent goes back to the
        // PLANNER as a corrective instruction and the prepare phase
        // runs again on the same branch; rounds on an unchanged
        // candidate are bounded per head and in total, and the bound
        // ends in a named terminal disposition, never another reopen.
        const dissent = await handleParisCrewDissent(repairId, runId, convergence);
        steps.push({ crewDissent: dissent.action });
        if (dissent.action === 'reengage-planner') {
          await requeueCompletedParisRepairPhaseJob({ repairId, phase: 'prepare', runId, db: client });
          phase = 'prepare';
          continue;
        }
        if (dissent.action === 'settle-unresolved' || dissent.action === 'settle-unspecified') {
          await completeParisInProcessRun(runId, 'failed').catch(() => null);
          return { status: dissent.action === 'settle-unresolved' ? 'crew-dissent-unresolved' : 'crew-blocking-unspecified', crew: convergence, steps };
        }
        if (dissent.action === 'reask-unnamed') {
          return { status: 'crew-blocker-unnamed', crew: convergence, steps };
        }
        const stuck = convergence.pieces.filter((p: any) => ['failed', 'blocked', 'cancelled', 'missing'].includes(p.status));
        return { status: stuck.length ? 'crew-blocked' : 'crew-pending', crew: convergence, steps };
      }
      await recordParisCrewConvergence(repairId, runId);
      // Journey stages (owner order, Jan 1, 2027): prepare's
      // completion IS the diagnosis and the implementation — the
      // planner diagnosed the defect and the candidate patch exists
      // on the branch. Record both stages with the candidate's own
      // evidence so the repair's travel is readable stage by stage.
      // Recording is evidence-keeping, never a gate: a recording
      // failure is noted in the drive steps and the journey proceeds.
      try {
        const candidate: any = (row as any)?.candidate ?? {};
        const checkpoint: any = candidate?.checkpoint ?? {};
        await recordRepairPhaseCompletion(client, { repairId, phase: 'diagnose', runId, evidence: {
          branch: candidate?.branch?.name ?? null, headSha: candidate?.branch?.sha ?? null,
          baseSha: candidate?.base_sha ?? null,
          checkpoint1Recorded: Boolean((row as any)?.verification?.checkpoint1),
        } });
        await recordRepairPhaseCompletion(client, { repairId, phase: 'implement', runId, evidence: {
          branch: candidate?.branch?.name ?? null, headSha: candidate?.branch?.sha ?? null,
          changedFiles: Array.isArray(checkpoint?.changedFiles) ? checkpoint.changedFiles : [],
          commits: Array.isArray(checkpoint?.commits) ? checkpoint.commits : [],
        } });
      } catch { steps.push({ stageRecording: 'diagnose-implement-failed' }); }
      const validation = await validateParisRepairInProcess(repairId, runId);
      steps.push({ validation: validation.status, ciRunId: validation.ciRunId ?? null });
      if (validation.status === 'pending') return { status: 'validation-pending', steps };
      if (validation.status === 'failed') return { status: 'validation-failed', steps };
      try {
        await recordRepairPhaseCompletion(client, { repairId, phase: 'validate', runId, evidence: {
          ciRunId: validation.ciRunId ?? null,
          headSha: (row as any)?.candidate?.branch?.sha ?? null,
        } });
      } catch { steps.push({ stageRecording: 'validate-failed' }); }
      await enqueueParisRepairPhase({ repairId, phase: 'publish', runId, db: client });
      phase = 'publish';
      continue;
    }
    if (phase === 'publish' && outcome?.status === 'completed') {
      await completeParisInProcessRun(runId, 'completed').catch(() => null);
      return { status: 'published', steps };
    }
    if (!outcome?.claimed) {
      const job = await getParisRepairPhaseJob({ repairId, phase, runId, db: client });
      if (!job) return { status: 'no-phase-job', phase, steps };
      if (job.status === 'completed') continue;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  return { status: 'iteration-budget-exhausted', phase, steps };
}

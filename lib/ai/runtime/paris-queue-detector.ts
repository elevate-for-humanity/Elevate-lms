import {requireAdminClient} from '@/lib/supabase/admin';
import {tickParisCodeRepairs,findActiveParisInProcessRepairs,enqueueParisRepair} from './code-repair';
import {applyQueuedSweep} from './queue-sweep.mjs';
import {driveParisRepairExecution,runParisRepairPhaseJob} from './repair-phase-worker';
import {REPAIR_PHASE_LEASE_MS} from './repair-phase-queue.mjs';

/**
 * PARIS queue detector + self-starting claimer/worker (owner directive,
 * Dec 26, 2026: "Put the self-starting line up in there, and a detector,
 * so it automatically detects that there's something that needs to be
 * claimed. We want to make sure nothing is ever sitting.").
 *
 * Standing machinery, fired every 5 minutes by cron-scheduler's
 * queue-processors job under the platform's own scheduler identity —
 * no human and no agent session starts it, and it self-starts again
 * after any deploy or restart because the scheduler registration lives
 * in the workflow, not in a process.
 *
 * Each pass is detect -> act -> verify, recorded in the
 * paris_queue_detector_events ledger (ledger only; no owner
 * notifications):
 * 1. DETECT: repairs sitting `queued` past the grace window with no
 *    in-process run, a stale autopilot tick while work waits, and
 *    in-process runs whose label no longer matches phase reality
 *    (a run is `in_progress` only while a phase job is queued, leased,
 *    or advancing — a run whose phase jobs all failed/dead-lettered is
 *    reconciled to `failed` here, never left reading in_progress. A
 *    run waiting on crew convergence (phase jobs complete, repair
 *    still executable) is advancing, not dead; and a run label that
 *    drifted to `failed` over a live repair is reconciled back).
 * 2. ACT: fire the platform tick (the joint in-process claim), then
 *    WORK phases: take phase-job leases and advance them, and drive
 *    every active in-process run — the standing worker the claim
 *    always assumed existed.
 * 3. VERIFY: re-read the queue and the run ledger; the pass result
 *    records the counts before/after and the runs claimed, so a queue
 *    sitting still is visible in the ledger as a defect with a name.
 */
export const PARIS_QUEUE_GRACE_MS = 10 * 60_000;

export async function runParisQueueDetector(now = Date.now()) {
 const db = await requireAdminClient();
 const startedAt = new Date(now).toISOString();
 const {data: queuedRows, error: queuedError} = await db.from('paris_code_repairs')
  .select('id,created_at,priority').eq('status', 'queued')
  .order('created_at', {ascending: true}).limit(500);
 if (queuedError) throw queuedError;
 const queuedBefore = (queuedRows ?? []).length;
 const oldestQueuedAt = queuedBefore ? (queuedRows as any[])[0].created_at : null;
 const graceExpired = queuedBefore > 0 && oldestQueuedAt != null &&
  now - Date.parse(oldestQueuedAt) > PARIS_QUEUE_GRACE_MS;
 const {data: policy} = await db.from('paris_autopilot_policy')
  .select('last_tick_at').eq('id', true).maybeSingle();
 const lastTickAt = (policy as any)?.last_tick_at ?? null;
 const tickAgeMs = lastTickAt ? now - Date.parse(lastTickAt) : null;
 const tickStale = queuedBefore > 0 && (tickAgeMs == null || tickAgeMs > PARIS_QUEUE_GRACE_MS);

 // Run-label reconciliation: derive run status from phase reality.
 // A run is `in_progress` while its drive can still advance it. Phase
 // jobs are only one of the drive's engines: at the publish checkpoint
 // the drive waits on CREW work (lane reviews and dissent reopens in
 // ai_tasks) with every phase job terminal — prepare completed,
 // publish not yet enqueued. Reconciling that wait to `failed` strands
 // the repair: the tick drives only in_progress runs, the crew binding
 // refuses a failed run, and the repair sits in `validating` forever
 // (first observed Dec 28, 2026: run 9000000000253 was flipped to
 // failed 3 seconds after the last crew verdict landed, and the
 // verdict fold never fired). So a run whose repair is still in an
 // executable state and whose phase jobs carry no failure is ALIVE —
 // the drive owns its lifecycle. A run is reconciled to failed only
 // when a phase job failed/dead-lettered (the drive's own settle is
 // the primary path; this is its backstop) or when the repair itself
 // has settled out of the executable states.
 const EXECUTABLE = ['dispatched', 'patching', 'validating'];
 const reconciledRuns: Array<{runId: number; to: string; reason: string}> = [];
 const {data: openRuns} = await db.from('paris_inprocess_runs')
  .select('run_id,repair_id,created_at').eq('status', 'in_progress')
  .order('created_at', {ascending: true}).limit(25);
 for (const run of (openRuns ?? []) as any[]) {
  const {data: jobs} = await db.from('paris_repair_phase_jobs')
   .select('status,lease_expires_at,updated_at').eq('run_id', run.run_id);
  const statuses = (jobs ?? []).map((j: any) => j.status);
  const live = statuses.some((s: string) => ['queued', 'leased', 'in_progress', 'running'].includes(s));
  if (live) continue;
  const phaseFailed = statuses.some((s: string) => ['failed', 'dead_letter'].includes(s));
  if (!phaseFailed) {
   const {data: repair} = await db.from('paris_code_repairs')
    .select('status').eq('id', run.repair_id).maybeSingle();
   if (repair && EXECUTABLE.includes(repair.status)) continue; // drive-owned wait (crew convergence / checkpoints)
  }
  const reason = statuses.length === 0 ? 'NO_PHASE_JOBS' : phaseFailed ? 'PHASE_JOB_FAILED' : 'ALL_PHASE_JOBS_TERMINAL';
  const {error} = await db.from('paris_inprocess_runs')
   .update({status: 'failed', updated_at: new Date(now).toISOString()})
   .eq('run_id', run.run_id).eq('status', 'in_progress');
  if (!error) reconciledRuns.push({runId: Number(run.run_id), to: 'failed', reason});
 }

 // Inverse reconciliation (the same defect, healed): a repair still
 // in an executable state whose recorded run was flipped to `failed`
 // while its phase reality shows no failure — no failed/dead-letter
 // phase job, no failed in-process validation receipt — carries a
 // drifted label, not a corpse. The label is a locator, never
 // authority: reconcile it back to `in_progress` so the standing tick
 // drive resumes the run and folds its verdicts. Bounded per pass,
 // oldest first — the detector's own order.
 const {data: executableRepairs} = await db.from('paris_code_repairs')
  .select('id,status,verification').in('status', EXECUTABLE)
  .order('created_at', {ascending: true}).limit(25);
 let resumed = 0;
 for (const repair of (executableRepairs ?? []) as any[]) {
  if (resumed >= 5) break;
  const runId = Number(repair.verification?.inProcessRunId);
  if (!Number.isSafeInteger(runId) || runId < 9000000000000) continue;
  if (repair.verification?.inProcessValidation?.status === 'failed') continue;
  const {data: run} = await db.from('paris_inprocess_runs')
   .select('run_id,repair_id,status').eq('run_id', runId).maybeSingle();
  if (!run || run.repair_id !== repair.id || run.status !== 'failed') continue;
  const {data: jobs} = await db.from('paris_repair_phase_jobs')
   .select('status').eq('run_id', runId);
  const phaseFailed = (jobs ?? []).some((j: any) => ['failed', 'dead_letter'].includes(j.status));
  if (phaseFailed) continue;
  const {error} = await db.from('paris_inprocess_runs')
   .update({status: 'in_progress', updated_at: new Date(now).toISOString()})
   .eq('run_id', runId).eq('status', 'failed');
  if (!error) { reconciledRuns.push({runId, to: 'in_progress', reason: 'RUN_LABEL_DRIFT_RESUMED'}); resumed++; }
 }

 // Fresh generations for old-machinery failures (owner directive,
 // Dec 26, 2026): a row that terminally failed ONLY because the old
 // dispatch/budget machinery killed it (PARIS_REPAIR_ATTEMPT_BUDGET_
 // EXHAUSTED — the attempt ceiling, now removed) gets a fresh
 // generation under the new handoff as the drain proceeds. Genuine
 // code failures keep their recorded reason and are never
 // regenerated. Bounded per pass; enqueueParisRepair itself dedupes
 // against any live generation, and the generation-scoped fingerprint
 // it mints makes a second regeneration of the same row a no-op
 // receipt for the existing generation.
 const regenerated: Array<{fromRepairId: string; generationId: string; fingerprint: string}> = [];
 const {data: budgetFailed} = await db.from('paris_code_repairs')
  .select('id,actor_id,goal,fingerprint,priority,created_at')
  .eq('status', 'failed').eq('error_code', 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED')
  .order('priority', {ascending: false}).order('created_at', {ascending: true}).limit(2);
 for (const row of (budgetFailed ?? []) as any[]) {
  if (!row.fingerprint || !row.actor_id || !row.goal) continue;
  const gen = await enqueueParisRepair({actorId: row.actor_id, goal: row.goal, fingerprint: row.fingerprint});
  if (gen?.id && gen.id !== row.id) regenerated.push({fromRepairId: row.id, generationId: gen.id, fingerprint: row.fingerprint});
 }
 const detected = graceExpired || tickStale || reconciledRuns.length > 0 || regenerated.length > 0;
 let action = 'observed';
 let tickResult: any = null;
 const phaseWork: any[] = [];
 const drives: any[] = [];
 // Undispatched sweep (Dec 28, 2026): the durable guarantee that no
 // queued row sits past the bounded age unnamed. Runs EVERY pass, not
 // only when the tick fires below — the tick's early returns
 // (at-capacity, owned-model readiness, one claim per pass) are
 // exactly the conditions under which rows used to sit indefinitely.
 // Dispatch goes through the normal platform tick; every row the tick
 // does not claim is escalated on its own record with a named reason
 // (lib/ai/runtime/queue-sweep.mjs).
 // Ordering (Dec 29, 2026 stall audit): the sweep runs BEFORE the
 // tick/phase/drive block below. This route shares one 300-second
 // budget, and the drive block can spend up to 3 x 120s of it; when
 // the sweep ran last, a consumed budget meant the sweep — the one
 // pass that names every stale queued row — never executed at all.
 let sweep: any = null;
 try {
  sweep = await applyQueuedSweep(db, {now, dispatch: async () => tickParisCodeRepairs({platformOwned: true})});
 } catch (sweepError) {
  sweep = {error: String((sweepError as Error)?.message ?? sweepError).slice(0, 200)};
 }
 if (graceExpired || tickStale || regenerated.length > 0) {
  action = 'fired-claim-and-work';
  tickResult = await tickParisCodeRepairs({platformOwned: true});
  // Standing worker: take phase leases and advance work, then drive
  // every active in-process run to its next checkpoint.
  for (let i = 0; i < 3; i++) {
   const outcome = await runParisRepairPhaseJob({
    workerId: `detector:${now}:${i}`, now: Date.now(), leaseMs: REPAIR_PHASE_LEASE_MS,
   });
   phaseWork.push(outcome);
   if (!outcome || (outcome as any).claimed !== true) break;
  }
  const actives = await findActiveParisInProcessRepairs(3);
  for (const active of actives as any[]) {
   drives.push({repairId: active.repairId, runId: active.runId,
    result: await driveParisRepairExecution({repairId: active.repairId, runId: active.runId, budgetMs: 120000})});
  }
 }
 const {count: queuedAfter} = await db.from('paris_code_repairs')
  .select('id', {count: 'exact', head: true}).eq('status', 'queued');
 const {data: runsAfter} = await db.from('paris_inprocess_runs')
  .select('run_id,repair_id,status,created_at').gte('created_at', startedAt)
  .order('created_at', {ascending: true});
 const result = {
  detected: detected || Boolean(sweep?.dispatchedIds?.length || sweep?.escalated?.length),
  action, queuedBefore, queuedAfter: queuedAfter ?? null, regenerated,
  sweep: sweep ? {counts: sweep.counts ?? null, dispatchedIds: sweep.dispatchedIds ?? [],
   escalated: sweep.escalated ?? [], dispatchAttempts: sweep.dispatchAttempts ?? 0,
   ...(sweep.error ? {error: sweep.error} : {})} : null,
  oldestQueuedAt, lastTickAt, tickAgeMs, reconciledRuns,
  claimedRuns: (runsAfter ?? []).map((r: any) => ({runId: Number(r.run_id), repairId: r.repair_id, status: r.status})),
  tick: tickResult ? {enabled: (tickResult as any).enabled ?? null, inProcess: (tickResult as any).inProcess ?? null} : null,
  phaseWork: phaseWork.map((o: any) => ({status: o?.status ?? null, claimed: o?.claimed ?? null, jobId: o?.jobId ?? null})),
  drives: drives.map(d => ({repairId: d.repairId, runId: d.runId, status: (d.result as any)?.status ?? null})),
 };
 const {error: ledgerError} = await db.from('paris_queue_detector_events').insert({
  detected_at: startedAt, queued_count: queuedBefore, oldest_queued_at: oldestQueuedAt,
  last_tick_at: lastTickAt, tick_age_seconds: tickAgeMs == null ? null : Math.round(tickAgeMs / 1000),
  action, result,
 });
 if (ledgerError) throw ledgerError;
 return result;
}

import {PARIS_MONITOR_HEARTBEAT_FRESH_MS, PARIS_MONITOR_POOL_STALE_MS, PARIS_MONITOR_TRANSIENT_RECOVERY_LIMIT} from './paris-monitor-config.mjs';
/** PARIS supervises the canonical queue. It never renders in the Admin request,
 * overrides a live lease, purchases evidence, or declares a course released. */
export const COURSE_AI_ROLES = {
  PARIS: 'Monitor, coordinate recovery, and report verified worker state',
  ELLIE: 'Instruction and the complete lesson learning sequence',
  LIZZY: 'Worker operations, checkpoint continuation, and media production',
  ZORA: 'Independent quality and credential release checks',
};

export function inspectCourseAutopilot(job, build, now = Date.now()) {
  if (!job?.monitor?.enabled) return {state:'disabled', action:'none'};
  if (build?.status === 'published')
    return {state:'published',action:'none',reason:'This revision is published'};
  if (build?.status === 'archived')
    return {state:'archived',action:'none',reason:'This revision is archived'};
  if (build?.status === 'cancelled')
    return {state:'cancelled',action:'none',reason:'This revision is cancelled'};
  // Historical errors on a finished attempt must not override its terminal
  // state, even if the error mentions storage or the build is now paused.
  if (job.status === 'completed') return job.last_error
    ? {state:'checkpoint_complete_with_prior_error',action:'none',reason:'Completed worker retains historical failure evidence; inspect current lesson acceptance before publication, do not retry this job'}
    : {state:'checkpoint_complete',action:'none'};
  if (build?.ownerPaused === true || build?.profile?.ownerPaused === true)
    return {state:'paused',action:'none',reason:'A saved build pause flag is set. Its origin is not established by this flag. Use Resume to continue saved work.'};
  // A repair receipt does not prove a saved instructional source is approved or
  // compatible with the original lesson pool. Never describe this as active
  // recovery: the pool needs version reconciliation before any retry.
  if (job.status === 'failed' && job.last_error === 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED')
    return {state:'source_revision_blocked',action:'needs_source_reconciliation',
      reason:'Saved lesson source differs from the immutable pool snapshot; verify source provenance and approval before creating a new execution generation'};
  // A repair receipt or a passing quality stage is not source publication approval.
  // Preserve the failed attempt and require the separate approval evidence.
  if (job.status === 'failed' &&
      job.last_error === 'ULTIMATE_SOURCE_PUBLICATION_APPROVAL_REQUIRED')
    return {state:'attention_required',action:'none',
      reason:'ULTIMATE_SOURCE_PUBLICATION_APPROVAL_REQUIRED'};
  if (job.status === 'running') {
    const age = now - Date.parse(job.heartbeat_at ?? '');
    const fresh = Number.isFinite(age) && age >= 0 && age < PARIS_MONITOR_HEARTBEAT_FRESH_MS;
    const leased = Date.parse(job.lease_expires_at ?? '') > now;
    return fresh && leased ? {state:'running',action:'observe'}
      : leased ? {state:'heartbeat_stale',action:'wait_for_lease',reason:'Existing worker still owns its lease'}
      : job.attempts < job.max_attempts ? {state:'recovering',action:'dispatch',reason:'Expired lease; atomic claim will recover saved progress'}
      : {state:'attention_required',action:'none',reason:'Worker retry limit reached'};
  }
  // A failed job may only say EXTERNAL_ASSET_REQUIRED while its durable storage
  // finding lives on the build or lesson. Never requeue that failed render.
  const storageFinding = !job.payload?.autopilot && Array.isArray(build?.findings) && build.findings.some(f =>
    /COURSE_OBJECT_STORAGE_UPLOAD_FAILED|COURSE_OBJECT_STORAGE_DELIVERY_NOT_CONFIGURED|storage cap exceeded/i.test(String(f?.message ?? '')));
  if (storageFinding && job.status !== 'completed')
    return {state:'storage_blocked',action:'none',reason:'Course-object upload blocked; verify writable storage and readback before dispatch'};
  // Infrastructure quota is not a transient rendering error. Do not burn a
  // paid or bounded retry until a separate verified storage preflight clears it.
  if (/storage cap exceeded|COURSE_OBJECT_STORAGE_UPLOAD_FAILED|COURSE_OBJECT_STORAGE_DELIVERY_NOT_CONFIGURED/i.test(job.last_error ?? ''))
    return {state:'storage_blocked',action:'none',reason:'Storage upload failed; verify quota and successful upload/readback before retry'};
  // Queue timestamps control scheduling, not dependencies. The orchestrator
  // calls the canonical readiness RPC before reporting assignment eligibility.
  if (job.status === 'queued') return job.attempts < job.max_attempts
    ? {state:'awaiting_assignment',action:'dispatch',reason:'Waiting for a fresh worker heartbeat'}
    : {state:'attention_required',action:'none',reason:'Worker retry limit reached'};
  // Verify the source before any automatic retry. A historical closeout
  // cannot authorize execution, and a release SHA alone is not certification.
  if (job.status === 'failed' && job.monitor?.repairId) {
    if (job.repairSourceMismatch)
      return {state:'repair_source_mismatch',action:'none',reason:'The repair does not belong to this job. Reconcile its source before retrying.'};
    if (job.repairStatus === 'verified')
      return job.repairHasRelease
        ? {state:'repair_resume_review',action:'none',reason:'Verify the deployed worker and saved checkpoint before resuming this failed stage.'}
        : {state:'repair_uncertified',action:'none',reason:'The historical closeout has no verified release for this job. Preserve the original attempt.'};
  }
  // Retry only transient runtime faults. Missing sources, permissions, licensing,
  // exhausted lesson repairs and owner review require evidence or staff action.
  const transient = /ULTIMATE_PROGRESS_STALLED|timeout|timed out|ECONNRESET|fetch failed|HTTP (429|5\d\d)/i.test(job.last_error ?? '');
  const external = /OWNER_|AUTHORIZ|LICENSE|SOURCE|DEPENDENCIES|403|401/i.test(job.last_error ?? '');
  if (transient && !external && job.attempts < job.max_attempts && (job.monitor.recoveries ?? 0) < PARIS_MONITOR_TRANSIENT_RECOVERY_LIMIT)
    return {state:'recovering',action:'requeue',reason:'Retryable runtime failure; preserve lesson cursor and checkpoints'};
  // A role that stopped on an incomplete predecessor stage is resumable, not a
  // terminal defect. The role re-runs from its saved checkpoint and can pass the
  // stage on the next attempt. Requeue within the existing retry budget; PARIS
  // never fabricates the missing stage and never resets attempts.
  if (/ULTIMATE_AUTOPILOT_STAGE_NOT_COMPLETE/i.test(job.last_error ?? '') &&
      job.attempts < job.max_attempts && (job.monitor.recoveries ?? 0) < PARIS_MONITOR_TRANSIENT_RECOVERY_LIMIT)
    return {state:'recovering',action:'requeue',reason:'Role stage incomplete; re-run from the saved checkpoint within the retry budget'};
  // A producer that re-ran unchanged is resumable: the checkpoint loader now
  // reconstructs the bounded caption/visibility diagnosis from the failing-step
  // findings, so the next attempt can actually repair instead of repeating the
  // same output. Requeue within the existing budget; never reset attempts.
  if (/REPAIR_PRODUCER_UNCHANGED/i.test(job.last_error ?? '') &&
      job.attempts < job.max_attempts && (job.monitor.recoveries ?? 0) < PARIS_MONITOR_TRANSIENT_RECOVERY_LIMIT)
    return {state:'recovering',action:'requeue',reason:'Producer re-ran unchanged; recover the saved diagnosis and re-run within the retry budget'};
  // Only reached when the failure is NOT resumable by a plain re-run. A saved
  // repair ID proves an incident record exists, not that a repair was
  // dispatched, executed, validated, or released. Report it without requeuing
  // the same unmodified producer. Checked last so a stale receipt can never
  // park work that the resumable cases above can recover.
  // A repair receipt that no longer exists can never resume this job. The
  // monitor verifies receipts against paris_code_repairs and annotates the
  // job; re-request the repair instead of observing a deleted row forever.
  // Resumable failures above still win: a stale receipt must not park them.
  if (job.status === 'failed' && job.monitor?.repairId && job.repairReceiptMissing)
    return {state:'repair_receipt_missing',action:'request_repair',
      reason:'The recorded PARIS repair no longer exists; request a new repair instead of waiting on a deleted receipt'};
  // An internal repair requirement that never produced a receipt strands the
  // stage in the same way. Durable external blockers keep their own remedy
  // and stay excluded, mirroring resume-repaired-course-jobs: per-scene
  // license relevance assignments are internal contract defects, while
  // license approvals, sources, permissions and storage are not.
  if (job.status === 'failed' && !job.monitor?.repairId &&
      /^ULTIMATE_INTERNAL_REPAIR_REQUIRED:/.test(job.last_error ?? '') &&
      !/OWNER_|AUTHORIZ|SOURCE_GAP|DEPENDENCIES|storage cap exceeded|COURSE_OBJECT_STORAGE|HTTP (401|403)|LICENSE_APPROVAL_REQUIRED|MEDIA_LICENSE_REQUIRED|MEDIA_SOURCE_APPROVAL_REQUIRED/i.test(job.last_error ?? ''))
    return {state:'repair_unrequested',action:'request_repair',
      reason:'Internal repair was required but no PARIS repair was recorded; request one instead of parking indefinitely'};
  // A receipt whose repair already terminated blocked is not work in flight.
  // Observing it forever hid 31 stranded stages behind 'repair_requested'
  // (2026-12-11 census: every recorded repair was blocked or verified with a
  // patch failure). Name the terminal repair outcome so the next remedy —
  // a new repair, a verified-image resume, or the missing evidence the
  // repair named — is chosen deliberately instead of waited on.
  if (job.status === 'failed' && job.monitor?.repairId && job.repairStatus === 'blocked')
    return {state:'repair_blocked',action:'none',
      reason:'PARIS repair ' + job.monitor.repairId + ' terminated blocked' +
        (job.repairErrorCode ? ': ' + job.repairErrorCode : '') +
        '; this stage will not resume until that blocker is resolved or a verified repair image resumes its saved cursor'};
  // A failed stage with no recorded error strands the same way: downstream
  // role jobs are seeded failed/exhausted when their prerequisite fails,
  // without ever being claimed, so last_error stays empty and no repair is
  // ever requested. If the prerequisite itself failed, that stage owns the
  // remedy; otherwise request a repair instead of parking indefinitely.
  if (job.status === 'failed' && !job.monitor?.repairId &&
      !String(job.last_error ?? '').trim()) {
    if (job.prerequisiteStatus === 'failed')
      return {state:'prerequisite_wait',action:'observe',
        reason:'This stage never ran: its prerequisite stage failed first and owns the repair; it becomes runnable only after that stage completes'};
    if (job.payload?.autopilot?.prerequisiteJobId && job.prerequisiteStatus !== 'completed')
      return {state:'prerequisite_wait',action:'observe',
        reason:'The same-build prerequisite has not been confirmed complete. Reconcile it before requesting another repair.'};
    return {state:'repair_unrequested',action:'request_repair',
      reason:'Stage failed with no recorded error evidence and no PARIS repair; request one to identify the first confirmed failure instead of parking indefinitely'};
  }
  if (job.status === 'failed' && job.monitor?.repairId)
    return {state:'repair_requested',action:'observe',
      reason:'PARIS repair receipt recorded; dispatch, execution, and validation remain unverified'};
  return {state:'attention_required',action:'none',reason:job.last_error || 'Repair needs independent review'};
}

/** A pool is orphaned when it still claims to be active but no worker has
 * leased or heartbeated any of the build's jobs for the stale window and at
 * least one lesson stage sits failed. Pool state only advances when a lesson
 * job completes, so a failed stage strands the pool at 'active' forever —
 * and while it says active, the coordinator claim and the dispatcher both
 * refuse the course_build job, so Start worker can never produce a
 * heartbeat. Report the root cause instead of 'awaiting assignment'. */
export function inspectOrphanedPool(pool, jobs, now = Date.now(), staleMs = PARIS_MONITOR_POOL_STALE_MS) {
  if (!pool || pool.state !== 'active') return null;
  const buildJobs = Array.isArray(jobs) ? jobs : [];
  const failed = buildJobs.filter(job => job?.payload?.autopilot && job.status === 'failed');
  if (!failed.length) return null;
  const liveLease = buildJobs.some(job => job?.status === 'running' &&
    Date.parse(job.lease_expires_at ?? '') > now);
  if (liveLease) return null;
  const stamps = [pool.updated_at, ...buildJobs.flatMap(job => [job?.heartbeat_at, job?.updated_at])]
    .map(value => Date.parse(value ?? '')).filter(Number.isFinite);
  if (!stamps.length) return null;
  const lastActivity = Math.max(...stamps);
  if (now - lastActivity < staleMs) return null;
  return {state:'pool_orphaned', action:'needs_pool_reconciliation',
    reason:'Autopilot pool has said active since ' + (pool.created_at ?? 'an unknown time') +
      ' with no worker lease or heartbeat since ' + new Date(lastActivity).toISOString() +
      '; failed stages block every successor: ' + failed.map(job => job.job_type).join(', ') +
      '. The coordinator cannot claim while this pool says active, so Start worker cannot produce a heartbeat until the failed stages are repaired.',
    failedJobIds: failed.map(job => job.id)};
}


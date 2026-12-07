/**
 * Canonical Course Builder service — the ONE path every builder entry point
 * and every agent (Paris/Ellie/Lizzy/Zora delegation, Item 5) drives.
 *
 * Submission goes through UltimateJobQueue.enqueue (the ultimate durable
 * worker's queue: ultimate_course_builds + ultimate_build_jobs). Nothing in
 * this module writes to a legacy generation queue.
 *
 * The claim model below mirrors public.claim_ultimate_course_role_job
 * (supabase/migrations/20261027182305_parallel_lesson_autopilots.sql, as
 * amended 20261106134500) so the worker's behavior is testable against a
 * fixture queue without a database.
 */
import { CANONICAL_BUILDER } from './canonical-registry.mjs';

export const CANONICAL_SERVICE_ID = 'canonical-course-builder-service';

/**
 * Mirror of migration 20261207120000_course_builder_claim_unfreeze.sql:
 * a build profile that predates the pause feature carries no ownerPaused
 * field. The Nov 6, 2026 claim guard requires ownerPaused === 'false'
 * exactly, so a missing field made the build permanently unclaimable
 * (NULL = 'false' is not true). Normalization makes the historical
 * default explicit — it never unpauses a build that was explicitly paused.
 */
export function normalizeBuildProfile(profile) {
  const p = profile && typeof profile === 'object' ? profile : {};
  return p.ownerPaused === undefined ? { ...p, ownerPaused: false } : p;
}

/** Predicates of claim_ultimate_course_role_job, in one place. */
export function claimBlockReason(job, build, course, { now = Date.now(), role = null } = {}) {
  if (!job || job.status !== 'queued') return 'NOT_QUEUED';
  if (job.available_at && job.available_at !== 'infinity' &&
      Date.parse(job.available_at) > now) return 'NOT_YET_AVAILABLE';
  if (job.available_at === 'infinity' || job.available_at == null) return 'AVAILABILITY_NOT_NORMALIZED';
  if (!(job.attempts < job.max_attempts)) return 'RETRY_BUDGET_EXHAUSTED';
  if (!build) return 'BUILD_MISSING';
  if (course?.status === 'archived') return 'COURSE_ARCHIVED';
  // The Nov 6, 2026 guard: exactly 'false' authorizes a paid worker claim.
  if (build.profile?.ownerPaused !== false) {
    return build.profile?.ownerPaused === true ? 'OWNER_PAUSED' : 'OWNER_PAUSED_NOT_EXPLICIT';
  }
  const autopilot = job.payload?.autopilot ?? null;
  if (role == null) {
    if (autopilot) return 'AUTOPILOT_JOB_REQUIRES_ROLE_CLAIM';
    return null;
  }
  if (!autopilot || autopilot.role !== role) return 'ROLE_MISMATCH';
  return null;
}

export function isClaimable(job, build, course, opts) {
  return claimBlockReason(job, build, course, opts) === null;
}

/**
 * Claim the next job from a fixture/real-shaped queue
 * ({ jobs, buildsById, coursesById }) using the SQL claim's ordering
 * (priority, available_at, created_at, id) and lease semantics.
 * Mutates the claimed job exactly like the SQL claim does.
 */
export function claimNextJob(queue, { workerId, role = null, now = Date.now(), leaseSeconds = 300 } = {}) {
  if (!workerId) throw new Error('WORKER_ID_REQUIRED');
  // Expired-lease sweep, as in the SQL claim.
  for (const j of queue.jobs) {
    if (j.status === 'running' && j.lease_expires_at && Date.parse(j.lease_expires_at) < now) {
      if (j.attempts < j.max_attempts) { j.status = 'queued'; j.lease_owner = null; j.lease_expires_at = null; }
      else { j.status = 'failed'; j.last_error = j.last_error ?? 'lease expired after retry limit'; }
    }
  }
  const candidates = queue.jobs
    .filter((j) => isClaimable(j, queue.buildsById[j.build_id], queue.coursesById[queue.buildsById[j.build_id]?.course_id], { now, role }))
    .sort((a, b) => (a.priority - b.priority) ||
      (Date.parse(a.available_at) - Date.parse(b.available_at)) ||
      (Date.parse(a.created_at) - Date.parse(b.created_at)) ||
      String(a.id).localeCompare(String(b.id)));
  const job = candidates[0] ?? null;
  if (!job) return null;
  job.status = 'running';
  job.attempts += 1;
  job.execution_generation = (job.execution_generation ?? 0) + 1;
  job.lease_owner = workerId;
  job.heartbeat_at = new Date(now).toISOString();
  job.lease_expires_at = new Date(now + leaseSeconds * 1000).toISOString();
  return job;
}

/**
 * Submit a build through the canonical path. `queue` is the
 * UltimateJobQueue-shaped object ({ enqueue(buildId, payload) }) whose
 * enqueue already dedupes an active course_build job per build — that
 * dedupe, keyed by build, is what makes submission idempotent: a repeat
 * submit with the same (or any) idempotency key returns the existing
 * active job instead of enqueueing a second one.
 */
export async function submitCourseBuild({ queue, buildId, payload = {}, idempotencyKey, requestedBy = null }) {
  if (!queue || typeof queue.enqueue !== 'function') throw new Error('CANONICAL_QUEUE_REQUIRED');
  if (!buildId) throw new Error('BUILD_ID_REQUIRED');
  if (!idempotencyKey) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  const stamped = {
    ...payload,
    __canonical: { service: CANONICAL_SERVICE_ID, idempotencyKey, requestedBy, queue: CANONICAL_BUILDER.queueTables[1] },
  };
  const job = await queue.enqueue(buildId, stamped);
  if (!job) throw new Error('ULTIMATE_JOB_NOT_PERSISTED');
  const priorKey = job.payload?.__canonical?.idempotencyKey;
  return {
    job,
    deduplicated: Boolean(priorKey && priorKey !== idempotencyKey) || job.__deduplicated === true,
    canonicalPath: CANONICAL_BUILDER.api,
  };
}

/* ------------------------------------------------------------------ */
/* Stranded-job classification (the 70 queued rows frozen since Nov 9) */
/* ------------------------------------------------------------------ */

/**
 * Classify one stranded ultimate_build_jobs row. Pure and deterministic:
 * the same input always yields the same disposition, so re-running the
 * classifier (or applying its SQL twice) is a no-op — idempotent.
 *
 * ctx: { buildsById, coursesById, jobsById, repairReceiptIds:Set, now }
 * Dispositions: 'resume' (worker restart picks it up, reason says what
 * unblocks it) or 'write_off' (terminal, with a recorded reason; the SQL
 * builder below moves it to failed with the reason in last_error).
 */
export function classifyStrandedJob(job, ctx = {}) {
  const { buildsById = {}, coursesById = {}, jobsById = {}, repairReceiptIds = null } = ctx;
  const done = (disposition, reason) => ({ jobId: job.id, buildId: job.build_id, disposition, reason });
  if (job.status !== 'queued') return done('not_stranded', 'NOT_QUEUED');
  const build = buildsById[job.build_id];
  if (!build) return done('write_off', 'BUILD_MISSING');
  const course = coursesById[build.course_id];
  if (course?.status === 'archived' || build.status === 'archived') return done('write_off', 'COURSE_ARCHIVED');
  if (build.status === 'published') return done('write_off', 'BUILD_ALREADY_PUBLISHED');
  if (job.max_attempts >= 1 && job.attempts >= job.max_attempts) return done('write_off', 'RETRY_BUDGET_EXHAUSTED');
  const autopilot = job.payload?.autopilot ?? null;
  if (autopilot?.prerequisiteJobId) {
    const pre = jobsById[autopilot.prerequisiteJobId];
    if (!pre) return done('write_off', 'PREREQUISITE_MISSING');
    if (pre.status === 'failed' || pre.status === 'cancelled') {
      // A failed stage whose PARIS repair receipt is missing or dangling can
      // never resume (the Nov 8–9 deadlock) — write the dependent off with
      // that reason instead of leaving it queued forever.
      const receiptId = pre.monitor?.repairId ?? null;
      if (!receiptId || (repairReceiptIds && !repairReceiptIds.has(receiptId))) {
        return done('write_off', 'PREREQUISITE_FAILED_REPAIR_RECEIPT_MISSING');
      }
      return done('write_off', 'PREREQUISITE_TERMINAL');
    }
    if (pre.status !== 'completed') return done('resume', 'PREREQUISITE_PENDING');
  }
  if (build.profile?.ownerPaused === true) return done('resume', 'OWNER_PAUSED_AWAITS_EXPLICIT_RESUME');
  if (build.profile?.ownerPaused === undefined) return done('resume', 'LEGACY_PROFILE_NORMALIZED_BY_UNFREEZE_MIGRATION');
  if (job.available_at == null || job.available_at === 'infinity') return done('resume', 'AVAILABILITY_NORMALIZED_BY_UNFREEZE_MIGRATION');
  return done('resume', 'CLAIMABLE_AFTER_WORKER_RESTART');
}

export function classifyStrandedJobs(jobs, ctx = {}) {
  const jobsById = { ...(ctx.jobsById ?? {}) };
  for (const j of jobs) jobsById[j.id] = j;
  return jobs.map((j) => classifyStrandedJob(j, { ...ctx, jobsById }));
}

/**
 * SQL the parent applies in the production SQL editor (no production
 * writes from code). Write-offs are guarded on status='queued', so
 * applying the script twice changes nothing the second time.
 */
export function buildDispositionSql(classifications) {
  const lines = [
    '-- Stranded ultimate_build_jobs disposition — generated by',
    '-- lib/course-builder/canonical-service.mjs (Item 6). Idempotent:',
    '-- every UPDATE is guarded on status=\'queued\'. Resume rows need no',
    '-- write: the unfreeze migration + worker restart picks them up.',
    'begin;',
  ];
  for (const c of classifications) {
    if (c.disposition !== 'write_off') continue;
    lines.push(
      `update public.ultimate_build_jobs set status='failed', lease_owner=null, lease_expires_at=null, ` +
      `last_error='STRANDED_WRITE_OFF:${c.reason}', updated_at=clock_timestamp() ` +
      `where id='${c.jobId}' and status='queued';`);
  }
  lines.push('commit;');
  return lines.join('\n') + '\n';
}

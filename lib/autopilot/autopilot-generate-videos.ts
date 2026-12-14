#!/usr/bin/env tsx
/**
 * AUTOPILOT VIDEO GENERATION — the out-of-band batch driver for the canonical
 * lesson-video queue.
 *
 * What this module is:
 *   The command-line peer of POST /api/internal/videos/process-queue. The HTTP
 *   route is how the deployed admin app drains the queue on the cron
 *   scheduler's kick; this module is how an operator shell, a CI job, or any
 *   non-Next host drains the same queue with the same rules. Both drivers
 *   share one pipeline and one set of contracts:
 *
 *     work items   public.video_jobs rows in a claimable state, created by
 *                  createJob() in lib/video/job-queue.ts (Course Builder /
 *                  Studio authoring is the producer; this driver never
 *                  invents work).
 *     claim        the claim_video_jobs RPC — Postgres owns the concurrency
 *                  boundary (FOR UPDATE SKIP LOCKED + a per-job lease), so
 *                  this driver and the HTTP route can run at the same time
 *                  without ever rendering the same asset twice.
 *     process      processClaimedVideoJob() in lib/video/process-video-job.ts
 *                  — storyboard (media-director) → narration (edge-tts) →
 *                  Remotion render → Supabase upload → media + instructional
 *                  quality gates. The processor records its own outcome on
 *                  the job row (markComplete / markCandidate / markFailed).
 *     finalize     finalizeUnifiedCourseBuildWithClient() per affected
 *                  course, exactly as the HTTP route does after a batch.
 *
 * Safety gates shared with the HTTP route:
 *   - The global Course Builder generation control (pause + allowlist) is
 *     honored before any claim.
 *   - A course whose generation_paused flag is set (or that no longer
 *     exists) is never claimed.
 *   - Jobs are processed sequentially: one Chromium compositor per process
 *     is the render-capacity rule the HTTP route documents, and a CLI batch
 *     obeys the same rule.
 *
 * Failure contract:
 *   - A job whose processor throws has its failure recorded on the job row
 *     (the processor's own markFailed runs first; this driver re-asserts it
 *     through markFailed, whose lease guard makes the second write a no-op
 *     when the first already landed) and the batch CONTINUES with the next
 *     job. One bad lesson never strands the rest of the queue.
 *   - Infrastructure failures that prevent claiming at all (missing Supabase
 *     credentials, claim RPC error, unreadable generation control) are
 *     thrown to the caller — loudly. This module never exits the process
 *     and never swallows an error silently; the CLI entry point at the
 *     bottom reports through the logger and sets process.exitCode.
 *
 * CLI usage:
 *   pnpm tsx lib/autopilot/autopilot-generate-videos.ts [--course-id <uuid>]
 *                                                       [--max-jobs <n>]
 *                                                       [--lease-seconds <n>]
 *   Requires NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and
 *   SUPABASE_SERVICE_ROLE_KEY in the environment, like every other trusted
 *   CLI worker in this repo (see createAdminClient in lib/supabase/admin.ts).
 */

import { pathToFileURL } from 'node:url';

import type { SupabaseClient } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import type { VideoJob } from '@/lib/video/job-queue';

/** claim_video_jobs rejects p_limit outside 1..4 (see the migration). */
const CLAIM_BATCH_LIMIT = 4;

/** Default total jobs claimed per run when --max-jobs is not supplied. */
const DEFAULT_MAX_JOBS = 4;

/**
 * Default render lease, mirroring COURSE_MEDIA_RENDER_LEASE_SECONDS in
 * lib/course-factory/media-manager.ts (the value the HTTP route claims
 * with). The default dependency loader reads the constant from that module
 * so the two drivers cannot drift; this literal is only the fallback if
 * that module cannot be loaded.
 */
const FALLBACK_RENDER_LEASE_SECONDS = 3600;

export interface AutopilotVideoGenerationOptions {
  /** Restrict the run to one course. Null/undefined drains every eligible course. */
  courseId?: string | null;
  /** Total cap on jobs claimed across the whole run. Defaults to 4. */
  maxJobs?: number;
  /** Lease seconds handed to claim_video_jobs (RPC bounds: 60..3600). */
  leaseSeconds?: number;
}

export type AutopilotVideoJobOutcome = {
  jobId: string;
  courseId: string;
  lessonId: string;
  outcome: 'completed' | 'failed';
  error?: string;
};

export interface AutopilotVideoGenerationSummary {
  claimed: number;
  completed: number;
  failed: number;
  jobResults: AutopilotVideoJobOutcome[];
  finalizedCourseIds: string[];
  /**
   * Set when the run intentionally claimed nothing:
   * 'course-builder-generation-paused' | 'course-generation-paused' |
   * 'queue-empty'.
   */
  skippedReason?: string;
  /** Non-fatal errors (failure-recording, course finalization) by code. */
  errors: string[];
}

/**
 * The provider boundary. Every external effect the runner has goes through
 * one of these functions so unit tests can substitute the boundary without
 * a database, a renderer, or a network.
 */
export interface AutopilotVideoGenerationDeps {
  createClient: () => SupabaseClient<any>;
  getGenerationControl: (
    db: SupabaseClient<any>,
  ) => Promise<{ paused: boolean; allowedCourseIds: string[] }>;
  listPendingCourseIds: (db: SupabaseClient<any>) => Promise<string[]>;
  isCourseGenerationPaused: (db: SupabaseClient<any>, courseId: string) => Promise<boolean>;
  claimJobs: (
    db: SupabaseClient<any>,
    input: { limit: number; courseId: string; leaseSeconds: number },
  ) => Promise<VideoJob[]>;
  processJob: (job: VideoJob) => Promise<void>;
  recordFailure: (job: VideoJob, message: string) => Promise<void>;
  finalizeCourse: (db: SupabaseClient<any>, courseId: string) => Promise<void>;
  defaultLeaseSeconds: number;
}

async function loadDefaultDeps(): Promise<AutopilotVideoGenerationDeps> {
  // The heavy, server-only-bearing modules are imported lazily, the same
  // pattern platform-autopilot.ts uses for the code-repair tick: importing
  // this module (e.g. from a test) must not drag the Remotion render graph
  // into the importer.
  const [{ getCourseBuilderGenerationControl }, mediaManager] = await Promise.all([
    import('@/lib/ultimate-course-builder/core/generation-control'),
    import('@/lib/course-factory/media-manager').catch(() => null),
  ]);
  const leaseFromMediaManager =
    mediaManager && typeof mediaManager.COURSE_MEDIA_RENDER_LEASE_SECONDS === 'number'
      ? mediaManager.COURSE_MEDIA_RENDER_LEASE_SECONDS
      : FALLBACK_RENDER_LEASE_SECONDS;

  return {
    createClient: () => createAdminClient(),
    getGenerationControl: (db) => getCourseBuilderGenerationControl(db),
    listPendingCourseIds: async (db) => {
      // Same claimable-work predicate the process-queue route uses: queued
      // jobs, rendering jobs whose lease has expired, and complete jobs
      // whose durable candidate was never quality-reviewed.
      const nowIso = new Date().toISOString();
      const { data, error } = await db
        .from('video_jobs')
        .select('course_id')
        .or(
          `status.eq.queued,and(status.eq.rendering,lease_expires_at.lte.${nowIso}),and(status.eq.complete,review_status.eq.not_ready)`,
        );
      if (error) {
        throw new Error(`Unable to inspect pending video work: ${error.message}`);
      }
      return [
        ...new Set(
          (data ?? []).map((row) => row.course_id as string).filter(Boolean),
        ),
      ];
    },
    isCourseGenerationPaused: async (db, courseId) => {
      const { data, error } = await db
        .from('courses')
        .select('generation_paused')
        .eq('id', courseId)
        .maybeSingle();
      if (error) {
        throw new Error(`Unable to inspect course generation state: ${error.message}`);
      }
      // A missing course row is treated as paused, matching the route.
      return !data || data.generation_paused === true;
    },
    claimJobs: async (db, { limit, courseId, leaseSeconds }) => {
      const { data, error } = await db.rpc('claim_video_jobs', {
        p_limit: limit,
        p_course_id: courseId,
        p_lease_seconds: leaseSeconds,
      });
      if (error) {
        throw new Error(`Unable to claim the video queue: ${error.message}`);
      }
      return (data ?? []) as VideoJob[];
    },
    processJob: async (job) => {
      const { processClaimedVideoJob } = await import('@/lib/video/process-video-job');
      await processClaimedVideoJob(job);
    },
    recordFailure: async (job, message) => {
      const { markFailed } = await import('@/lib/video/job-queue');
      await markFailed(job.id, message, { provider: 'autopilot-video' }, job.lease_token);
    },
    finalizeCourse: async (db, courseId) => {
      const { finalizeUnifiedCourseBuildWithClient } = await import(
        '@/lib/course-builder/build-lifecycle'
      );
      await finalizeUnifiedCourseBuildWithClient({ db, courseId });
    },
    defaultLeaseSeconds: leaseFromMediaManager,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Claim and process one batch of pending video-generation jobs.
 *
 * Throws only for infrastructure failures that prevent any work from being
 * claimed (client creation, generation-control read, pending-work scan, or
 * the claim RPC). Per-job failures never throw: they are recorded on the
 * job row and reported in the returned summary.
 */
export async function runAutopilotVideoGeneration(
  options: AutopilotVideoGenerationOptions = {},
  injectedDeps?: AutopilotVideoGenerationDeps,
): Promise<AutopilotVideoGenerationSummary> {
  const deps = injectedDeps ?? (await loadDefaultDeps());
  const maxJobs = Math.max(1, Math.trunc(options.maxJobs ?? DEFAULT_MAX_JOBS));
  const leaseSeconds = options.leaseSeconds ?? deps.defaultLeaseSeconds;

  const summary: AutopilotVideoGenerationSummary = {
    claimed: 0,
    completed: 0,
    failed: 0,
    jobResults: [],
    finalizedCourseIds: [],
    errors: [],
  };

  const db = deps.createClient();
  const control = await deps.getGenerationControl(db);

  // ── Resolve the eligible course set under the generation gates ──────────
  let candidateCourseIds: string[];
  if (options.courseId) {
    if (control.paused && !control.allowedCourseIds.includes(options.courseId)) {
      summary.skippedReason = 'course-builder-generation-paused';
      return summary;
    }
    if (await deps.isCourseGenerationPaused(db, options.courseId)) {
      summary.skippedReason = 'course-generation-paused';
      return summary;
    }
    candidateCourseIds = [options.courseId];
  } else {
    const pendingCourseIds = await deps.listPendingCourseIds(db);
    const scoped = control.paused
      ? pendingCourseIds.filter((id) => control.allowedCourseIds.includes(id))
      : pendingCourseIds;
    candidateCourseIds = [];
    for (const courseId of scoped) {
      if (!(await deps.isCourseGenerationPaused(db, courseId))) {
        candidateCourseIds.push(courseId);
      }
    }
    if (candidateCourseIds.length === 0) {
      summary.skippedReason = control.paused ? 'course-builder-generation-paused' : 'queue-empty';
      return summary;
    }
  }

  // ── Claim, course by course, up to the run cap ──────────────────────────
  // Claiming per course (never one unscoped claim) is what stops a large
  // paused backlog from consuming renderer capacity; the pause flags above
  // were just resolved per course for the same reason.
  const claimedJobs: VideoJob[] = [];
  for (const courseId of candidateCourseIds) {
    const remaining = maxJobs - claimedJobs.length;
    if (remaining <= 0) break;
    const batch = await deps.claimJobs(db, {
      limit: Math.min(CLAIM_BATCH_LIMIT, remaining),
      courseId,
      leaseSeconds,
    });
    claimedJobs.push(...batch);
  }
  summary.claimed = claimedJobs.length;
  if (claimedJobs.length === 0) {
    summary.skippedReason = 'queue-empty';
    return summary;
  }

  // ── Process sequentially; a failure lands on its job and the batch goes on ──
  for (const job of claimedJobs) {
    try {
      await deps.processJob(job);
      summary.completed += 1;
      summary.jobResults.push({
        jobId: job.id,
        courseId: job.course_id,
        lessonId: job.lesson_id,
        outcome: 'completed',
      });
    } catch (error) {
      const message = errorMessage(error);
      summary.failed += 1;
      summary.jobResults.push({
        jobId: job.id,
        courseId: job.course_id,
        lessonId: job.lesson_id,
        outcome: 'failed',
        error: message,
      });
      logger.error('[autopilot-generate-videos] Video job failed', error, {
        jobId: job.id,
        courseId: job.course_id,
        lessonId: job.lesson_id,
      });
      // The processor records its own failures via markFailed before
      // rethrowing; this re-assertion covers failures raised before that
      // handler engages. markFailed's lease guard makes the write a no-op
      // when the outcome is already recorded, so this cannot double-count.
      try {
        await deps.recordFailure(job, message);
      } catch (recordError) {
        summary.errors.push(
          `failure_record_failed:${job.id}:${errorMessage(recordError)}`,
        );
        logger.error(
          '[autopilot-generate-videos] Unable to record video job failure',
          recordError,
          { jobId: job.id },
        );
      }
    }
  }

  // ── Finalize each affected course build, as the HTTP route does ────────
  const affectedCourseIds = [...new Set(claimedJobs.map((job) => job.course_id))];
  for (const courseId of affectedCourseIds) {
    try {
      await deps.finalizeCourse(db, courseId);
      summary.finalizedCourseIds.push(courseId);
    } catch (error) {
      summary.errors.push(`course_finalization_failed:${courseId}:${errorMessage(error)}`);
      logger.error('[autopilot-generate-videos] Course finalization failed', error, {
        courseId,
      });
    }
  }

  return summary;
}

// ── CLI entry point ─────────────────────────────────────────────────────────
// Importing this module (tests, tooling) runs nothing. Direct execution
// runs one batch and reports the summary through the logger; a fatal error
// or any failed job sets process.exitCode — this file never calls
// process.exit, so in-flight work is never cut off mid-write.

export function parseAutopilotVideoCliArgs(argv: string[]): AutopilotVideoGenerationOptions {
  const options: AutopilotVideoGenerationOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === '--course-id' && next) {
      options.courseId = next;
      index += 1;
    } else if (arg === '--max-jobs' && next) {
      const parsed = Number(next);
      if (Number.isFinite(parsed)) options.maxJobs = parsed;
      index += 1;
    } else if (arg === '--lease-seconds' && next) {
      const parsed = Number(next);
      if (Number.isFinite(parsed)) options.leaseSeconds = parsed;
      index += 1;
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseAutopilotVideoCliArgs(process.argv.slice(2));
  const summary = await runAutopilotVideoGeneration(options);
  logger.info('[autopilot-generate-videos] Batch complete', { ...summary });
  if (summary.failed > 0 || summary.errors.length > 0) {
    process.exitCode = 1;
  }
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error) => {
    logger.error(
      '[autopilot-generate-videos] Fatal error before the batch could run',
      error instanceof Error ? error : new Error(String(error)),
    );
    process.exitCode = 1;
  });
}

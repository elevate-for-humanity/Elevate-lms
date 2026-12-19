import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  parseAutopilotVideoCliArgs,
  runAutopilotVideoGeneration,
  type AutopilotVideoGenerationDeps,
} from '@/lib/autopilot/autopilot-generate-videos';
import type { VideoJob } from '@/lib/video/job-queue';

const COURSE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COURSE_ID = '22222222-2222-4222-8222-222222222222';

function makeJob(overrides: Partial<VideoJob> = {}): VideoJob {
  return {
    id: 'job-1',
    lesson_id: 'lesson-1',
    course_id: COURSE_ID,
    status: 'rendering',
    asset_kind: 'lesson',
    asset_key: null,
    video_url: null,
    audio_url: null,
    error_message: null,
    retry_count: 0,
    last_provider: null,
    last_provider_model: null,
    last_failure_at: null,
    scene_count: null,
    duration_seconds: null,
    lesson_title: 'Lesson One',
    script: 'Narration script',
    bullet_points: [],
    scene_data: null,
    queued_at: new Date().toISOString(),
    started_at: new Date().toISOString(),
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    lease_token: 'lease-token-1',
    lease_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    heartbeat_at: new Date().toISOString(),
    failure_class: null,
    next_retry_at: null,
    dead_lettered_at: null,
    review_status: 'not_ready',
    previous_video_url: null,
    quality_evidence: null,
    procedure_schema: null,
    ...overrides,
  } as VideoJob;
}

function makeDeps(overrides: Partial<AutopilotVideoGenerationDeps> = {}): AutopilotVideoGenerationDeps {
  const jobs = [makeJob()];
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createClient: () => ({}) as any,
    getGenerationControl: vi.fn(async () => ({ paused: false, allowedCourseIds: [] })),
    listPendingCourseIds: vi.fn(async () => [COURSE_ID]),
    isCourseGenerationPaused: vi.fn(async () => false),
    claimJobs: vi.fn(async () => jobs),
    processJob: vi.fn(async () => undefined),
    recordFailure: vi.fn(async () => undefined),
    finalizeCourse: vi.fn(async () => undefined),
    defaultLeaseSeconds: 3600,
    ...overrides,
  };
}

describe('runAutopilotVideoGeneration', () => {
  it('claims a pending item and processes it through the provider boundary', async () => {
    const job = makeJob();
    const deps = makeDeps({ claimJobs: vi.fn(async () => [job]) });

    const summary = await runAutopilotVideoGeneration({}, deps);

    expect(deps.listPendingCourseIds).toHaveBeenCalledTimes(1);
    expect(deps.claimJobs).toHaveBeenCalledWith(expect.anything(), {
      limit: 4,
      courseId: COURSE_ID,
      leaseSeconds: 3600,
    });
    expect(deps.processJob).toHaveBeenCalledTimes(1);
    expect(deps.processJob).toHaveBeenCalledWith(job);
    expect(summary).toMatchObject({ claimed: 1, completed: 1, failed: 0 });
    expect(summary.jobResults).toEqual([
      { jobId: job.id, courseId: COURSE_ID, lessonId: job.lesson_id, outcome: 'completed' },
    ]);
    expect(deps.finalizeCourse).toHaveBeenCalledTimes(1);
    expect(deps.finalizeCourse).toHaveBeenCalledWith(expect.anything(), COURSE_ID);
    expect(summary.finalizedCourseIds).toEqual([COURSE_ID]);
  });

  it('records a provider failure on the item and continues the batch', async () => {
    const jobs = [
      makeJob({ id: 'job-1', lesson_id: 'lesson-1' }),
      makeJob({ id: 'job-2', lesson_id: 'lesson-2', lease_token: 'lease-token-2' }),
      makeJob({ id: 'job-3', lesson_id: 'lesson-3', lease_token: 'lease-token-3' }),
    ];
    const processedOrder: string[] = [];
    const deps = makeDeps({
      claimJobs: vi.fn(async () => jobs),
      processJob: vi.fn(async (job: VideoJob) => {
        processedOrder.push(job.id);
        if (job.id === 'job-2') throw new Error('Runway provider exploded');
      }),
    });

    const summary = await runAutopilotVideoGeneration({}, deps);

    // The failure did not kill the batch: job-3 was processed after job-2.
    expect(processedOrder).toEqual(['job-1', 'job-2', 'job-3']);
    expect(summary).toMatchObject({ claimed: 3, completed: 2, failed: 1 });
    expect(deps.recordFailure).toHaveBeenCalledTimes(1);
    expect(deps.recordFailure).toHaveBeenCalledWith(jobs[1], 'Runway provider exploded');
    expect(summary.jobResults[1]).toEqual({
      jobId: 'job-2',
      courseId: COURSE_ID,
      lessonId: 'lesson-2',
      outcome: 'failed',
      error: 'Runway provider exploded',
    });
    expect(summary.errors).toEqual([]);
  });

  it('surfaces a failure-recording error in the summary instead of swallowing it', async () => {
    const job = makeJob();
    const deps = makeDeps({
      claimJobs: vi.fn(async () => [job]),
      processJob: vi.fn(async () => {
        throw new Error('render blew up');
      }),
      recordFailure: vi.fn(async () => {
        throw new Error('database unreachable');
      }),
    });

    const summary = await runAutopilotVideoGeneration({}, deps);

    expect(summary.failed).toBe(1);
    expect(summary.errors).toEqual([`failure_record_failed:${job.id}:database unreachable`]);
  });

  it('reports an empty queue as a summary outcome instead of exiting silently', async () => {
    const deps = makeDeps({ listPendingCourseIds: vi.fn(async () => []) });

    const summary = await runAutopilotVideoGeneration({}, deps);

    expect(summary).toMatchObject({ claimed: 0, completed: 0, failed: 0, skippedReason: 'queue-empty' });
    expect(deps.claimJobs).not.toHaveBeenCalled();
    expect(deps.processJob).not.toHaveBeenCalled();
  });

  it('honors the global generation pause and its allowlist before claiming', async () => {
    const deps = makeDeps({
      getGenerationControl: vi.fn(async () => ({ paused: true, allowedCourseIds: [OTHER_COURSE_ID] })),
    });

    const summary = await runAutopilotVideoGeneration({ courseId: COURSE_ID }, deps);

    expect(summary).toMatchObject({ claimed: 0, skippedReason: 'course-builder-generation-paused' });
    expect(deps.claimJobs).not.toHaveBeenCalled();
  });

  it('skips a course whose own generation flag is paused', async () => {
    const deps = makeDeps({ isCourseGenerationPaused: vi.fn(async () => true) });

    const summary = await runAutopilotVideoGeneration({ courseId: COURSE_ID }, deps);

    expect(summary).toMatchObject({ claimed: 0, skippedReason: 'course-generation-paused' });
    expect(deps.claimJobs).not.toHaveBeenCalled();
    expect(deps.processJob).not.toHaveBeenCalled();
  });

  it('throws loudly when the claim boundary itself fails', async () => {
    const deps = makeDeps({
      claimJobs: vi.fn(async () => {
        throw new Error('Unable to claim the video queue: rpc exploded');
      }),
    });

    await expect(runAutopilotVideoGeneration({}, deps)).rejects.toThrow(
      'Unable to claim the video queue: rpc exploded',
    );
  });

  it('throws loudly when credentials are missing instead of exiting quietly', async () => {
    const deps = makeDeps({
      createClient: () => {
        throw new Error('MISSING_ENV: SUPABASE_SERVICE_ROLE_KEY is not set');
      },
    });

    await expect(runAutopilotVideoGeneration({}, deps)).rejects.toThrow(
      'MISSING_ENV: SUPABASE_SERVICE_ROLE_KEY is not set',
    );
    expect(deps.claimJobs).not.toHaveBeenCalled();
  });
});

describe('autopilot-generate-videos module contract', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'lib/autopilot/autopilot-generate-videos.ts'),
    'utf8',
  );

  it('contains no process exit call', () => {
    // process.exitCode (report-and-finish) is allowed; terminating the
    // process with process.exit(...) is not.
    expect(source).not.toContain('process.exit(');
  });

  it('contains no env-gated silent-skip branch', () => {
    expect(source).not.toContain('Exits gracefully');
    expect(source).not.toMatch(/if \(!.*API_KEY.*\) \{\s*return/);
  });

  it('drives the canonical queue contracts', () => {
    expect(source).toContain('claim_video_jobs');
    expect(source).toContain('processClaimedVideoJob');
    expect(source).toContain('markFailed');
  });
});

describe('parseAutopilotVideoCliArgs', () => {
  it('parses course, batch, and lease flags', () => {
    expect(
      parseAutopilotVideoCliArgs(['--course-id', COURSE_ID, '--max-jobs', '2', '--lease-seconds', '900']),
    ).toEqual({ courseId: COURSE_ID, maxJobs: 2, leaseSeconds: 900 });
  });

  it('ignores unknown and malformed flags', () => {
    expect(parseAutopilotVideoCliArgs(['--nope', '--max-jobs', 'abc'])).toEqual({});
  });
});

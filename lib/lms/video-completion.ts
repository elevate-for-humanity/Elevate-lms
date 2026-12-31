/**
 * Lesson video completion threshold (owner ruling, Elizabeth, Dec 24, 2026):
 * a lesson watched effectively in full counts COMPLETE.
 *
 * Two kinds of watch evidence exist in production, and they can disagree —
 * the exhibit proved it. Kimberly Pritchett's Lesson 1 ("Your Bookkeeping
 * Exam-Preparation Journey", 596f61b6) sat at lesson_progress
 * progress_percent = 99, progress_seconds = 340.903 of a 342.433-second
 * timeline (99.49% watched), while her learner_video_progress row for the
 * same lesson read 0% / not completed — and the completion gate read only
 * the 0% table, additionally requiring the player's own `completed` flag
 * (which flips only when every in-video check question is attempted).
 *
 * The ruling, implemented here:
 * - Percent evidence (learner_video_progress.progress_percent) must meet
 *   the lesson's required watch percent — platform default 95 — with any
 *   configured requirement capped at 98: no lesson may demand more than
 *   effectively-in-full. The player's `completed` flag is sufficient but
 *   no longer necessary.
 * - Seconds evidence (lesson_progress.progress_seconds against the
 *   lesson's real duration) must reach 98% of the duration. Percent alone
 *   is never promoted on the seconds path, because the watch-evidence
 *   rollup caps lesson_progress.progress_percent at 99 by design.
 *
 * What this does NOT change: standalone quiz / checkpoint / exam lessons
 * still require a passing checkpoint_scores row, and the workbook,
 * simulation, required-work, OJT, competency and checkpoint gates in the
 * completion route are untouched. The in-video check questions are
 * formative prompts inside the video; they are not a separate scored
 * assessment, and per the ruling they no longer hold a fully-watched
 * lesson incomplete.
 */
export const VIDEO_EFFECTIVE_COMPLETION_PERCENT = 98;
export const VIDEO_DEFAULT_REQUIRED_WATCH_PERCENT = 95;

/**
 * The percent evidence bar for a lesson: its configured required watch
 * percent when set (capped at the ruling's 98), otherwise the platform
 * default of 95.
 */
export function effectiveRequiredWatchPercent(configured: unknown): number {
  const value = Number(configured);
  if (!Number.isFinite(value) || value <= 0) return VIDEO_DEFAULT_REQUIRED_WATCH_PERCENT;
  return Math.min(value, VIDEO_EFFECTIVE_COMPLETION_PERCENT);
}

/** True when the measured watch percent satisfies the percent-evidence bar. */
export function isVideoEffectivelyComplete(
  progressPercent: unknown,
  configuredRequiredWatchPercent?: unknown,
): boolean {
  const watched = Number(progressPercent);
  if (!Number.isFinite(watched)) return false;
  return watched >= effectiveRequiredWatchPercent(configuredRequiredWatchPercent);
}

/** Real duration of a lesson's video from its authored timeline, if known. */
export function lessonDurationSeconds(contentJson: unknown): number | null {
  const root = (contentJson ?? {}) as Record<string, any>;
  const scenes = root?.experience?.instructionalTimeline?.scenes;
  if (Array.isArray(scenes)) {
    let max = 0;
    for (const scene of scenes) {
      const end = Number(scene?.endTime);
      if (Number.isFinite(end) && end > max) max = end;
    }
    if (max > 0) return max;
  }
  const filmDuration = Number(root?.film?.durationSeconds);
  if (Number.isFinite(filmDuration) && filmDuration > 0) return filmDuration;
  return null;
}

/**
 * Clamp checkpoint timestamps to the lesson's real video duration.
 *
 * Authored timelines can place a checkpoint past the end of the rendered
 * film (the Business & Entrepreneurship course shipped every timeline
 * checkpoint at t=300s against films of 197–244s). The player only fires a
 * checkpoint while the playhead is within 0.75s of its timestamp, so an
 * out-of-range checkpoint can never be presented: the lesson's checkpoint
 * set never completes and the player's own completion trigger never fires.
 * Clamping to one second before the end keeps every checkpoint reachable
 * without dropping the check or weakening the completion rule. When the
 * duration is unknown the checkpoints pass through unchanged.
 */
export function clampCheckpointsToDuration<T extends { timestamp: number }>(
  checkpoints: T[],
  durationSeconds: number | null | undefined,
): T[] {
  if (!durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 1) {
    return checkpoints;
  }
  const maxTimestamp = Math.max(0, durationSeconds - 1);
  return checkpoints.map((checkpoint) =>
    checkpoint.timestamp > maxTimestamp
      ? { ...checkpoint, timestamp: maxTimestamp }
      : checkpoint,
  );
}

/** True when watched seconds reach 98% of the lesson's real duration. */
export function isSecondsEvidenceEffectivelyComplete(
  progressSeconds: unknown,
  durationSeconds: unknown,
): boolean {
  const watched = Number(progressSeconds);
  const duration = Number(durationSeconds);
  if (!Number.isFinite(watched) || !Number.isFinite(duration) || duration <= 0) return false;
  return watched >= (VIDEO_EFFECTIVE_COMPLETION_PERCENT / 100) * duration;
}

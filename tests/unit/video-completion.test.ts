import { describe, expect, it } from 'vitest';
import {
  VIDEO_EFFECTIVE_COMPLETION_PERCENT,
  clampCheckpointsToDuration,
  effectiveRequiredWatchPercent,
  isSecondsEvidenceEffectivelyComplete,
  isVideoEffectivelyComplete,
  lessonDurationSeconds,
} from '../../lib/lms/video-completion';

describe('video completion threshold (owner ruling, Dec 24 2026)', () => {
  it('exhibit: 99% percent evidence counts complete even when configured at 100', () => {
    // Kimberly Pritchett Lesson 1: 340.9 / 343 seconds = 99.4%, stored as 99.
    expect(isVideoEffectivelyComplete(99, 100)).toBe(true);
    expect(isVideoEffectivelyComplete(99)).toBe(true);
  });

  it('exhibit: seconds evidence — 340.903 of 342.433 seconds counts complete', () => {
    expect(isSecondsEvidenceEffectivelyComplete(340.903, 342.433)).toBe(true);
  });

  it('seconds evidence requires 98% of the real duration', () => {
    expect(VIDEO_EFFECTIVE_COMPLETION_PERCENT).toBe(98);
    expect(isSecondsEvidenceEffectivelyComplete(335.6, 342.433)).toBe(true); // 98.0%
    expect(isSecondsEvidenceEffectivelyComplete(330, 342.433)).toBe(false); // 96.4%
    expect(isSecondsEvidenceEffectivelyComplete(340.903, null)).toBe(false);
    expect(isSecondsEvidenceEffectivelyComplete(340.903, 0)).toBe(false);
  });

  it('percent evidence: platform default is 95, configured values are capped at 98', () => {
    expect(effectiveRequiredWatchPercent(undefined)).toBe(95);
    expect(effectiveRequiredWatchPercent(0)).toBe(95);
    expect(effectiveRequiredWatchPercent(100)).toBe(98);
    expect(effectiveRequiredWatchPercent(80)).toBe(80);
    expect(isVideoEffectivelyComplete(95)).toBe(true);
    expect(isVideoEffectivelyComplete(94)).toBe(false);
    expect(isVideoEffectivelyComplete(97, 100)).toBe(false);
    expect(isVideoEffectivelyComplete(82, 80)).toBe(true);
  });

  it('missing or unreadable progress never completes', () => {
    expect(isVideoEffectivelyComplete(null)).toBe(false);
    expect(isVideoEffectivelyComplete(undefined)).toBe(false);
    expect(isVideoEffectivelyComplete('abc')).toBe(false);
    expect(isVideoEffectivelyComplete(0)).toBe(false);
  });

  it('checkpoints beyond the film duration are clamped back inside it', () => {
    // Exhibit: ESB v2 Orientation — checkpoint authored at t=300 against a
    // 243.7-second film; unreachable, so the checkpoint could never fire.
    const checkpoints = [{ id: 'q1', timestamp: 300, type: 'quiz' as const }];
    const clamped = clampCheckpointsToDuration(checkpoints, 243.7);
    expect(clamped).toHaveLength(1);
    expect(clamped[0].timestamp).toBeCloseTo(242.7);
    expect(clamped[0].id).toBe('q1');
  });

  it('in-range checkpoints pass through untouched; unknown duration is a no-op', () => {
    const checkpoints = [
      { id: 'a', timestamp: 120 },
      { id: 'b', timestamp: 300 },
    ];
    expect(clampCheckpointsToDuration(checkpoints, 373.1)).toEqual(checkpoints);
    expect(clampCheckpointsToDuration(checkpoints, null)).toEqual(checkpoints);
    expect(clampCheckpointsToDuration(checkpoints, undefined)).toEqual(checkpoints);
    expect(clampCheckpointsToDuration(checkpoints, 0)).toEqual(checkpoints);
  });

  it('duration comes from the authored timeline scenes, else the film record', () => {
    expect(
      lessonDurationSeconds({
        experience: {
          instructionalTimeline: { scenes: [{ endTime: 100 }, { endTime: 342.433 }] },
        },
      }),
    ).toBe(342.433);
    expect(lessonDurationSeconds({ film: { durationSeconds: 200 } })).toBe(200);
    expect(lessonDurationSeconds({})).toBeNull();
    expect(lessonDurationSeconds(null)).toBeNull();
  });
});

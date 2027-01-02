/*
 * Regression test for INSTRUCTIONAL_QUALITY_FAILED error in lesson_film_render
 * This test ensures that narration quality checks properly validate scenes
 * and prevent jobs from becoming claimable when critical issues exist.
 */
import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality.ts';

describe('Narration Quality Regression Test', () => {
  test('should fail when words per minute is out of range', () => {
    const metrics = {
      wordsPerMinute: { value: 100, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('PACE_OUT_OF_RANGE');
  });

  test('should fail when robotic cadence is too high', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.3, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('ROBOTIC_CADENCE');
  });

  test('should fail when monotone score is too high', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.4, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('MONOTONE');
  });

  test('should fail when clipped words are present', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 1, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('CLIPPED_WORDS');
  });

  test('should fail when unnatural pauses exceed threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 3, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('UNNATURAL_PAUSES');
  });

  test('should fail when pronunciation failures occur', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: ['word1', 'word2'], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('PRONUNCIATION_FAILURE');
  });

  test('should fail when repeated audio ratio exceeds threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.1, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('REPEATED_AUDIO');
  });

  test('should fail when measurement is incomplete', () => {
    const metrics = {
      wordsPerMinute: { value: null, measured: false },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('NARRATION_MEASUREMENT_INCOMPLETE');
  });

  test('should pass when all criteria are met', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(true);
    expect(result.failures).toHaveLength(0);
  });
});

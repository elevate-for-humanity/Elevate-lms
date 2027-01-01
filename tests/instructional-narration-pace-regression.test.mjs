/*
 * Regression test for narration pace evaluation fix
 * This test ensures that the INSTRUCTIONAL_QUALITY_FAILED error
 * related to narration pace is properly handled and does not block job completion.
 */
import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality.ts';

describe('Narration Pace Evaluation Regression Test', () => {
  test('should pass when wordsPerMinute is within acceptable range', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(true);
    expect(result.failures).not.toContain('PACE_OUT_OF_RANGE');
  });

  test('should fail when wordsPerMinute is below minimum acceptable rate', () => {
    const metrics = {
      wordsPerMinute: { value: 100, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('PACE_OUT_OF_RANGE');
  });

  test('should fail when wordsPerMinute is above maximum acceptable rate', () => {
    const metrics = {
      wordsPerMinute: { value: 160, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('PACE_OUT_OF_RANGE');
  });
});

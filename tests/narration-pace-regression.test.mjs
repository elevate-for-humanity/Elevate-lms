import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality.ts';

// Regression test for INSTRUCTIONAL_QUALITY_FAILED errors related to narration pace
// Specifically targeting: PACE_OUT_OF_RANGE

describe('Narration Pace Quality Evaluation', () => {
  test('should flag words per minute out of acceptable range', () => {
    const metrics = {
      wordsPerMinute: { value: 100, measured: true }, // Below minimum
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

  test('should pass when words per minute is within acceptable range', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true }, // Within range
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
  });
});
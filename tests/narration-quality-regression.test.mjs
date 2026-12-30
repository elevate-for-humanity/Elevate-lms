import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality.ts';

// Regression test for INSTRUCTIONAL_QUALITY_FAILED issues
// Ensures that narration quality checks properly detect and report issues
// that would prevent a lesson from becoming claimable.

describe('Narration Quality Regression Tests', () => {
  test('should detect pace out of range', () => {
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

  test('should detect robotic cadence', () => {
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

  test('should detect monotone', () => {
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

  test('should detect clipped words', () => {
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

  test('should detect unnatural pauses', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.1, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 5, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.01, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('UNNATURAL_PAUSES');
  });

  test('should detect pronunciation failures', () => {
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

  test('should detect repeated audio', () => {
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

  test('should handle incomplete measurements', () => {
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
});
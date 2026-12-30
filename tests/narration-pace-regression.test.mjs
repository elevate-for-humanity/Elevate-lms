import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality.ts';

// Regression test for INSTRUCTIONAL_QUALITY_FAILED due to pace issues
// This test ensures that wordsPerMinute values outside the range [115, 150]
// correctly trigger the PACE_OUT_OF_RANGE failure.

test('narration pace outside acceptable range triggers failure', () => {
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
  
  // Should fail due to pace being out of range
  expect(result.pass).toBe(false);
  expect(result.failures).toContain('PACE_OUT_OF_RANGE');
});

test('narration pace within acceptable range passes', () => {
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
  
  // Should pass
  expect(result.pass).toBe(true);
  expect(result.failures).not.toContain('PACE_OUT_OF_RANGE');
});
import { describe, expect, it } from 'vitest';
import { evaluateNarration, type NarrationMetrics } from '@/lib/ultimate-course-builder/quality/narration-quality';

function sample(score: number | null): NarrationMetrics {
  return {
    wordsPerMinute: { measured: true, value: 130 },
    roboticScore: { measured: score !== null, value: score },
    monotoneScore: { measured: true, value: 0.1 },
    clippedWords: { measured: true, value: 0 },
    unnaturalPauseCount: { measured: true, value: 0 },
    pronunciationFailures: { measured: true, value: [] },
    repeatedAudioRatio: { measured: true, value: 0 },
    durationSeconds: { measured: true, value: 60 },
  };
}

describe('Narration cadence', () => {
  it.each([0.15, 0.2])('accepts measured cadence at %s', score => {
    expect(evaluateNarration(sample(score))).toEqual({ pass: true, failures: [], unknown: [] });
  });

  it('rejects a score above the boundary', () => {
    expect(evaluateNarration(sample(0.201))).toEqual({
      pass: false, failures: ['ROBOTIC_CADENCE'], unknown: [],
    });
  });

  it('requires measured cadence and still rejects clipping', () => {
    const metrics = sample(null);
    metrics.clippedWords.value = 1;
    expect(evaluateNarration(metrics)).toEqual({
      pass: false, failures: ['CLIPPED_WORDS', 'NARRATION_MEASUREMENT_INCOMPLETE'], unknown: ['roboticScore'],
    });
  });
});

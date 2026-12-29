import { evaluateNarration } from '../lib/ultimate-course-builder/quality/narration-quality';

describe('Narration Quality Evaluation', () => {
  it('should pass when all metrics are within acceptable ranges', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it('should fail when words per minute is out of range', () => {
    const metrics = {
      wordsPerMinute: { value: 100, measured: true },
      roboticScore: { value: 0.2, measured: true },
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

  it('should fail when robotic score exceeds threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.4, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('ROBOTIC_CADENCE');
  });

  it('should fail when monotone score exceeds threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
      monotoneScore: { value: 0.4, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('MONOTONE');
  });

  it('should fail when clipped words are present', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 1, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('CLIPPED_WORDS');
  });

  it('should fail when unnatural pauses exceed threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 5, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('UNNATURAL_PAUSES');
  });

  it('should fail when pronunciation failures occur', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: ['word1', 'word2'], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('PRONUNCIATION_FAILURE');
  });

  it('should fail when repeated audio ratio exceeds threshold', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: true },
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

  it('should fail when any metric is not measured', () => {
    const metrics = {
      wordsPerMinute: { value: 130, measured: true },
      roboticScore: { value: 0.2, measured: false },
      monotoneScore: { value: 0.2, measured: true },
      clippedWords: { value: 0, measured: true },
      unnaturalPauseCount: { value: 1, measured: true },
      pronunciationFailures: { value: [], measured: true },
      repeatedAudioRatio: { value: 0.03, measured: true },
      durationSeconds: { value: 180, measured: true }
    };

    const result = evaluateNarration(metrics);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('NARRATION_MEASUREMENT_INCOMPLETE');
  });
});
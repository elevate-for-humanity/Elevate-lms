import { evaluateNarration } from '../../lib/ultimate-course-builder/quality/narration-quality.ts';

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to pace out of range
export function testPaceOutOfRange() {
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
  if (!result.pass && result.failures.includes('PACE_OUT_OF_RANGE')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to robotic cadence
export function testRoboticCadence() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.3, measured: true }, // Above threshold
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('ROBOTIC_CADENCE')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to monotone
export function testMonotone() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.4, measured: true }, // Above threshold
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('MONOTONE')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to clipped words
export function testClippedWords() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 1, measured: true }, // Above threshold
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('CLIPPED_WORDS')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to unnatural pauses
export function testUnnaturalPauses() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 5, measured: true }, // Above threshold
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('UNNATURAL_PAUSES')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to pronunciation failures
export function testPronunciationFailures() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: ['word1', 'word2'], measured: true }, // Non-empty array
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('PRONUNCIATION_FAILURE')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to repeated audio ratio
export function testRepeatedAudio() {
  const metrics = {
    wordsPerMinute: { value: 130, measured: true },
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.1, measured: true }, // Above threshold
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('REPEATED_AUDIO')) {
    return true;
  }
  return false;
}

// Test case for INSTRUCTIONAL_QUALITY_FAILED due to incomplete measurement
export function testIncompleteMeasurement() {
  const metrics = {
    wordsPerMinute: { value: null, measured: false }, // Not measured
    roboticScore: { value: 0.1, measured: true },
    monotoneScore: { value: 0.2, measured: true },
    clippedWords: { value: 0, measured: true },
    unnaturalPauseCount: { value: 1, measured: true },
    pronunciationFailures: { value: [], measured: true },
    repeatedAudioRatio: { value: 0.01, measured: true },
    durationSeconds: { value: 180, measured: true }
  };

  const result = evaluateNarration(metrics);
  if (!result.pass && result.failures.includes('NARRATION_MEASUREMENT_INCOMPLETE')) {
    return true;
  }
  return false;
}

// Run all tests
export function runAllTests() {
  const tests = [
    testPaceOutOfRange,
    testRoboticCadence,
    testMonotone,
    testClippedWords,
    testUnnaturalPauses,
    testPronunciationFailures,
    testRepeatedAudio,
    testIncompleteMeasurement
  ];

  let passed = 0;
  let failed = 0;

  for (const test of tests) {
    try {
      if (test()) {
        passed++;
      } else {
        failed++;
      }
    } catch (e) {
      console.error(`Test ${test.name} failed with error:`, e);
      failed++;
    }
  }

  console.log(`Passed: ${passed}, Failed: ${failed}`);
}

runAllTests();
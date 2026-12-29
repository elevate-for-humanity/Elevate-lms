import { describe, it, expect } from 'vitest';
import { deriveNarrationMetrics } from '../../lib/ultimate-course-builder/quality/narration-quality';

describe('narration-quality regression tests', () => {
  it('should correctly identify knowledge check scenes that ask questions', () => {
    const transcript = 'In this lesson, we will review how to properly sanitize tools. ' +
      'Which of the following is the correct procedure? ' +
      'A) Use bleach. B) Use soap. C) Use water. ' +
      'The correct answer is A. ' +
      'Now, let us practice. ';
    
    const metrics = deriveNarrationMetrics(transcript, {
      durationSeconds: 60,
      maxVolumeDb: -10,
      meanVolumeDb: -15,
      unnaturalPauseCount: 2,
    });

    // The knowledge check should be detected as asking a question
    expect(metrics.knowledgeCheckScene).toBe(true);
    
    // Worked example should be detected as working an example
    expect(metrics.workedExampleScene).toBe(true);
  });

  it('should correctly flag scenes without questions or examples', () => {
    const transcript = 'This is a general overview of the topic. ' +
      'No specific questions are asked here. ' +
      'We will continue with the next section.';
    
    const metrics = deriveNarrationMetrics(transcript, {
      durationSeconds: 60,
      maxVolumeDb: -10,
      meanVolumeDb: -15,
      unnaturalPauseCount: 2,
    });

    // Should not detect knowledge check or worked example
    expect(metrics.knowledgeCheckScene).toBe(false);
    expect(metrics.workedExampleScene).toBe(false);
  });
});
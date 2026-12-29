/*
 * Regression test for INSTRUCTIONAL_QUALITY_FAILED error in lesson_film_render step.
 * This test ensures that scenes with "worked example" and "knowledge check"
 * narration content are properly validated and do not cause pipeline failures.
 */
import { describe, it, expect } from 'vitest';
import { validateInstructionalScenes } from '../lib/ultimate-course-builder/instructional/narration-pace.mjs';

describe('lesson film render instructional quality validation', () => {
  it('should not flag scenes with valid worked example narration', () => {
    const scenes = [
      {
        id: 'scene-1',
        narration: 'Here is a worked example of how to solve this problem.',
      },
    ];

    const result = validateInstructionalScenes(scenes);
    expect(result).not.toContain('INSTRUCTIONAL_QUALITY_FAILED');
  });

  it('should not flag scenes with valid knowledge check narration', () => {
    const scenes = [
      {
        id: 'scene-2',
        narration: 'Now, try solving this on your own.',
      },
    ];

    const result = validateInstructionalScenes(scenes);
    expect(result).not.toContain('INSTRUCTIONAL_QUALITY_FAILED');
  });

  it('should flag scenes with invalid worked example narration', () => {
    const scenes = [
      {
        id: 'scene-3',
        narration: 'This scene does not actually work an example.',
      },
    ];

    const result = validateInstructionalScenes(scenes);
    expect(result).toContain('INSTRUCTIONAL_QUALITY_FAILED');
  });

  it('should flag scenes with invalid knowledge check narration', () => {
    const scenes = [
      {
        id: 'scene-4',
        narration: 'This scene does not ask the learner a question.',
      },
    ];

    const result = validateInstructionalScenes(scenes);
    expect(result).toContain('INSTRUCTIONAL_QUALITY_FAILED');
  });
});
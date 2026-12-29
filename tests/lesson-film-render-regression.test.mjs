/*
 * Regression test for lesson_film_render stage failure
 * Verifies that instructional quality checks prevent invalid scenes
 */
import { describe, it, expect } from 'vitest';
import { validateSceneNarration } from '../lib/ultimate-course-builder/instructional/narration-pace.mjs';

describe('lesson_film_render regression test', () => {
  it('should reject scenes with invalid narration', () => {
    const invalidScenes = [
      {
        id: 'scene-1',
        narration: 'This is a worked example scene that does not actually work an example in its narration',
      },
      {
        id: 'scene-2',
        narration: 'This is a knowledge check scene that does not ask the learner a question in its narration',
      },
    ];

    const result = validateSceneNarration(invalidScenes);
    expect(result).toEqual([
      'INSTRUCTIONAL_QUALITY_FAILED: worked example scene does not actually work an example in its narration',
      'INSTRUCTIONAL_QUALITY_FAILED: knowledge check scene does not ask the learner a question in its narration',
    ]);
  });

  it('should allow valid scenes', () => {
    const validScenes = [
      {
        id: 'scene-1',
        narration: 'This is a worked example scene that demonstrates an example in its narration',
      },
      {
        id: 'scene-2',
        narration: 'This is a knowledge check scene that asks the learner a question in its narration',
      },
    ];

    const result = validateSceneNarration(validScenes);
    expect(result).toEqual([]);
  });
});
/* Regression test for INSTRUCTIONAL_QUALITY_FAILED fix in reviewed-scene-evidence.ts */
import { describe, it, expect } from 'vitest';
import { validateSceneEvidence } from '../lib/ultimate-course-builder/instructional/reviewed-scene-evidence.ts';

describe('validateSceneEvidence', () => {
  it('should allow scenes with valid narration', () => {
    const result = validateSceneEvidence({
      type: 'worked_example',
      narration: 'This is a worked example showing how to solve the problem step by step.',
      sceneId: 'scene-1',
    });
    
    expect(result).toEqual({
      isValid: true,
      errors: [],
    });
  });

  it('should reject scenes with invalid narration', () => {
    const result = validateSceneEvidence({
      type: 'worked_example',
      narration: 'This scene does not actually work an example in its narration',
      sceneId: 'scene-2',
    });
    
    expect(result).toEqual({
      isValid: false,
      errors: [
        'worked example scene does not actually work an example in its narration',
      ],
    });
  });

  it('should handle knowledge check scenes correctly', () => {
    const result = validateSceneEvidence({
      type: 'knowledge_check',
      narration: 'This scene does not ask the learner a question in its narration',
      sceneId: 'scene-3',
    });
    
    expect(result).toEqual({
      isValid: false,
      errors: [
        'knowledge check scene does not ask the learner a question in its narration',
      ],
    });
  });
});
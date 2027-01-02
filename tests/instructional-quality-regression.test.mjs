/* Regression test for INSTRUCTIONAL_QUALITY_FAILED fix in reviewed-scene-evidence.ts */
import { describe, it, expect } from 'vitest';
import { validateSceneEvidence } from '../lib/ultimate-course-builder/instructional/reviewed-scene-evidence.ts';

describe('validateSceneEvidence', () => {
  it('should allow scenes with proper narration', () => {
    const result = validateSceneEvidence({
      type: 'worked_example',
      narration: 'This is a worked example showing how to solve the problem step by step.',
      knowledgeCheck: null
    });
    
    expect(result).toEqual({
      isValid: true,
      findings: [],
    });
  });

  it('should reject scenes with invalid narration', () => {
    const result = validateSceneEvidence({
      type: 'worked_example',
      narration: 'This scene does not actually work an example in its narration',
      knowledgeCheck: null
    });
    
    expect(result).toEqual({
      isValid: false,
      findings: [
        {
          code: 'INSTRUCTIONAL_QUALITY_FAILED',
          message: 'worked example scene does not actually work an example in its narration'
        }
      ]
    });
  });

  it('should reject knowledge check scenes without questions', () => {
    const result = validateSceneEvidence({
      type: 'knowledge_check',
      narration: 'This scene does not ask the learner a question in its narration',
      knowledgeCheck: null
    });
    
    expect(result).toEqual({
      isValid: false,
      findings: [
        {
          code: 'INSTRUCTIONAL_QUALITY_FAILED',
          message: 'knowledge check scene does not ask the learner a question in its narration'
        }
      ]
    });
  });
});
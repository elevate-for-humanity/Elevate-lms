import { describe, it, expect } from 'vitest';
import { validateWorkedExampleScene, validateKnowledgeCheckScene } from '../../lib/ultimate-course-builder/quality/narration-quality';

describe('Narration Quality Regression Tests', () => {
  it('should correctly validate worked example scenes with actual examples', () => {
    const scene = {
      type: 'worked_example',
      narration: 'In this example, we will solve the equation 2x + 3 = 7.',
    };

    const result = validateWorkedExampleScene(scene);
    expect(result.passed).toBe(true);
    expect(result.message).toBeUndefined();
  });

  it('should reject worked example scenes without actual examples', () => {
    const scene = {
      type: 'worked_example',
      narration: 'This is a worked example.',
    };

    const result = validateWorkedExampleScene(scene);
    expect(result.passed).toBe(false);
    expect(result.message).toContain('does not actually work an example');
  });

  it('should correctly validate knowledge check scenes with questions', () => {
    const scene = {
      type: 'knowledge_check',
      narration: 'What is the solution to the equation 2x + 3 = 7?',
    };

    const result = validateKnowledgeCheckScene(scene);
    expect(result.passed).toBe(true);
    expect(result.message).toBeUndefined();
  });

  it('should reject knowledge check scenes without questions', () => {
    const scene = {
      type: 'knowledge_check',
      narration: 'Let us review what we have learned.',
    };

    const result = validateKnowledgeCheckScene(scene);
    expect(result.passed).toBe(false);
    expect(result.message).toContain('does not ask the learner a question');
  });
});
import { describe, it, expect } from 'vitest';
import { checkWorkedExampleScene, checkKnowledgeCheckScene } from '../lib/ultimate-course-builder/quality/narration-quality';

describe('Narration Quality Regression Tests', () => {
  it('should pass worked example scene validation when example is properly worked', () => {
    const narration = 'In this example, we will solve the equation 2x + 3 = 7. First, subtract 3 from both sides.';
    const result = checkWorkedExampleScene(narration);
    expect(result.pass).toBe(true);
  });

  it('should fail worked example scene validation when no example is worked', () => {
    const narration = 'This lesson covers algebraic expressions.';
    const result = checkWorkedExampleScene(narration);
    expect(result.pass).toBe(false);
  });

  it('should pass knowledge check scene validation when a question is asked', () => {
    const narration = 'Now, try solving this problem on your own. What is the value of x?';
    const result = checkKnowledgeCheckScene(narration);
    expect(result.pass).toBe(true);
  });

  it('should fail knowledge check scene validation when no question is asked', () => {
    const narration = 'The solution is x = 2.';
    const result = checkKnowledgeCheckScene(narration);
    expect(result.pass).toBe(false);
  });
});
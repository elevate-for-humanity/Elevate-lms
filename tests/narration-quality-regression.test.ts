import { describe, it, expect } from 'vitest';
import { evaluateNarrationQuality } from '../lib/ultimate-course-builder/quality/narration-quality';

describe('narration-quality regression test', () => {
  it('should pass when worked example scene actually works an example', () => {
    const result = evaluateNarrationQuality({
      scenes: [
        {
          type: 'worked_example',
          narration: 'In this example, we will demonstrate how to shampoo hair.',
        },
        {
          type: 'knowledge_check',
          narration: 'What did we just demonstrate?',
        },
      ],
    });
    
    expect(result.pass).toBe(true);
    expect(result.failures).not.toContain('WORKED_EXAMPLE_SCENE_DOES_NOT_ACTUALLY_WORK_AN_EXAMPLE');
  });

  it('should fail when worked example scene does not actually work an example', () => {
    const result = evaluateNarrationQuality({
      scenes: [
        {
          type: 'worked_example',
          narration: 'This is a worked example.',
        },
        {
          type: 'knowledge_check',
          narration: 'What did we just demonstrate?',
        },
      ],
    });
    
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('WORKED_EXAMPLE_SCENE_DOES_NOT_ACTUALLY_WORK_AN_EXAMPLE');
  });

  it('should fail when knowledge check scene does not ask the learner a question', () => {
    const result = evaluateNarrationQuality({
      scenes: [
        {
          type: 'worked_example',
          narration: 'In this example, we will demonstrate how to shampoo hair.',
        },
        {
          type: 'knowledge_check',
          narration: 'We just demonstrated shampooing.',
        },
      ],
    });
    
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('KNOWLEDGE_CHECK_SCENE_DOES_NOT_ASK_LEARNER_QUESTION');
  });
});
/* Regression test for INSTRUCTIONAL_QUALITY_FAILED error in lesson_film_render step */
import { describe, it, expect } from 'vitest';
import { validateLessonBlueprint } from '../lib/ultimate-course-builder/instructional/lesson-blueprint';
import { UltimatePlatformInstructionalGenerator } from '../lib/ultimate-course-builder/adapters/platform-instructional-generator';

describe('Instructional Quality Regression Test', () => {
  it('should not fail on scenes with valid narration', () => {
    const generator = new UltimatePlatformInstructionalGenerator();
    
    // Mock valid lesson blueprint with proper scene narration
    const validBlueprint = {
      segments: [
        {
          stage: 'worked_example',
          text: 'This is a worked example.',
          teachingVisual: null,
          objectiveIds: ['obj1'],
          sourceRequirementIds: ['src1'],
          visualRequirement: '',
        },
        {
          stage: 'knowledge_check',
          text: 'What is the answer?',
          teachingVisual: null,
          objectiveIds: ['obj2'],
          sourceRequirementIds: ['src2'],
          visualRequirement: '',
        }
      ]
    };
    
    // Should not throw an error for valid narration
    expect(() => {
      validateLessonBlueprint(validBlueprint, { id: 'test-competency' });
    }).not.to.throw('INSTRUCTIONAL_QUALITY_FAILED');
  });

  it('should reject scenes with invalid narration', () => {
    const generator = new UltimatePlatformInstructionalGenerator();
    
    // Mock invalid lesson blueprint with empty or malformed narration
    const invalidBlueprint = {
      segments: [
        {
          stage: 'worked_example',
          text: '', // Empty text should trigger failure
          teachingVisual: null,
          objectiveIds: ['obj1'],
          sourceRequirementIds: ['src1'],
          visualRequirement: '',
        },
        {
          stage: 'knowledge_check',
          text: '', // Empty text should trigger failure
          teachingVisual: null,
          objectiveIds: ['obj2'],
          sourceRequirementIds: ['src2'],
          visualRequirement: '',
        }
      ]
    };
    
    // Should throw an error for invalid narration
    expect(() => {
      validateLessonBlueprint(invalidBlueprint, { id: 'test-competency' });
    }).to.throw('INSTRUCTIONAL_QUALITY_FAILED');
  });
});
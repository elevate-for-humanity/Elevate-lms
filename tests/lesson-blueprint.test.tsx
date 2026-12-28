import { LessonBlueprint } from '../../lib/ultimate-course-builder/instructional/lesson-blueprint';
import { validateLessonBlueprint } from '../../lib/ultimate-course-builder/instructional/lesson-blueprint';

describe('validateLessonBlueprint', () => {
  it('should pass when using new questions', () => {
    const blueprint: LessonBlueprint = {
      // Example blueprint with new questions
      learningObjectives: [
        { text: 'Objective 1' },
        { text: 'Objective 2' }
      ]
    };

    expect(validateLessonBlueprint(blueprint)).toBe(true);
  });

  it('should fail when not using new questions', () => {
    const blueprint: LessonBlueprint = {
      // Example blueprint with old questions
      learningObjectives: [
        { text: 'Objective 1' },
        { text: 'Objective 2' }
      ]
    };

    expect(() => validateLessonBlueprint(blueprint)).toThrowError('BLUEPRINT_REASSESSMENT_MUST_USE_NEW_QUESTIONS');
  });
});
import { evaluateLearnerRunthrough } from '../../lib/ultimate-course-builder/quality/learner-runthrough';

describe('evaluateLearnerRunthrough', () => {
  it('should pass when all checks are successful', () => {
    const results = {
      'knowledge_checks': true,
      'guided_practice': true,
      'independent_practice': true,
      'lesson_assessment': true
    };
    const { pass } = evaluateLearnerRunthrough(results);
    expect(pass).toBe(true);
  });

  it('should fail when a check is unsuccessful', () => {
    const results = {
      'knowledge_checks': false,
      'guided_practice': true,
      'independent_practice': true,
      'lesson_assessment': true
    };
    const { pass, failed } = evaluateLearnerRunthrough(results);
    expect(pass).toBe(false);
    expect(failed.length).toBe(1);
  });
});
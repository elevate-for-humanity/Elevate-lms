import { GeneratedLessonAssessment } from '../../lib/ultimate-course-builder/instructional/generated-lesson-assessment.mjs'; import { expect } from 'chai'; describe('GeneratedLessonAssessment', () => {
  it('should ensure at least one gradable assessment lesson is created', async () => {
    // Mock the database write operation
    const mockWrite = jest.fn();
    // Simulate a scenario where no existing lesson exists
    const result = await GeneratedLessonAssessment({ onConflict: 'course_id,slug' }, mockWrite);
    expect(result.created).to.be.true;
    expect(result.questionCount).to.be.greaterThan(0);
  });
});
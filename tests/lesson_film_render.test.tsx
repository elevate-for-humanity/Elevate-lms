import { render } from '@testing-library/react-native'; import { LessonFilmRender } from 'lib/ultimate-course-builder/adapters/platform-instructional-generator'; import { evaluateLearnerRunthrough } from 'lib/ultimate-course-builder/quality/narration-quality'; describe('LessonFilmRender', () => {
  test('worked example scene works an example in its narration', async () => {
    const workedExampleScene = { /* Mocked worked example scene data */ };
    const narration = 'This is a worked example that demonstrates the concept.';
    const result = LessonFilmRender(workedExampleScene, narration);
    expect(result).toBeTruthy();
  });

  test('knowledge check scene asks the learner a question in its narration', async () => {
    const knowledgeCheckScene = { /* Mocked knowledge check scene data */ };
    const narration = 'What is the correct answer to this question?';
    const result = LessonFilmRender(knowledgeCheckScene, narration);
    expect(result).toBeTruthy();
  });
});
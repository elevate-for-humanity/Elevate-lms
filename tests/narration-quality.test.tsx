import { renderSceneNarration } from '../../lib/ultimate-course-builder/quality/narration-quality';
import { LessonScene } from '../../lib/course-builder/lesson-content-generator';

// Define a test case for the worked example scene
const workedExampleScene: LessonScene = {
  type: 'worked_example',
  narration: 'This is an example of how to solve a problem, but it does not actually work through the steps.',
  visual: null,
  mediaUrl: null,
};

// Define a test case for the knowledge check scene
const knowledgeCheckScene: LessonScene = {
  type: 'knowledge_check',
  narration: 'This is a question to ask the learner, but it does not actually ask a question.',
  visual: null,
  mediaUrl: null,
};

// Test case for worked example scene
it('worked example scene should have a practical demonstration video', () => {
  const findings = renderSceneNarration(workedExampleScene);
  expect(findings).toContain('ULTIMATE_PRACTICAL_DEMONSTRATION_VIDEO_REQUIRED');
});

// Test case for knowledge check scene
it('knowledge check scene should ask the learner a question', () => {
  const findings = renderSceneNarration(knowledgeCheckScene);
  expect(findings).not.toContain('ULTIMATE_PRACTICAL_DEMONSTRATION_VIDEO_REQUIRED');
});
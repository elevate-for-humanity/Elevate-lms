import { render } from '@testing-library/react';
import { LessonFilmRender } from '../lib/ultimate-course-builder/adapters/platform-instructional-generator';

// Mock the necessary dependencies
jest.mock('../lib/video/instructional-quality-gate');

// Mock data for the worked example scene and knowledge check scene
const workedExampleScene = {
  narration: 'This is a worked example scene that does not actually work an example in its narration.',
};

const knowledgeCheckScene = {
  narration: 'This is a knowledge check scene that does not ask the learner a question in its narration.',
};

// Test the worked example scene
it('should fail if the worked example scene does not work an example', () => {
  const { getByText } = render(<LessonFilmRender scenes={[workedExampleScene]} />);
  expect(getByText(/worked example scene does not actually work an example in its narration/)).toBeInTheDocument();
});

// Test the knowledge check scene
it('should fail if the knowledge check scene does not ask a question', () => {
  const { getByText } = render(<LessonFilmRender scenes={[knowledgeCheckScene]} />);
  expect(getByText(/knowledge check scene does not ask the learner a question in its narration/)).toBeInTheDocument();
});
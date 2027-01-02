import { render } from '@testing-library/react';
import LessonLayout from '@/apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page';

describe('LessonLayout', () => {
  it('renders without crashing', () => {
    const params = new Promise<{ courseId: string; lessonId: string }>((resolve) => {
      resolve({ courseId: '123', lessonId: '456' });
    });

    render(<LessonLayout children={<div />} params={params} />);
  });
});
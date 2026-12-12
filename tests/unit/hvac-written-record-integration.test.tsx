import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import LessonWorkbook from '@/components/lms/LessonWorkbook';
import InteractiveLessonExperience from '@/components/lms/InteractiveLessonExperience';
import { getHvacPracticalRubric } from '@/lib/lms/hvac-workbook-practicals';
import content from '@/lib/lms/hvac-workbook-content.json';

vi.mock('@/components/lms/WorkbookNarration', () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it.each([8, 9, 10, 12])(
  'mounts one shared practical editor for chapter %i in the full lesson',
  async (chapter) => {
    const rubric = getHvacPracticalRubric(chapter)!;
    const row = content.chapters.find((item) => item.number === chapter)!;
    const workbook = {
      id: 'book',
      program_id: 'program',
      title: 'HVAC',
      slug: content.workbookSlug,
      cover_image: '',
    };
    const section = {
      id: row.section_id,
      workbook_id: 'book',
      title: row.title,
      section_number: chapter,
      unit: 'HVAC',
      lesson_id: row.lesson_id,
      course_id: content.courseId,
      pdf_page: 1,
      prompts: row.prompts,
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/learner/interactions?'))
        return Response.json({
          interactions: [{ id: 'p', type: 'practical', data: {} }],
          practicalTask: { title: 'Practical' },
        });
      if (url === '/api/learner/hvac-practicals?chapter=' + chapter)
        return Response.json({ rubric, attempts: [], accountId: 'sample' });
      throw Error('Unexpected call ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <>
        <LessonWorkbook workbook={workbook} section={section} readOnly={false} accountId="sample" />
        <InteractiveLessonExperience
          courseId={content.courseId}
          lessonSlug="test"
          lessonId={row.lesson_id}
        />
      </>,
    );
    expect(
      await screen.findByRole('link', { name: /written practical, corrections/i }),
    ).toHaveAttribute('href', '/workbooks/' + content.workbookSlug + '#section-' + chapter);
    await waitFor(
      () =>
        expect(
          screen.getAllByRole('button', { name: 'Submit for instructor review' }),
        ).toHaveLength(1),
      { timeout: 5000 },
    );
    expect(screen.getByRole('region', { name: 'Written practical' })).toHaveAttribute(
      'id',
      'hvac-written-' + chapter,
    );
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('hvac-practicals'))).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(([url]) => url.includes('practical-submissions')),
    ).toHaveLength(0);
    if (chapter === 9)
      expect(
        screen.getByRole('region', { name: 'Chapter 9 refrigerant recovery case' }),
      ).toBeVisible();
    if (chapter === 12)
      expect(await screen.findByRole('button', { name: 'Open 3D trainer' })).toBeEnabled();
  },
  10000,
);

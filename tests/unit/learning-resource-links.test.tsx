import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LessonResources from '@/components/lms/LessonResources';
import LinkedLearningText from '@/components/lms/LinkedLearningText';
import CommercialLessonExperience from '@/components/lms/CommercialLessonExperience';
import LearningWorkspace from '@/components/lms/LearningWorkspace';
import { learningHref } from '@/lib/lms/learning-links';
import { sanitizeLessonHtml } from '@/lib/security/sanitize-html';
import { lessonActivityView, requestedLessonActivity } from '@/lib/lms/lesson-activity-view';

vi.mock('@/components/TextToSpeech', () => ({ default: () => null }));
afterEach(() => { cleanup(); window.history.replaceState({}, '', '/lesson'); });

it('renders saved resource destinations and inline materials without duplicating workbook teaching', () => {
  const resource = { title: 'Safety reference', url: 'https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively' };
  render(<LessonResources resources={[resource, resource,
    { title: 'Assigned workbook', href: '/workbooks/prestige-elevation-barbering' },
    { title: 'Worksheet', content: 'List the safety steps.' },
    { type: 'workbook_instruction', title: 'Crosswalk', url: '/workbooks/barber' },
  ]} />);
  expect(screen.getByRole('link', { name: 'Open Safety reference' })).toHaveAttribute('href', resource.url);
  expect(screen.getByRole('link', { name: 'Open Safety reference' })).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.getByRole('link', { name: 'Open Assigned workbook' })).toHaveAttribute('href', '/workbooks/prestige-elevation-barbering');
  expect(screen.getByText('List the safety steps.')).toBeInTheDocument();
  expect(screen.queryByText('Crosswalk')).toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(2);
});

it.each(['javascript:alert(1)', 'data:text/html,test', '//other.example/path', '/\\other.example', 'https://user:pass@example.com', '#', '/lms/\nlogin'])('does not make an unsafe or placeholder destination clickable: %s', (url) => {
  expect(learningHref(url)).toBeNull();
  render(<LessonResources resources={[{ title: 'Unavailable resource', url }]} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText(/This resource link is unavailable/)).toBeInTheDocument();
});

it('links authored Markdown and pasted URLs in learning prose while preserving punctuation and directions', () => {
  render(<LinkedLearningText text={'Read [your workbook](/workbooks/prestige-elevation-cosmetology), then https://example.org/reference_(guide). Open /lms/courses/course-id/lessons/lesson-id. Write your answer.'} />);
  expect(screen.getByRole('link', { name: 'your workbook' })).toHaveAttribute('href', '/workbooks/prestige-elevation-cosmetology');
  expect(screen.getByRole('link', { name: 'https://example.org/reference_(guide)' })).toHaveAttribute('href', 'https://example.org/reference_(guide)');
  expect(screen.getByRole('link', { name: '/lms/courses/course-id/lessons/lesson-id' })).toHaveAttribute('href', '/lms/courses/course-id/lessons/lesson-id');
  expect(screen.getAllByRole('link')).toHaveLength(3);
});

it('keeps executable Markdown and HTML in text inert', () => {
  const { container } = render(<LinkedLearningText text={'[bad](javascript:alert(1)) <img src=x onerror=alert(1)> javascript:https://example.com'} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(container.querySelector('img')).toBeNull();
});

it('keeps complete Markdown destinations with parentheses and does not invent partial route links', () => {
  render(<LinkedLearningText text={'[Reference](https://example.com/reference_(guide)) and /workbooks?section=practice. The word /apprenticeships is not an apprentice route.'} />);
  expect(screen.getByRole('link', { name: 'Reference' })).toHaveAttribute('href', 'https://example.com/reference_(guide)');
  expect(screen.getByRole('link', { name: '/workbooks?section=practice' })).toHaveAttribute('href', '/workbooks?section=practice');
  expect(screen.getAllByRole('link')).toHaveLength(2);
});

it('links pasted URLs in lesson HTML without nesting existing links or linking code examples', () => {
  const html = sanitizeLessonHtml('<p>Visit https://example.com/help?a=1&amp;b=2. <a href="/workbooks/book"><strong>Open https://example.com</strong></a> <code>https://example.com/code</code></p><script>alert(1)</script><img src="x" onerror="alert(1)">');
  const { container } = render(<div dangerouslySetInnerHTML={{ __html: html }} />);
  expect(screen.getByRole('link', { name: 'https://example.com/help?a=1&b=2' })).toHaveAttribute('href', 'https://example.com/help?a=1&b=2');
  expect(screen.getByRole('link', { name: 'Open https://example.com' })).toHaveAttribute('href', '/workbooks/book');
  expect(screen.getByRole('link', { name: 'Open https://example.com' })).not.toHaveAttribute('target');
  expect(container.querySelector('a a')).toBeNull();
  expect(container.querySelector('code a')).toBeNull();
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('[onerror]')).toBeNull();
});

it('preserves authored same-page targets and strips active content from rich lesson text', () => {
  const html = sanitizeLessonHtml('<a href="#practice">Open practice</a><section id="practice"><h3>Practice directions</h3><details><summary>Instructions</summary><dl><dt>Task</dt><dd><b>Record your work.</b></dd></dl></details></section><a href="jav&#x61;script:alert(1)">Unsafe</a><pre><strong>https://example.com/code</strong></pre>');
  const { container } = render(<div dangerouslySetInnerHTML={{ __html: html }} />);
  expect(screen.getByRole('link', { name: 'Open practice' })).toHaveAttribute('href', '#practice');
  expect(screen.getByRole('link', { name: 'Open practice' })).not.toHaveAttribute('target');
  expect(container.querySelector('#practice')).toHaveTextContent('Practice directions');
  expect(container.querySelector('#practice details summary')).toHaveTextContent('Instructions');
  expect(container.querySelector('#practice dd b')).toHaveTextContent('Record your work.');
  expect(screen.queryByRole('link', { name: 'Unsafe' })).toBeNull();
  expect(container.querySelector('pre a')).toBeNull();
});

it('opens matching workbook practice from Learn by Doing, including repeated same-fragment clicks, and preserves drafts', () => {
  const { container } = render(<LearningWorkspace initialView="preview"
    instructions={<div id="lesson-workbook"><textarea aria-label="Workbook answer" /></div>}
    preview={<CommercialLessonExperience workbookHref="#lesson-workbook" experience={{ exercises: [{ title: 'Guided practice', instructions: ['Use https://example.com/reference.'] }] }} />}
  />);
  const answer = screen.getByRole('textbox', { name: 'Workbook answer' });
  fireEvent.change(answer, { target: { value: 'My existing draft' } });
  const link = screen.getByRole('link', { name: 'Open this lesson’s workbook answer boxes' });
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByRole('button', { name: 'Lesson preview', exact: true }));
    window.history.replaceState({}, '', '/lesson#lesson-workbook');
    fireEvent.click(link);
    expect(container.querySelector('[data-learning-workspace]')).toHaveAttribute('data-view', 'instructions');
    expect(screen.getByRole('textbox')).toBe(answer);
    expect(answer).toHaveValue('My existing draft');
  }
});

it('does not create workbook destinations for lessons without a verified matching workbook', () => {
  render(<CommercialLessonExperience showResources={false} experience={{ exercises: [{ title: 'Practice', instructions: ['Explain the steps.'] }], resources: [{ title: 'Reference', url: 'https://example.com' }] }} />);
  expect(screen.queryByRole('link')).toBeNull();
});

it('honors learner and apprentice reading/video activity links and rejects unknown query values', () => {
  expect(lessonActivityView(requestedLessonActivity('reading'))).toBe('instructions');
  expect(lessonActivityView(requestedLessonActivity('resources'))).toBe('instructions');
  expect(lessonActivityView(requestedLessonActivity('checkpoint'))).toBe('instructions');
  expect(lessonActivityView(requestedLessonActivity('video'))).toBe('preview');
  expect(requestedLessonActivity(['reading', 'video'])).toBeUndefined();
  expect(lessonActivityView(requestedLessonActivity('javascript:alert(1)'))).toBeUndefined();
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LessonWorkbook from '@/components/lms/LessonWorkbook';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';
import { workbookLoginHref } from '@/lib/lms/workbook-lesson-links';

const workbook = {
  id: 'book', slug: BOOKKEEPING_WORKBOOK_SLUG, title: 'Accounting', program_id: 'program',
  cover_image: '/cover.svg',
};
const sections = [1, 2].map(n => ({
  id: 'ch-' + n, workbook_id: workbook.id, course_id: BOOKKEEPING_COURSE_ID,
  lesson_id: 'lesson-' + n, section_number: n, title: 'Lesson ' + n, unit: 'Practice',
  pdf_page: n, prompts: ['Show the correct journal entry.'],
}));
const props = { workbook, accountId: 'owner', readOnly: false };
const linkName = 'Open the matching course lesson';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('links an embedded editor back to the same chapter across sign-in, without a duplicate answer', async () => {
  const screen1 = render(<LessonWorkbook {...props} section={sections[1]} />);
  // One way to watch: the embedded chapter has no duplicate full-workbook door.
  expect(screen.queryByRole('link', { name: 'Open this chapter in the full workbook' })).toBeNull();
  const href = '/workbooks/' + workbook.slug + '?section=ch-2';
  expect(screen.queryByText('Open the matching course lesson')).toBeNull();
  const login = await workbookLoginHref(workbook.slug, Promise.resolve({ section: 'ch-2' }));
  const next = new URL(login, location.origin).searchParams.get('redirect');
  expect(next).toBe(href);
  screen1.unmount();
  window.history.replaceState(null, '', next);
  render(<DigitalWorkbook {...props} sections={sections} responses={[]} showTimeclock={false} />);
  expect(screen.getByLabelText('Choose a workbook section')).toHaveValue('ch-2');
  expect(screen.getByRole('link', { name: 'Open the matching course lesson' })).toHaveAttribute(
    'href', '/lms/courses/' + BOOKKEEPING_COURSE_ID + '/lessons/lesson-2',
  );
});

it('retains work and refuses cross-page navigation unless the same owner save is acknowledged', async () => {
  const fetcher = vi.fn(async () => Response.json({ error: 'Network failure' }, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  render(<DigitalWorkbook {...props} sections={sections} responses={[]} showTimeclock={false} />);
  const notes = screen.getAllByLabelText(/My key ideas/)[0];
  fireEvent.change(notes, { target: { value: 'uncommitted writing' } });
  expect(fireEvent.click(screen.getByRole('link', { name: linkName }))).toBe(false);
  await waitFor(() => expect(screen.getByText(/Keep this page open and retry/)).toBeVisible());
  expect(notes).toHaveValue('uncommitted writing');
  expect(fetcher).toHaveBeenCalledWith('/api/workbooks/sections/ch-1',
    expect.objectContaining({ headers: expect.objectContaining({ 'x-workbook-owner': 'owner' }) }));
});

it('never auto-submits an independent self-check while leaving the lesson', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<DigitalWorkbook {...props} sections={sections} responses={[]} showTimeclock={false} />);
  const box = screen.getByLabelText('Your self-check answer');
  fireEvent.change(box, { target: { value: 'draft only' } });
  expect(fireEvent.click(screen.getByRole('link', { name: linkName }))).toBe(false);
  expect(screen.getByText(/Use Submit self-check on the first screen/)).toBeVisible();
  expect(box).toHaveValue('draft only');
  expect(fetcher).not.toHaveBeenCalled();
});


import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import plan from '@/data/curriculum/barber-workbook-alignment.json';
import WorkbookLessonInstruction from '@/components/lms/WorkbookLessonInstruction';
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

it('offers help instead of a dead course link for an unpublished workbook lesson', () => {
  render(<DigitalWorkbook {...props} readOnly sections={[{ ...sections[0], lesson_published: false }]} responses={[]} showTimeclock={false} />);
  expect(screen.queryByRole('link', { name: linkName })).toBeNull();
  expect(screen.getByRole('link', { name: 'Get help with this lesson' })).toHaveAttribute('href', '/lms/support?topic=lesson-access&section=ch-1');
  expect(screen.getByText(/matching course lesson is not available to learners yet/)).toBeInTheDocument();
});

afterEach(async () => {
  cleanup();
  // Let a failed unmount flush finish before resetting the storage fixture.
  await new Promise(resolve => setTimeout(resolve, 0));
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

it('opens the selected chapter when several chapters share a lesson', async () => {
  const second = { ...sections[1], lesson_id: sections[0].lesson_id };
  window.history.replaceState(null, '', '/workbooks/book?section=ch-2');
  const book = render(<DigitalWorkbook {...props} sections={[sections[0], second]} responses={[]} showTimeclock={false} />);
  await waitFor(() => expect(screen.getByLabelText('Choose a workbook section')).toHaveValue(second.id));
  const href = screen.getByRole('link', {name: linkName}).getAttribute('href')!;
  expect(href).toBe('/lms/courses/' + BOOKKEEPING_COURSE_ID + '/lessons/lesson-1?section=ch-2#lesson-workbook');
  book.unmount();
  const requestedSection = new URL(href, window.location.origin).searchParams.get('section')!;
  render(<LessonWorkbook {...props} section={sections[0]} additionalChapters={[{section: second}]} requestedSection={requestedSection} />);
  expect(screen.getByLabelText('Workbook chapter')).toHaveValue(second.id);
});

it('opens authored barber instruction, keeps staff updates and returns to the same chapter', () => {
  const chapter = plan.sections[7];
  const lesson = plan.sections.filter(item => item.lesson_id === chapter.lesson_id);
  const edited = { ...lesson[1], teaching: 'Updated by the instructor.' };
  const view = render(<WorkbookLessonInstruction courseId={plan.course_id} lessonId={chapter.lesson_id} resources={[edited]} />);
  expect(screen.getByText(edited.teaching)).toBeVisible();
  expect(document.querySelectorAll('article')).toHaveLength(lesson.length);
  expect(document.getElementById('workbook-instruction-' + chapter.section_id)).toHaveTextContent(chapter.title);
  expect(screen.getByRole('link', { name: 'Return to workbook section 8' })).toHaveAttribute(
    'href', '/workbooks/' + plan.workbook_slug + '?section=' + chapter.section_id + '#section-' + chapter.section_id,
  );
  view.rerender(<WorkbookLessonInstruction courseId="unrelated" lessonId={chapter.lesson_id} resources={[]} />);
  expect(screen.queryByRole('article')).toBeNull();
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


it('renders exactly one self-check submit control while a first-screen draft is pending', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<LessonWorkbook {...props} section={sections[0]} />);
  fireEvent.change(screen.getByLabelText('Your self-check answer'), { target: { value: 'Draft' } });
  const submits = screen.getAllByRole('button', { name: /submit self-check/i });
  expect(submits).toHaveLength(1);
  expect(submits[0]).toHaveAccessibleName('Submit self-check');
  expect(submits[0]).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Save answers', exact: true })).toBeEnabled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('saves a first self-check through the visible save action and restores it without browser storage', async () => {
  const send = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ section_id: 'ch-1', version: 1 }));
  vi.stubGlobal('fetch', send);
  const view = render(<LessonWorkbook {...props} section={sections[0]} />);
  const answer = 'An asset is a resource controlled by the business.';
  fireEvent.change(screen.getByLabelText('Your self-check answer'), { target: { value: answer } });
  const save = screen.getByRole('button', { name: 'Submit self-check', exact: true });
  fireEvent.click(save);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0]).toBe('/api/workbooks/sections/ch-1');
  const body = JSON.parse(String(send.mock.calls[0][1].body));
  expect(body).toMatchObject({ answers: { selfCheck: answer }, expectedVersion: 0, reviewed: false });
  await screen.findByText('Self-check submitted and saved to your account.');
  expect(sessionStorage.getItem('workbook-self-check-draft:owner:ch-1')).toBeNull();
  view.unmount();
  sessionStorage.clear();
  render(<LessonWorkbook {...props} section={sections[0]} response={{
    section_id: 'ch-1', version: 1, answers: body.answers, reviewed: false, updated_at: 'now'
  }} />);
  expect(screen.getByLabelText('Your self-check answer')).toHaveValue(answer);
  expect(send).toHaveBeenCalledTimes(1);
});

it('keeps a failed self-check draft, requests explicit retry, and never reports a notes-only save as complete', async () => {
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: 'Please retry saving.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ section_id: 'ch-1', version: 2 }));
  vi.stubGlobal('fetch', send);
  render(<LessonWorkbook {...props} section={sections[0]} response={{
    section_id: 'ch-1', version: 1, answers: { notes: 'Notes already on file.' }, reviewed: false, updated_at: 'now'
  }} />);
  const box = screen.getByLabelText('Your self-check answer');
  fireEvent.change(box, { target: { value: 'A new answer' } });
  expect(screen.queryByText('Saved to your account')).toBeNull();
  const action = screen.getByRole('button', { name: 'Submit self-check', exact: true });
  fireEvent.click(action);
  await screen.findByText('Please retry saving.');
  expect(box).toHaveValue('A new answer');
  expect(sessionStorage.getItem('workbook-self-check-draft:owner:ch-1')).toContain('A new answer');
  fireEvent.click(action);
  await screen.findByText('Self-check submitted and saved to your account.');
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(send.mock.calls[1][1].body)).toMatchObject({
    expectedVersion: 1, answers: { selfCheck: 'A new answer', notes: 'Notes already on file.' }
  });
});

it('keeps a hidden self-check draft separate from explicit practice saves', async () => {
  const send = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ section_id: 'ch-1', version: 1 }));
  vi.stubGlobal('fetch', send);
  render(<LessonWorkbook {...props} section={sections[0]} />);
  fireEvent.change(screen.getByLabelText('Your self-check answer'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open Practice 1 answer box' }));
  const practice = await screen.findByLabelText(/My answer for practice 1/i);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(practice, { target: { value: 'My entry.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save answers' }));
  await screen.findByText('Practice work saved. Your self-check is still a draft.');
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(send.mock.calls[0][1].body)).answers).not.toHaveProperty('selfCheck');
  fireEvent.click(screen.getByRole('button', { name: 'Review self-check draft' }));
  expect(await screen.findByLabelText('Your self-check answer')).toHaveValue('Draft');
});

it('does not submit a visible self-check draft through the ordinary save action', async () => {
  const send = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ section_id: 'ch-1', version: 1 }));
  vi.stubGlobal('fetch', send);
  render(<LessonWorkbook {...props} section={sections[0]} />);
  fireEvent.change(screen.getByLabelText(/My key ideas/), { target: { value: 'Study notes' } });
  fireEvent.change(screen.getByLabelText('Your self-check answer'), { target: { value: 'Independent draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save answers', exact: true }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(send.mock.calls[0][1].body)).answers).not.toHaveProperty('selfCheck');
  expect(screen.getByLabelText('Your self-check answer')).toHaveValue('Independent draft');
  expect(await screen.findByText('Submit this draft to save it to your account.')).toBeVisible();
});

const fullChapters = sections.map(s => ({ ...s, prompts: ['First', 'Second', 'Third'] }));
it.each(['notes', 'selfCheck', 'practice1', 'practice2', 'practice3', 'nextGoal'])(
  'opens a copied %s link on its own chapter and focuses the intended box after recovery', async field => {
    const path = '/workbooks/' + workbook.slug + '?section=ch-2&answer=' + field;
    window.history.replaceState(null, '', path);
    sessionStorage.setItem('workbook-screen:owner:ch-2', '5');
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    render(<DigitalWorkbook {...props} sections={fullChapters} responses={[]} showTimeclock={false} />);
    expect(screen.getByLabelText('Choose a workbook section')).toHaveValue('ch-2');
    const id = 'ch-2-' + (field === 'selfCheck' ? 'self-check' : field);
    await waitFor(() => expect(document.activeElement?.id).toBe(id));
    expect(document.activeElement).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    expect(await workbookLoginHref(workbook.slug, Promise.resolve({ section: 'ch-2', answer: field })))
      .toBe('/login?redirect=' + encodeURIComponent(path));
  },
);

it('opens each embedded answer box in place, preserves a self-check draft and saves before switching', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ section_id: 'ch-1', version: 1 }));
  vi.stubGlobal('fetch', send);
  render(<LessonWorkbook {...props} section={fullChapters[0]} />);
  fireEvent.change(screen.getByLabelText('Your self-check answer'), { target: { value: 'Draft only' } });
  for (const [label, id] of [['Practice 2', 'practice2'], ['Practice 3', 'practice3'],
    ['Practice 1', 'practice1'], ['Next goal', 'nextGoal'], ['Notes', 'notes'], ['Self-check', 'self-check']]) {
    const link = screen.getByRole('link', { name: label });
    expect(link).toHaveAttribute('href', '/workbooks/' + workbook.slug + '?section=ch-1&answer=' +
      (id === 'self-check' ? 'selfCheck' : id));
    fireEvent.click(link);
    await waitFor(() => expect(document.activeElement?.id).toBe('ch-1-' + id));
    if (id === 'practice2') fireEvent.change(document.activeElement!, { target: { value: 'My second entry' } });
  }
  expect(send).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(send.mock.calls[0][1].body).answers;
  // Guided practice stores the authored step workspace in the existing
  // practice2 string. Assert the entire payload so moving between answer
  // links cannot lose or misattribute any step.
  expect(saved.practice2).toBe([
    'Step 1: Start: accounting basics\nMy second entry',
    'Step 2: Assets + sales',
    'Step 3: Liabilities + purchases',
    'Step 4: Reconcile + statements',
    'Step 5: Month-end practice file',
  ].join('\n\n'));
  expect(saved).not.toHaveProperty('selfCheck');
  expect(screen.getByLabelText('Your self-check answer')).toHaveValue('Draft only');
  expect(location.pathname).toBe('/');
});

it('keeps the step workspace mounted while editing a steps answer and saves every step', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ section_id: 'ch-1', version: 2 }));
  vi.stubGlobal('fetch', send);
  const savedPractice2 = [
    'Step 1: Start: accounting basics\nMy second entry',
    'Step 2: Assets + sales',
    'Step 3: Liabilities + purchases',
    'Step 4: Reconcile + statements',
    'Step 5: Month-end practice file',
  ].join('\n\n');
  render(<LessonWorkbook {...props} section={fullChapters[0]} response={{
    section_id: 'ch-1', version: 1, reviewed: false, updated_at: 'now',
    answers: { notes: '', practice1: '', practice2: savedPractice2, practice3: '', nextGoal: '' },
  }} />);
  fireEvent.click(screen.getByRole('link', { name: 'Practice 2' }));
  await waitFor(() => expect(document.activeElement?.id).toBe('ch-1-practice2'));
  // The workspace renders one box per step; step 1 carries the saved entry.
  expect(screen.getByLabelText('Step 2: Assets + sales')).toBeInTheDocument();
  const step3 = screen.getByLabelText('Step 3: Liabilities + purchases');
  expect(screen.getByLabelText('Step 4: Reconcile + statements')).toBeInTheDocument();
  expect(screen.getByLabelText('Step 5: Month-end practice file')).toBeInTheDocument();
  fireEvent.change(step3, { target: { value: 'Liability entry' } });
  // Editing must not flip the field out of the step workspace mid-edit:
  // every step box is still mounted and holds its own text.
  expect(screen.getByLabelText('Step 3: Liabilities + purchases')).toHaveValue('Liability entry');
  expect(screen.getByLabelText('Step 2: Assets + sales')).toBeInTheDocument();
  expect(document.getElementById('ch-1-practice2')).toHaveValue('My second entry');
  fireEvent.click(screen.getByRole('link', { name: 'Notes' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const saved = JSON.parse(send.mock.calls[0][1].body).answers;
  expect(saved.practice2).toBe([
    'Step 1: Start: accounting basics\nMy second entry',
    'Step 2: Assets + sales',
    'Step 3: Liabilities + purchases\nLiability entry',
    'Step 4: Reconcile + statements',
    'Step 5: Month-end practice file',
  ].join('\n\n'));
});

it('never moves off an unsaved answer when saving fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Cannot save' }, { status: 503 })));
  render(<LessonWorkbook {...props} section={fullChapters[0]} />);
  fireEvent.change(screen.getByLabelText(/My key ideas/), { target: { value: 'Keep my answer' } });
  fireEvent.click(screen.getByRole('link', { name: 'Practice 3' }));
  await screen.findByText('Cannot save');
  expect(screen.getByLabelText(/My key ideas/)).toHaveValue('Keep my answer');
  expect(screen.queryByLabelText(/My answer for practice 3/i)).toBeNull();
});

it('does not create links to missing activities or accept a field from another chapter', () => {
  window.history.replaceState(null, '', '?section=ch-2&answer=practice3');
  render(<DigitalWorkbook {...props} sections={sections} responses={[]} showTimeclock={false} />);
  expect(screen.queryByRole('link', { name: 'Practice 3' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Study and notice' })).toBeVisible();
});


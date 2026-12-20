import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';
import { BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';
import { emptyWorkbookAnswers } from '@/lib/lms/workbook-validation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const workbook = {
  id: 'book',
  slug: 'prestige-elevation-cosmetology',
  title: 'Prestige Elevation Cosmetology Apprenticeship Workbook',
  program_id: 'program',
  cover_image: '/images/pexels/cosmetology.webp',
};
const sections = [1, 2].map((number) => ({
  id: `section-${number}`,
  workbook_id: 'book',
  section_number: number,
  title: `Study topic ${number}`,
  unit: 'Orientation',
  pdf_page: number * 2 + 3,
  prompts: [
    'Explain your learning goal.',
    'Describe a respectful response.',
    'Plan your next practice.',
  ],
  lesson_id: null,
}));

it('shows one section at a time and restores saved answers on reopening', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ section_id: 'section-1', version: 1 }), { status: 200 }),
    );
  vi.stubGlobal('fetch', fetchMock);
  const view = render(
    <DigitalWorkbook
      accountId="current-user"
      workbook={workbook}
      sections={sections}
      responses={[]}
      readOnly={false}
    />,
  );
  const region = screen.getByRole('region', { name: '1. Study topic 1' });
  fireEvent.change(within(region).getAllByRole('textbox')[0], {
    target: { value: 'My saved learning notes' },
  });
  fireEvent.click(within(region).getAllByRole('button', { name: 'Save answers' })[0]);
  await waitFor(() =>
    expect(within(region).getByRole('status')).toHaveTextContent('Saved to your account'),
  );
  // Independent chapter drafts may be opened without clearing saved answers.
  // Saving chapter writing alone still does not grant a completed review.
  expect(screen.getByRole('option', { name: '2. Study topic 2' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Choose a workbook section'), {
    target: { value: 'section-2' },
  });
  expect(screen.getByRole('region', { name: '2. Study topic 2' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Choose a workbook section'), {
    target: { value: 'section-1' },
  });
  expect(screen.getByRole('region', { name: '1. Study topic 1' })).toBeVisible();
  view.unmount();
  render(
    <DigitalWorkbook
      workbook={workbook}
      sections={sections}
      responses={[
        {
          section_id: 'section-1',
          answers: { ...emptyWorkbookAnswers(), notes: 'My saved learning notes' },
          reviewed: false,
          version: 1,
          updated_at: 'now',
        },
      ]}
      readOnly={false}
    />,
  );
  expect(
    within(screen.getByRole('region', { name: '1. Study topic 1' })).getAllByRole('textbox')[0],
  ).toHaveValue('My saved learning notes');
});

it('unlocks the next section only after a saved review, without losing written responses', () => {
  render(
    <DigitalWorkbook
      accountId="current-user"
      workbook={workbook}
      sections={sections}
      responses={[{
        section_id: 'section-1',
        answers: {
          notes: 'I studied the safety procedures.',
          practice1: 'I explained a detailed learning goal.',
          practice2: 'I described an appropriate workplace response.',
          practice3: 'I wrote my practice plan for the week.',
          nextGoal: 'I will review the next section tomorrow.',
        },
        reviewed: true,
        version: 1,
        updated_at: 'now',
      }]}
      readOnly={false}
    />,
  );
  expect(screen.getByRole('option', { name: /2\. Study topic 2/ })).not.toBeDisabled();
  fireEvent.change(screen.getByLabelText('Choose a workbook section'), {
    target: { value: 'section-2' },
  });
  expect(screen.getByRole('region', { name: '2. Study topic 2' })).toBeVisible();
});

it('keeps administrator previews read-only', () => {
  render(
    <DigitalWorkbook
      accountId="current-user"
      workbook={workbook}
      sections={sections}
      responses={[]}
      readOnly
    />,
  );
  expect(screen.getByText(/Read-only preview/)).toBeVisible();
  for (const input of screen.getAllByRole('textbox')) expect(input).toBeDisabled();
  for (const button of screen.getAllByRole('button', { name: 'Save answers' }))
    expect(button).toBeDisabled();
});

it('enables the bookkeeping self-check only after restoring its browser draft', () => {
  const key = 'workbook-self-check-draft:current-user:section-1';
  const workbookView = (
    <DigitalWorkbook
      accountId="current-user"
      workbook={{ ...workbook, slug: BOOKKEEPING_WORKBOOK_SLUG }}
      sections={[sections[0]]}
      responses={[]}
      readOnly={false}
    />
  );
  const initialMarkup = document.createElement('div');
  initialMarkup.innerHTML = renderToStaticMarkup(workbookView);
  expect(initialMarkup.querySelector('#section-1-self-check')).toBeDisabled();

  sessionStorage.setItem(key, JSON.stringify({ text: 'Recovered self-check', basedOn: '' }));
  try {
    render(workbookView);
    expect(screen.getByRole('textbox', { name: 'Your self-check answer' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'Your self-check answer' })).toHaveValue('Recovered self-check');
  } finally {
    sessionStorage.removeItem(key);
  }
});

it.each([
  ['#section-2', 'second-id'],
  ['#section-second-id', 'second-id'],
  ['?section=2', 'second-id'],
  ['?chapter=2', 'second-id'],
  ['?chapter=1&section=2', 'second-id'],
  ['?section=2#section-first-id', 'first-id'],
  ['#section-999', 'first-id'],
])('opens the requested workbook section for %s', (location, expected) => {
  const previous = window.location.href;
  const linkedSections = sections.map((section, index) => ({
    ...section, id: index === 0 ? 'first-id' : 'second-id',
  }));
  try {
    window.history.replaceState(null, '', '/workbooks/book' + location);
    render(<DigitalWorkbook accountId="current-user" workbook={workbook} sections={linkedSections} responses={[]} readOnly={false} />);
    expect(screen.getByLabelText('Choose a workbook section')).toHaveValue(expected);
  } finally {
    window.history.replaceState(null, '', previous);
  }
});

it('keeps a bookmark for deliberately selected chapters, including next and previous', () => {
  const previousUrl = window.location.href;
  const previousState = window.history.state;
  const originalPath = '/workbooks/book?view=study&tag=a%2Bb';
  const routerState = { marker: 'existing-router-state' };
  const reviewed = { section_id: 'section-1', answers: {}, reviewed: true, version: 1, updated_at: '' };
  const mount = () => render(<DigitalWorkbook accountId="current-user" workbook={workbook} sections={sections} responses={[reviewed]} readOnly={false} />);
  try {
    window.history.replaceState(routerState, '', originalPath);
    const length = window.history.length;
    const view = mount();
    expect(window.location.hash).toBe('');
    fireEvent.change(screen.getByLabelText('Choose a workbook section'), { target: { value: 'section-2' } });
    const bookmarked = originalPath + '#section-section-2';
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(bookmarked);
    expect(window.history.state).toEqual(routerState);
    expect(window.history.length).toBe(length);
    view.unmount();
    mount();
    expect(screen.getByLabelText('Choose a workbook section')).toHaveValue('section-2');
    fireEvent.click(screen.getByRole('button', { name: 'Previous chapter' }));
    expect(window.location.hash).toBe('#section-section-1');
    fireEvent.click(screen.getByRole('button', { name: 'Next chapter' }));
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(bookmarked);
    expect(window.history.length).toBe(length);
  } finally {
    window.history.replaceState(previousState, '', previousUrl);
  }
});

it.each([BOOKKEEPING_WORKBOOK_SLUG, 'hvac-epa608-guided-practice'])(
  'waits for the %s editor before accepting notes or navigation',
  async (slug) => {
    const view = (
      <DigitalWorkbook accountId="hydration-learner" workbook={{ ...workbook, slug }}
        sections={[sections[0]]} responses={[]} readOnly={false} />
    );
    const initial = document.createElement('div');
    initial.innerHTML = renderToStaticMarkup(view);
    expect(initial.querySelector('#section-1-notes')).toBeDisabled();
    expect(initial.querySelector('#workbook-section')).toBeDisabled();
    const serverButton = (name: string) =>
      Array.from(initial.querySelectorAll('button')).find((button) => button.textContent === name);
    expect(serverButton('Save answers')).toBeDisabled();
    expect(serverButton('Next')).toBeDisabled();
    const action = slug === BOOKKEEPING_WORKBOOK_SLUG ? 'Open Practice 1 answer box' : 'Next';
    expect(serverButton(action)).toBeDisabled();

    const key = 'workbook-unsaved:hydration-learner:section-1';
    const recovered = { ...emptyWorkbookAnswers(), notes: 'My recovered notes' };
    sessionStorage.setItem(key, JSON.stringify({ answers: recovered, reviewed: false, expectedVersion: 0 }));
    const save = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ section_id: 'section-1', version: 1 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', save);
    try {
      render(view);
      const notes = screen.getByRole('textbox', { name: /My key ideas/ });
      expect(notes).toBeEnabled();
      expect(notes).toHaveValue(recovered.notes);
      expect(screen.getByLabelText('Choose a workbook section')).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: action }));
      expect(await screen.findByRole('textbox', { name: 'My answer for practice 1' })).toBeEnabled();
      expect(JSON.parse(save.mock.calls[0][1].body)).toMatchObject({ answers: recovered });
      expect(sessionStorage.getItem(key)).toBeNull();
    } finally {
      sessionStorage.removeItem(key);
      sessionStorage.removeItem('workbook-screen:hydration-learner:section-1');
    }
  },
);

it.each([false, true])('allows navigation when storage is blocked, readOnly=%s', async (readOnly) => {
  const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('Storage unavailable', 'SecurityError');
  });
  try {
    render(
      <DigitalWorkbook accountId="blocked-storage" workbook={{ ...workbook, slug: BOOKKEEPING_WORKBOOK_SLUG }}
        sections={[sections[0]]} responses={[]} readOnly={readOnly} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Bookkeeping chapters now show the worked-example screen before Practice 1.
    await screen.findByRole('heading', { name: 'Worked example' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const answer = await screen.findByRole('textbox', { name: 'My answer for practice 1' });
    expect(answer).toHaveProperty('disabled', readOnly);
    expect(screen.getByRole('button', { name: 'Save answers' })).toHaveProperty('disabled', readOnly);
  } finally {
    blocked.mockRestore();
    sessionStorage.removeItem('workbook-screen:blocked-storage:section-1');
  }
});

it.each([false, true])('guards the embedded project lab until ready, readOnly=%s', (readOnly) => {
  const view = (
    <DigitalWorkbook accountId="lab-reader" workbook={{ ...workbook, slug: 'business-esb-retail-projects' }}
      sections={[{ ...sections[0], section_number: 13 }]} responses={[]} readOnly={readOnly} />
  );
  const initial = document.createElement('div');
  initial.innerHTML = renderToStaticMarkup(view);
  const calculation = 'Regular gross margin (%)';
  const explanation = 'Explain your decision and show your working';
  expect(within(initial).getByLabelText(calculation)).toBeDisabled();
  expect(within(initial).getByLabelText(explanation)).toBeDisabled();
  expect(within(initial).getByText('Business & retail project lab')).toBeTruthy();

  render(view);
  expect(screen.getByLabelText(calculation)).toBeEnabled();
  expect(screen.getByLabelText(explanation)).toBeEnabled();
  fireEvent.click(screen.getByLabelText('Selling price, excluding tax'));
  fireEvent.change(screen.getByLabelText(calculation), { target: { value: '40' } });
  fireEvent.change(screen.getByLabelText('Discounted price before tax ($)'), { target: { value: '27' } });
  fireEvent.change(screen.getByLabelText('Receipt total including tax ($)'), { target: { value: '28.89' } });
  fireEvent.change(screen.getByLabelText(explanation), { target: { value: 'I calculated gross margin before applying tax.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Check this case' }));
  expect(screen.getByRole('button', { name: 'Add this attempt to Practice 3' })).toHaveProperty('disabled', readOnly);
});

it('lets a read-only preview browse authorized chapters without a saved learner review', () => {
  const previousUrl = window.location.href;
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  try {
    window.history.replaceState(window.history.state, '', '/workbooks/preview#section-1');
    render(
      <DigitalWorkbook accountId="preview" workbook={{ ...workbook, slug: BOOKKEEPING_WORKBOOK_SLUG }}
        sections={sections} responses={[]} readOnly />,
    );
    const next = screen.getByRole('button', { name: 'Next chapter' });
    expect(screen.queryByText(/Complete the writing and save your chapter review/)).toBeNull();
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(screen.getByLabelText('Choose a workbook section')).toHaveValue('section-2');
    expect(next).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save answers' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous chapter' }));
    expect(screen.getByLabelText('Choose a workbook section')).toHaveValue('section-1');
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState(window.history.state, '', previousUrl);
  }
});

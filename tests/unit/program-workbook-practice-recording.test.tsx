import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';
import { emptyWorkbookAnswers } from '@/lib/lms/workbook-validation';

// Exercise the actual workbook writer and reopen path; GPU rendering and
// authored exercise correctness are tested by their own component suites.
const practice = vi.hoisted(() => ({
  record: 'Virtual practice: section-specific decision\nMy reasoning: checked the supplied case.',
  results: [] as boolean[],
}));
vi.mock('@/components/lms/BeautyWorkbookSimulator', () => ({
  default: ({
    visible,
    onRecord,
    readOnly,
  }: {
    visible: boolean;
    readOnly: boolean;
    onRecord: (text: string) => Promise<boolean>;
  }) =>
    visible ? (
      <button
        disabled={readOnly}
        onClick={async () => {
          practice.results.push(await onRecord(practice.record));
        }}
      >
        Record virtual practice
      </button>
    ) : null,
}));
vi.mock('@/components/lms/BarberWorkbookSimulator', () => ({ default: () => null }));
vi.mock('@/components/lms/BusinessWorkbookSimulator', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  practice.results = [];
});

const workbook = {
  id: 'book',
  slug: 'prestige-elevation-cosmetology',
  title: 'Cosmetology workbook',
  program_id: 'program',
  cover_image: '/images/cosmetology.webp',
};
const section = {
  id: 'section-12',
  workbook_id: 'book',
  section_number: 12,
  title: 'Haircutting Techniques',
  unit: 'Hair services',
  pdf_page: 12,
  prompts: ['Explain your plan.', 'Describe your method.', 'Explain the review.'],
  lesson_id: null,
};
const original = {
  ...emptyWorkbookAnswers(),
  notes: 'My own notes',
  practice3: 'My existing assignment response',
};
const response = {
  section_id: section.id,
  answers: original,
  reviewed: false,
  version: 4,
  updated_at: '2026-12-21T19:00:00Z',
};

async function openPractice() {
  for (
    let step = 0;
    step < 4 && !screen.queryByRole('button', { name: 'Record virtual practice' });
    step++
  ) {
    const next = screen
      .getAllByRole('button', { name: /^Next/ })
      .find((button) => !(button as HTMLButtonElement).disabled);
    if (!next) throw Error('Practice slide was not reachable');
    fireEvent.click(next);
    await waitFor(() => expect(next).not.toBeDisabled());
  }
  return screen.getByRole('button', { name: 'Record virtual practice' });
}

it('appends a formative attempt through authenticated versioned saving, preserves existing work and reopens it without granting review', async () => {
  let stored = { ...response, answers: { ...original } };
  const writes: Array<Record<string, any>> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, options) => {
      if (options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        writes.push(body);
        expect(options.headers['x-workbook-owner']).toBe('learner-a');
        expect(body.expectedVersion).toBe(stored.version);
        stored = {
          ...stored,
          answers: body.answers,
          reviewed: body.reviewed,
          version: stored.version + 1,
        };
      }
      return new Response(JSON.stringify(stored), { status: 200 });
    }),
  );
  const view = render(
    <DigitalWorkbook
      accountId="learner-a"
      workbook={workbook}
      sections={[section]}
      responses={[response]}
      readOnly={false}
    />,
  );
  fireEvent.click(await openPractice());
  await waitFor(() => expect(practice.results).toEqual([true]));
  expect(stored.answers.notes).toBe(original.notes);
  expect(stored.answers.practice3).toBe(`${original.practice3}\n\n${practice.record}`);
  expect(stored.reviewed).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Record virtual practice' }));
  await waitFor(() => expect(practice.results).toEqual([true, true]));
  expect(writes).toHaveLength(1);
  view.unmount();
  sessionStorage.clear();
  render(
    <DigitalWorkbook
      accountId="learner-a"
      workbook={workbook}
      sections={[section]}
      responses={[stored]}
      readOnly={false}
    />,
  );
  await openPractice();
  for (let step = 0; step < 2; step++) {
    const next = screen
      .getAllByRole('button', { name: /^Next/ })
      .find((button) => !(button as HTMLButtonElement).disabled)!;
    fireEvent.click(next);
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: `Practice ${step + 2}`, exact: true }),
      ).toBeInTheDocument(),
    );
  }
  expect(screen.getByDisplayValue(/My existing assignment response/)).toHaveValue(
    stored.answers.practice3,
  );
});

it('keeps the attempted work available and reports failure when storage rejects it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () => new Response(JSON.stringify({ error: 'Storage unavailable' }), { status: 503 }),
    ),
  );
  render(
    <DigitalWorkbook
      accountId="learner-b"
      workbook={workbook}
      sections={[section]}
      responses={[response]}
      readOnly={false}
    />,
  );
  fireEvent.click(await openPractice());
  await waitFor(() => expect(practice.results).toEqual([false]));
  expect(
    screen.getByText(/Storage unavailable/, { selector: '[role="status"]' }),
  ).toBeInTheDocument();
  expect(
    sessionStorage.getItem(`workbook-draft:learner-b:${section.id}`) ??
      JSON.stringify(sessionStorage),
  ).toContain('Virtual practice');
});

it('read-only preview cannot record attempts', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(
    <DigitalWorkbook
      accountId="learner-c"
      workbook={workbook}
      sections={[section]}
      responses={[response]}
      readOnly={true}
    />,
  );
  expect(await openPractice()).toBeDisabled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('refuses overflow without truncating a full existing response', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(
    <DigitalWorkbook
      accountId="learner-d"
      workbook={workbook}
      sections={[section]}
      responses={[{ ...response, answers: { ...original, practice3: 'x'.repeat(6000) } }]}
      readOnly={false}
    />,
  );
  fireEvent.click(await openPractice());
  await waitFor(() => expect(practice.results).toEqual([false]));
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.getByText(/Practice 3 has a 6,000-character limit/)).toBeInTheDocument();
});

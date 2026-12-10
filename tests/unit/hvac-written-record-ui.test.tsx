import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import HvacPracticalWork, { HvacPracticalReviews } from '@/components/lms/HvacPracticalWork';
import {
  checkHvacAnswers,
  getHvacPracticalRubric,
  type HvacPracticalAttempt,
} from '@/lib/lms/hvac-workbook-practicals';

vi.mock('@/components/lms/WorkbookNarration', () => ({
  default: ({ text }: { text: string }) => <div data-testid="spoken-case">{text}</div>,
}));

const endpoint = '/api/learner/hvac-practicals';
const accountId = 'fixture-learner';
const rubric = getHvacPracticalRubric(8)!;
const original = {
  classification: 'Identify the factory and nameplate evidence first.',
  running: '9',
  stopped: '7',
  reasoning: 'My working uses two separate recovery percentages.',
  inspection: 'Record each observation and the points requiring supervision.',
};
const corrected = { ...original, stopped: '8' };
const comments = 'Recheck the calculation for the inoperative compressor.';
const marks = (met: boolean) =>
  Object.fromEntries(rubric.competencies.map((row) => [row.key, met]));
const first: HvacPracticalAttempt = {
  id: 'first-attempt',
  learnerId: accountId,
  chapter: 8,
  rubric,
  submittedAt: '2026-07-01T14:00:00Z',
  status: 'revision_required',
  answers: original,
  checks: checkHvacAnswers(8, original)!,
  review: {
    decision: 'revision_required',
    comments,
    reviewedAt: '2026-07-01T15:00:00Z',
    competencyResults: marks(false),
  },
};
const submitted: HvacPracticalAttempt = {
  ...first,
  id: 'corrected-attempt',
  submittedAt: '2026-07-02T14:00:00Z',
  status: 'submitted',
  answers: corrected,
  checks: checkHvacAnswers(8, corrected)!,
  review: null,
};
const page = { accountId, rubric, attempts: [] };
const draftKey = ['hvac-written-v1', accountId, rubric.lessonId, 'first'].join('.');
function mockApi(...responses: (unknown | Response)[]) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (!responses.length) throw Error('Unexpected request');
    const body = responses.shift();
    return body instanceof Response ? body : Response.json(body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
function posted(request: ReturnType<typeof mockApi>, action: 'submit' | 'review') {
  const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  const [url, init] = posts[0];
  expect(url).toBe(endpoint);
  if (action === 'submit')
    expect(new Headers(init.headers).get('x-workbook-owner')).toBe(accountId);
  const body = JSON.parse(String(init.body));
  expect(body.action).toBe(action);
  return body;
}
const button = (name: string) => screen.getByRole('button', { name });
const change = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const attestation = () => screen.getByRole('checkbox', { name: /I completed this simulated case/ });
const record = () => screen.findByRole('group', { name: 'Your service record' });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('requires complete work, valid numbers and a fresh attestation, sends owner-bound answers once and reloads the saved submission', async () => {
  const request = mockApi(page, { success: true }, { ...page, attempts: [submitted] });
  render(<HvacPracticalWork chapter={8} />);
  const inputs = within(await record()).getAllByRole('textbox');
  expect(request.mock.calls[0][0]).toBe(endpoint + '?chapter=8');
  expect(screen.getByTestId('spoken-case')).toHaveTextContent(rubric.scenario);
  const submit = button('Submit for instructor review');
  expect(submit).toBeDisabled();
  rubric.fields.forEach((field, i) =>
    change(inputs[i], corrected[field.key as keyof typeof corrected]),
  );
  expect(submit).toBeDisabled();
  fireEvent.click(attestation());
  expect(submit).toBeEnabled();
  change(inputs[1], '9 oz');
  expect(attestation()).not.toBeChecked();
  fireEvent.click(attestation());
  expect(submit).toBeDisabled();
  change(inputs[1], '9');
  change(inputs[0], 'short');
  fireEvent.click(attestation());
  expect(submit).toBeDisabled();
  change(inputs[0], corrected.classification);
  expect(JSON.parse(sessionStorage.getItem(draftKey)!)).toEqual(corrected);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(attestation());
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(await screen.findByText(/Submitted for instructor review/)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(sessionStorage.getItem(draftKey)).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
  expect(posted(request, 'submit')).toEqual({
    action: 'submit',
    chapter: 8,
    answers: corrected,
    previousAttemptId: null,
    learnerAttestation: true,
  });
});

it('shows the original while editing, requires an actual change and retains both attempts after correction', async () => {
  const request = mockApi(
    { ...page, attempts: [first] },
    { success: true },
    { ...page, attempts: [submitted, first] },
  );
  render(<HvacPracticalWork chapter={8} />);
  const group = await screen.findByRole('group', { name: 'Correct your submission' });
  expect(screen.getByText(comments)).toBeVisible();
  expect(screen.getByText(/Recheck this value/)).toBeVisible();
  const field = within(group).getByRole('textbox', { name: /compressor inoperative/ });
  expect(field).toHaveValue('7');
  fireEvent.click(attestation());
  const submit = button('Submit correction');
  expect(submit).toBeDisabled();
  change(field, '8');
  expect(submit).toBeDisabled();
  fireEvent.click(attestation());
  fireEvent.click(submit);
  expect(await screen.findByText(/Correction 1 · submitted/)).toBeVisible();
  expect(screen.getByText(/Previously submitted — 7/)).toBeVisible();
  const previous = screen.getByText(/Original submission · revision required/);
  fireEvent.click(previous);
  expect(within(previous.closest('details')!).getByText('7')).toBeVisible();
  expect(screen.getByText(comments)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(posted(request, 'submit')).toEqual({
    action: 'submit',
    chapter: 8,
    answers: corrected,
    previousAttemptId: first.id,
    learnerAttestation: true,
  });
});

it('isolates draft recovery by owner and retains unsent answers after a conflict', async () => {
  const request = mockApi(page, Response.json({}, { status: 409 }), {
    ...page,
    accountId: 'other-fixture',
  });
  sessionStorage.setItem(draftKey, JSON.stringify(corrected));
  render(<HvacPracticalWork chapter={8} />);
  expect(await screen.findByText(/Recovered your unsent work/)).toBeVisible();
  fireEvent.click(attestation());
  fireEvent.click(button('Submit for instructor review'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/newer record/i);
  expect(JSON.parse(sessionStorage.getItem(draftKey)!)).toEqual(corrected);
  fireEvent.click(button('Reload saved work'));
  expect(within(await record()).getAllByRole('textbox')[0]).toHaveValue('');
  expect(screen.queryByDisplayValue(original.classification)).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  { readOnly: true, preview: false },
  { readOnly: false, preview: true },
])(
  'prevents editing, submission and recovery in local or server preview %j',
  async ({ readOnly, preview }) => {
    sessionStorage.setItem(draftKey, JSON.stringify(corrected));
    const request = mockApi({ ...page, preview });
    render(<HvacPracticalWork chapter={8} readOnly={readOnly} />);
    const controls = within(await screen.findByRole('group', { name: 'Instructor preview' }));
    for (const input of controls.getAllByRole('textbox')) {
      expect(input).toBeDisabled();
      expect(input).toHaveValue('');
    }
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Submit/ })).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it.each(['submitted', 'approved', 'rejected'] as const)(
  'does not reopen a %s attempt for editing',
  async (status) => {
    const request = mockApi({ ...page, attempts: [{ ...submitted, status }] });
    render(<HvacPracticalWork chapter={8} />);
    expect(await screen.findByText(/Original submission/)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it('rejects unrelated chapter content and never exposes a form after access denial', async () => {
  mockApi({ ...page, rubric: getHvacPracticalRubric(9) }, Response.json({}, { status: 403 }));
  render(<HvacPracticalWork chapter={8} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be verified/);
  fireEvent.click(button('Retry'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/course access/);
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('requires every competency and comments for approval, submits against the new attempt only and refreshes the assigned queue', async () => {
  const request = mockApi(
    { submissions: [{ ...submitted, history: [first] }] },
    { success: true },
    { submissions: [] },
  );
  render(<HvacPracticalReviews />);
  const article = await screen.findByRole('article');
  expect(request.mock.calls[0][0]).toBe(endpoint + '?queue=1');
  expect(within(article).getByText(/Previously submitted — 7/)).toBeVisible();
  expect(within(article).getByText(/Original submission/)).toBeVisible();
  const approve = button('Approve written work');
  const rows = within(article).getAllByRole('checkbox');
  expect(rows).toHaveLength(rubric.competencies.length);
  for (const row of rows) fireEvent.click(row);
  expect(approve).toBeDisabled();
  change(screen.getByRole('textbox'), 'Reviewed the correction.');
  fireEvent.click(rows[0]);
  expect(approve).toBeDisabled();
  fireEvent.click(rows[0]);
  expect(approve).toBeEnabled();
  fireEvent.click(approve);
  expect(await screen.findByText(/No submissions are waiting/)).toBeVisible();
  expect(posted(request, 'review')).toEqual({
    action: 'review',
    submissionId: submitted.id,
    decision: 'approved',
    comments: 'Reviewed the correction.',
    competencyResults: marks(true),
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('prevents approval of an incorrect calculation and sends individual marks with a correction request', async () => {
  const request = mockApi(
    { submissions: [{ ...first, status: 'submitted', review: null }] },
    { success: true },
    { submissions: [] },
  );
  render(<HvacPracticalReviews />);
  const article = await screen.findByRole('article');
  expect(within(article).getByText(/Calculations correct 1 of 2/)).toBeVisible();
  const rows = within(article).getAllByRole('checkbox');
  rows.forEach((row) => fireEvent.click(row));
  expect(button('Request correction')).toBeDisabled();
  change(screen.getByRole('textbox'), comments);
  expect(button('Approve written work')).toBeDisabled();
  fireEvent.click(rows[1]);
  fireEvent.click(button('Request correction'));
  expect(await screen.findByText(/No submissions are waiting/)).toBeVisible();
  expect(posted(request, 'review')).toEqual({
    action: 'review',
    submissionId: first.id,
    decision: 'revision_required',
    comments,
    competencyResults: { ...marks(true), [rubric.competencies[1].key]: false },
  });
});

it('keeps the instructor draft on a failed decision and asks before permanent rejection', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const request = mockApi({ submissions: [submitted] }, Response.json({}, { status: 409 }));
  render(<HvacPracticalReviews />);
  const input = await screen.findByRole('textbox');
  change(input, comments);
  const reject = button('Reject permanently');
  fireEvent.click(reject);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(reject);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(await screen.findByRole('alert')).toHaveTextContent(/newer record/);
  expect(input).toHaveValue(comments);
  expect(posted(request, 'review').decision).toBe('rejected');
  expect(reject).toBeEnabled();
});

it('does not represent a failed instructor lookup as an empty assignment list', async () => {
  mockApi(Response.json({}, { status: 503 }), { submissions: [] });
  render(<HvacPracticalReviews />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/No submissions are waiting/)).toBeNull();
  fireEvent.click(button('Refresh assigned submissions'));
  await waitFor(() => expect(screen.getByText(/No submissions are waiting/)).toBeVisible());
});

it('keeps a learner worksheet locked when no authenticated account is returned', async () => {
  const request = mockApi({ rubric, attempts: [] });
  render(<HvacPracticalWork chapter={8} />);
  expect(await screen.findByRole('heading', { name: rubric.title })).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /Submit for instructor review/ })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('retains the correction draft when the server does not confirm the save', async () => {
  const request = mockApi({ ...page, attempts: [first] }, { success: false });
  render(<HvacPracticalWork chapter={8} />);
  const group = await screen.findByRole('group', { name: 'Correct your submission' });
  change(within(group).getByRole('textbox', { name: /compressor inoperative/ }), '8');
  fireEvent.click(attestation());
  fireEvent.click(button('Submit correction'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(button('Submit correction')).toBeEnabled();
  expect(
    JSON.parse(
      sessionStorage.getItem(['hvac-written-v1', accountId, rubric.lessonId, first.id].join('.'))!,
    ),
  ).toEqual(corrected);
  expect(screen.queryByText(/Correction 1 · submitted/)).toBeNull();
  expect(posted(request, 'submit').previousAttemptId).toBe(first.id);
});

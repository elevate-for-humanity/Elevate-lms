import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { serviceLesson, systems } from '@/lib/lms/hvac-service-call';
import HvacCompletionReview from '@/components/lms/HvacCompletionReview';
import HvacServiceCalls from '@/components/lms/HvacServiceCalls';

vi.mock('@/components/lms/WorkbookNarration', () => ({ default: () => null }));
vi.mock('@/components/lms/HvacEquipmentScene', () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const scores = systems.map((system, i) => ({
  system,
  attempts: i === 0 ? 2 : i === 1 ? 1 : 0,
  best: i === 0 ? 100 : i === 1 ? 0 : null,
  mastered: i === 0,
  updatedAt: i === 2 ? null : '2026-12-10T14:00:00Z',
}));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('checks only the signed-in owner’s saved Chapter 14 scores and updates after diagnosis without awarding course credit', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ accountId, scores }))
    .mockResolvedValueOnce(
      Response.json({
        accountId,
        scores: [{ ...scores[0], attempts: 3 }, ...scores.slice(1)],
      }),
    );
  vi.stubGlobal('fetch', request);
  render(<HvacCompletionReview accountId={accountId} readOnly={false} />);
  expect(request).not.toHaveBeenCalled();
  click('View saved service-call scores');
  expect(await screen.findByText(/2 finished · Best 100\/100 · Passed/)).toBeVisible();
  expect(screen.getByText(/1 finished · Best 0\/100 · Review required/)).toBeVisible();
  expect(screen.getByText(/0 finished · Best pending · Not started/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open Chapter 14' })).toHaveAttribute(
    'href',
    '#section-14',
  );
  expect(request.mock.calls[0][0]).toContain('lessonId=' + serviceLesson + '&serviceCall=summary');
  expect(request.mock.calls[0][1]).toEqual({
    cache: 'no-store',
    headers: { 'x-workbook-owner': accountId },
  });
  act(() => {
    window.dispatchEvent(new Event('hvac-service-score-saved'));
  });
  expect(await screen.findByText(/3 finished · Best 100\/100 · Passed/)).toBeVisible();
  expect(
    request.mock.calls.every(([url]) => url.startsWith('/api/learner/hvac-simulations?')),
  ).toBe(true);
});

it('rejects a stale scorecard from a different account, or an invalid mastery claim', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ accountId: 'someone-else', scores }))
    .mockResolvedValueOnce(
      Response.json({
        accountId,
        scores: [{ ...scores[0], best: 0 }, ...scores.slice(1)],
      }),
    );
  vi.stubGlobal('fetch', request);
  render(<HvacCompletionReview accountId={accountId} readOnly={false} />);
  for (let i = 1; i <= 2; i++) {
    click('View saved service-call scores');
    expect(await screen.findByText('The saved scorecard could not be verified.')).toBeVisible();
    expect(screen.queryByText(/finished · Best/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(i);
  }
});

it('prevents read-only teaching or guided practice from opening or altering a graded call', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  render(
    <>
      <HvacCompletionReview accountId={accountId} readOnly />
      <HvacServiceCalls accountId={accountId} readOnly />
    </>,
  );
  click('Open 3D trainer');
  expect(screen.queryByText('Open independent examination')).toBeNull();
  expect(screen.queryByText('View saved service-call scores')).toBeNull();
  cleanup();
  render(<HvacServiceCalls accountId={accountId} readOnly={false} guidedOnly />);
  click('Open 3D trainer');
  expect(screen.queryByText('Open independent examination')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('does not adopt another session’s service case and never writes for that account', async () => {
  const request = vi.fn().mockResolvedValueOnce(
    Response.json({
      accountId: 'switched',
      revision: 1,
      readings: [],
      choices: [],
      ticket: 'different account',
    }),
  );
  vi.stubGlobal('fetch', request);
  render(<HvacServiceCalls accountId={accountId} readOnly={false} />);
  click('Open 3D trainer');
  click('Open independent examination');
  expect(await screen.findByRole('alert')).toHaveTextContent('saved assessment is unavailable');
  expect(request.mock.calls[0][1].headers).toEqual({
    'x-workbook-owner': accountId,
  });
  expect(screen.queryByText('different account')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('uses the bound workbook account for each request, hides demonstration hints and clears the view on account changes', async () => {
  const view = {
    accountId,
    revision: 0,
    readings: [],
    attempts: 0,
    choices: ['Return airflow', 'Fan'],
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValueOnce(Response.json({ ...view, revision: 1, ticket: 'Weak cooling.' }));
  vi.stubGlobal('fetch', request);
  const { rerender } = render(<HvacServiceCalls accountId={accountId} readOnly={false} />);
  click('Open 3D trainer');
  click('Open independent examination');
  await screen.findByRole('button', { name: 'Start a randomized call' });
  click('Start a randomized call');
  await screen.findByText('Weak cooling.');
  expect(screen.queryByText('Next demonstration point')).toBeNull();
  expect(screen.queryByText(/Compare a visible obstruction/)).toBeNull();
  expect(request.mock.calls[1][1].headers['x-workbook-owner']).toBe(accountId);
  rerender(<HvacServiceCalls accountId="other" readOnly={false} />);
  await waitFor(() => expect(screen.queryByText('Weak cooling.')).toBeNull());
});

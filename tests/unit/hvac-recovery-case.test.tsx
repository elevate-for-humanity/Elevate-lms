import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import HvacRecoveryCase from '@/components/lms/HvacRecoveryCase';
import exercise from '@/content/hvac-sims/sim-09.json';

vi.mock('@/components/lms/WorkbookNarration', () => ({
  default: ({ text }: { text: string }) => <span data-testid="spoken">{text}</span>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function choose(name: RegExp) {
  fireEvent.click(screen.getByRole('button', { name }));
}

it('preserves the authored recovery case and links each correction back to a real decision', () => {
  expect(exercise.id).toBe('sim-09');
  const steps = exercise.steps;
  expect(steps[exercise.entryStep]).toBe(steps.s1);
  const reached = new Set([exercise.entryStep]);
  const decisions = [];
  for (const id of reached) {
    const step = steps[id as keyof typeof steps];
    expect(step.id).toBe(id);
    if (id === exercise.passingStep) {
      expect(step.options).toHaveLength(0);
      continue;
    }
    const options: { label: string; correct?: boolean; next: string }[] = step.options;
    if (options.length > 1) {
      decisions.push(id);
      expect(options.filter((item) => item.correct)).toHaveLength(1);
    } else {
      expect(options).toHaveLength(1);
      expect(steps[options[0].next as keyof typeof steps].options.length).toBeGreaterThan(1);
    }
    for (const option of options) {
      expect(steps).toHaveProperty(option.next);
      reached.add(option.next);
    }
  }
  expect(reached.size).toBe(Object.keys(steps).length);
  expect(decisions).toHaveLength(4);
  expect(steps.s2.options.find((option) => option.correct)?.label).toBe('0 inches Hg vacuum');
  expect(JSON.stringify(exercise)).not.toMatch(/44,539|80% of|50 lb capacity/);
});

it('uses the verified full charge, correct row and atmospheric reference with no save or credit', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<HvacRecoveryCase />);
  expect(screen.getByText(/full charge of 18 lb/, { selector: 'li' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'EPA service practice table' })).toHaveAttribute(
    'href',
    'https://www.epa.gov/section608/stationary-refrigeration-service-practice-requirements',
  );
  expect(screen.getByRole('link', { name: /82.156 Table 1/ })).toHaveAttribute(
    'href',
    'https://www.ecfr.gov/current/title-40/chapter-I/subchapter-C/part-82/subpart-F/section-82.156',
  );
  choose(/plan must account/);
  choose(/High pressure, below/);
  choose(/^0 inches/);
  choose(/table entry and its reference/);
  expect(screen.getByText('Case review complete')).toBeVisible();
  expect(screen.getByTestId('spoken')).toHaveTextContent(/Both equipment date columns agree/);
  expect(screen.getByText(/Corrections 0/)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('stops the prohibited venting branch, corrects both incorrect vacuum choices and rejects unsupported sign-off', () => {
  render(<HvacRecoveryCase />);
  choose(/Direct release/);
  expect(screen.getByTestId('spoken')).toHaveTextContent('Safety stop');
  choose(/Reconsider/);
  choose(/plan must account/);
  choose(/Medium pressure/);
  choose(/Try the row/);
  choose(/High pressure, below/);
  for (const option of [/^10 inches/, /^4 inches/, /^500 microns/]) {
    choose(option);
    expect(screen.queryByText('Case review complete')).toBeNull();
    choose(/Read the table again/);
  }
  choose(/^0 inches/);
  choose(/All 18 lb/);
  expect(screen.getByTestId('spoken')).toHaveTextContent('cannot verify a physical operation');
  choose(/Revise/);
  choose(/table entry and its reference/);
  expect(screen.getByText(/Corrections 6/)).toBeVisible();
  choose(/Restart recovery case/);
  expect(screen.queryByText('Case review complete')).toBeNull();
  expect(screen.getByRole('button', { name: /plan must account/ })).toBeEnabled();
});

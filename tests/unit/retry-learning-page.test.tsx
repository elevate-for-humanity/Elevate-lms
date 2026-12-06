import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as retry from '@/lib/lms/retry-learning-page';
import RootError from '@/apps/lms/app/error';
import CourseError from '@/apps/lms/app/lms/error';
import ApprenticeError from '@/apps/lms/app/apprentice/error';

vi.mock('@/lib/monitoring/index', () => ({ captureError: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(['/workbooks', '/workbooks/intuit-bookkeeping-guided-practice', '/apprentice/workbook',
  '/apprentice/dashboard', '/lms/dashboard', '/lms/courses/bookkeeping/lessons/lesson'])(
  'requests fresh server data without substituting a new URL at %s', pathname => {
    const reset = vi.fn(), reload = vi.fn();
    retry.retryLearningPage(reset, { pathname, reload });
    expect(reload).toHaveBeenCalledExactlyOnceWith();
    expect(reset).not.toHaveBeenCalled();
  },
);
it.each(['/workbooks-preview', '/apprenticeship', '/lms/courses-extra', '/employer/dashboard'])(
  'retains the existing boundary reset at %s', pathname => {
    const reset = vi.fn(), reload = vi.fn();
    retry.retryLearningPage(reset, { pathname, reload });
    expect(reset).toHaveBeenCalledExactlyOnceWith();
    expect(reload).not.toHaveBeenCalled();
  },
);
it.each([RootError, CourseError, ApprenticeError])('wires the retry button to server recovery', Boundary => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const retryPage = vi.spyOn(retry, 'retryLearningPage').mockImplementation(() => {});
  const reset = vi.fn();
  render(<Boundary error={new Error('temporary verification failure')} reset={reset} />);
  fireEvent.click(screen.getByRole('button', { name: /try.*again/i }));
  expect(retryPage).toHaveBeenCalledExactlyOnceWith(reset);
});

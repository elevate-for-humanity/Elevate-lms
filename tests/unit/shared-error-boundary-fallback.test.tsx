import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import LegacyErrorBoundary from '@/components/ErrorBoundary.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function FailedScene(): never { throw Error('WebGL failed'); }

it.each([['extensionless', ErrorBoundary], ['legacy JSX', LegacyErrorBoundary]])('%s preserves the supplied accessible task fallback', (_name, Boundary) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(<Boundary fallback={<p role="status">Use the task controls below.</p>}><FailedScene /></Boundary>);
  expect(screen.getByRole('status')).toHaveTextContent('Use the task controls below.');
});

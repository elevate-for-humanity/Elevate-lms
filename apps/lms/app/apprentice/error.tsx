'use client';

import { retryLearningPage } from '@/lib/lms/retry-learning-page';

import { ErrorBoundaryUI } from '@/components/ui/ErrorBoundary';

export default function ApprenticeError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorBoundaryUI
      error={error}
      reset={() => retryLearningPage(reset)}
      title="We couldn’t load this apprentice page"
      backHref="/apprentice"
      backLabel="Back to the apprentice portal"
    />
  );
}

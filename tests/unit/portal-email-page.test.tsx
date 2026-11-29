import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/communications/EmailWorkspace', () => ({
  EmailWorkspace: ({ guideHref }: { guideHref: string }) => (
    <a href={guideHref}>Mailbox help</a>
  ),
}));

import ApprenticeEmailPage, {
  dynamic as apprenticeDynamic,
  metadata as apprenticeMetadata,
} from '@/apps/lms/app/apprentice/email/page';
import LearnerEmailPage, {
  dynamic as learnerDynamic,
  metadata as learnerMetadata,
} from '@/apps/lms/app/lms/(app)/email/page';

afterEach(cleanup);

describe('scoped learner and apprentice email entry points', () => {
  it('uses one canonical inbox page while preserving dynamic private metadata', () => {
    expect(ApprenticeEmailPage).toBe(LearnerEmailPage);
    expect(apprenticeDynamic).toBe('force-dynamic');
    expect(learnerDynamic).toBe('force-dynamic');
    expect(apprenticeMetadata).toBe(learnerMetadata);
    expect(apprenticeMetadata.robots).toEqual({ index: false, follow: false });
  });

  it.each([ApprenticeEmailPage, LearnerEmailPage])(
    'renders the existing mailbox workspace and same-origin help',
    (Page) => {
      render(<Page />);
      expect(screen.getByRole('heading', { name: 'Interoffice Email', level: 1 })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Mailbox help' })).toHaveAttribute(
        'href', '/communications/email/help',
      );
    },
  );
});

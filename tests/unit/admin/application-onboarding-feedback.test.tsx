import { fireEvent, render, screen } from '@testing-library/react';
import ApplicationActions from '@/apps/admin/app/applications/review/[id]/ApplicationActions';

afterEach(() => vi.unstubAllGlobals());

it('keeps enrollment success visible while warning that its access email was not sent', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ enrollment_id: 'enrollment', onboarding_email_sent: false }),
  }));
  render(<ApplicationActions applicationId="application" currentStatus="submitted" programId="program" programInterest="bookkeeping" applicantEmail="learner@example.test" applicantName="Test Learner" />);
  fireEvent.click(screen.getByRole('button', { name: /enroll/i }));
  expect(await screen.findByText('Enrollment saved, but the onboarding email was not sent. Use Resend Onboarding Email to retry delivery.')).toBeInTheDocument();
  expect(screen.getByText(/Enrolled\. \(enrollment/)).toBeInTheDocument();
});

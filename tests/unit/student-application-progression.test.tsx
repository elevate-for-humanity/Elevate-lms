import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StudentApplicationForm from '@/apps/marketing/app/apply/student/StudentApplicationForm';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('saves each step without interrupting the active application or submitting on entry to review', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { container } = render(<StudentApplicationForm />);
  for (const [label, value] of Object.entries({
    'First Name': 'Test',
    'Last Name': 'Applicant',
    'Date of Birth': '1990-01-01',
    Email: 'test@example.com',
    Phone: '2025550147',
    'Street Address': '123 Test St',
    City: 'Indianapolis',
    'ZIP Code': '46226',
  })) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.queryByText('You have a saved application')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Program of Interest *' }), {
    target: { value: 'hvac-technician' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'How do you plan to pay? *' }), {
    target: { value: 'self_pay' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  // Step 4 (Background and support needs) is all optional; Continue moves
  // to step 5, Identity verification — the application collects the full
  // identity packet there (Dec 7 owner rule), so the walk must complete it
  // before Review. This test predates the identity step and stopped here.
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('heading', { name: 'Identity verification' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Social Security Number/), {
    target: { value: '123-45-6789' },
  });
  // ID type defaults to Driver's license, so the issuing state is required.
  fireEvent.change(screen.getByLabelText(/Issuing State/), { target: { value: 'IN' } });
  fireEvent.change(screen.getByLabelText(/ID Expiration Date/), {
    target: { value: '2030-01-01' },
  });
  const fileInputs = container.querySelectorAll('input[type="file"]');
  expect(fileInputs).toHaveLength(3);
  for (const [input, name] of [
    [fileInputs[0], 'id-front.jpg'],
    [fileInputs[1], 'id-back.jpg'],
    [fileInputs[2], 'selfie.jpg'],
  ] as const) {
    fireEvent.change(input, {
      target: { files: [new File(['image'], name, { type: 'image/jpeg' })] },
    });
  }
  const continueButton = screen.getByRole('button', { name: 'Continue' });
  fireEvent.click(continueButton);
  expect(screen.getByRole('heading', { name: 'Review and certify' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Submit Intake Application' })).not.toBe(
    continueButton,
  );
  expect(
    screen.queryByText(
      'Confirm the application certification and information-verification consent before submitting.',
    ),
  ).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps a shop referral on its designated program without offering unrelated programs', () => {
  render(
    <StudentApplicationForm
      initialProgram="barber-apprenticeship"
      lockedProgram
      initialHostShopName="Executivecutz"
    />,
  );
  for (const [label, value] of Object.entries({
    'First Name': 'Test',
    'Last Name': 'Applicant',
    'Date of Birth': '1990-01-01',
    Email: 'test@example.com',
    Phone: '2025550147',
    'Street Address': '123 Test St',
    City: 'Indianapolis',
    'ZIP Code': '46226',
  })) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  const program = screen.getByRole('combobox', { name: 'Program of Interest *' });
  expect(program).toBeDisabled();
  expect(program).toHaveValue('barber-apprenticeship');
  expect(screen.queryByRole('option', { name: 'HVAC Technician' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Cosmetology Apprenticeship' })).toBeNull();
  expect(screen.getByDisplayValue('Executivecutz')).toBeTruthy();
});

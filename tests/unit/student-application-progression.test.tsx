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
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('heading', { name: 'Identity verification' })).toBeInTheDocument();
  const continueButton = screen.getByRole('button', { name: 'Continue' });
  fireEvent.click(continueButton);
  expect(screen.getByText('Enter your complete 9-digit Social Security number or ITIN. / Ingrese su número completo de 9 dígitos de Seguro Social o ITIN.')).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
  // Deliberately invalid synthetic SSN and in-memory files: this test only
  // exercises client navigation, never submits or verifies a real identity.
  fireEvent.change(screen.getByLabelText('Social Security Number or ITIN'), { target: { value: '000-00-0000' } });
  fireEvent.change(screen.getByLabelText('Government-Issued ID Type *'), { target: { value: 'drivers_license' } });
  fireEvent.change(screen.getByLabelText('Issuing State'), { target: { value: 'IN' } });
  fireEvent.change(screen.getByLabelText('ID Expiration Date'), { target: { value: '2099-01-01' } });
  expect(container.querySelectorAll('input[type="file"]')).toHaveLength(3);
  for (const label of ['ID Front *', 'ID Back *', 'Current Selfie *']) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { files: [new File(['synthetic fixture'], 'fixture.png', { type: 'image/png' })] },
    });
  }
  fireEvent.click(continueButton);
  expect(screen.getByRole('heading', { name: 'Review and certify' })).toBeInTheDocument();
  const saved = localStorage.getItem('elevate_app_draft_student-apply');
  expect(saved).toBeTruthy();
  expect(JSON.parse(saved!)).toMatchObject({
    step: 6, data: { form: { idExpiration: '2099-01-01', ssn: '' } },
  });
  expect(saved).not.toContain('000-00-0000');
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

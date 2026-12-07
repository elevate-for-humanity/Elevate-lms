import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ProgramHolderAcknowledgements } from '@/components/program-holder/ProgramHolderAcknowledgements';

afterEach(cleanup);

it('presents recorded acknowledgements as completed instead of outstanding', () => {
  render(
    <ProgramHolderAcknowledgements recordedTypes={['rights', 'nda', 'non_compete']} />,
  );
  expect(screen.getByText(/All required acknowledgements are on file/)).toBeTruthy();
  expect(screen.getByText(/Rights and responsibilities — Recorded/)).toBeTruthy();
  expect(screen.getByText(/Confidentiality and student privacy — Recorded/)).toBeTruthy();
  expect(screen.getByText(/Non-compete and non-solicitation — Recorded/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Record acknowledgements' })).toBeNull();
});

it('treats a recorded confidentiality acknowledgement under any accepted type as recorded', () => {
  render(<ProgramHolderAcknowledgements recordedTypes={['rights', 'confidentiality', 'non_compete']} />);
  expect(screen.getByText(/All required acknowledgements are on file/)).toBeTruthy();
});

it('treats a non_disclosure acknowledgement row as the recorded confidentiality acknowledgement', () => {
  render(<ProgramHolderAcknowledgements recordedTypes={['rights', 'non_disclosure', 'non_compete']} />);
  expect(screen.getByText(/All required acknowledgements are on file/)).toBeTruthy();
  expect(screen.getByText(/Confidentiality and student privacy — Recorded/)).toBeTruthy();
});

it('keeps only the unrecorded acknowledgements actionable', () => {
  const { container } = render(
    <ProgramHolderAcknowledgements recordedTypes={['rights', 'nda']} />,
  );
  const rights = container.querySelector('input[name="rights"]') as HTMLInputElement;
  const nda = container.querySelector('input[name="nda"]') as HTMLInputElement;
  const nonCompete = container.querySelector('input[name="non_compete"]') as HTMLInputElement;
  expect(rights.checked).toBe(true);
  expect(rights.disabled).toBe(true);
  expect(nda.checked).toBe(true);
  expect(nda.disabled).toBe(true);
  expect(nonCompete.checked).toBe(false);
  expect(nonCompete.disabled).toBe(false);
  expect(nonCompete.required).toBe(true);
  expect(screen.getByRole('button', { name: 'Record acknowledgements' })).toBeTruthy();
});

it('renders the original unchecked form when nothing is recorded', () => {
  const { container } = render(<ProgramHolderAcknowledgements />);
  for (const name of ['rights', 'nda', 'non_compete']) {
    const input = container.querySelector(`input[name="${name}"]`) as HTMLInputElement;
    expect(input.checked).toBe(false);
    expect(input.disabled).toBe(false);
    expect(input.required).toBe(true);
  }
});

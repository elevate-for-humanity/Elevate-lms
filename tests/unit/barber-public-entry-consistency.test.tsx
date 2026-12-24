import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getProgramPricing } from '@/lib/programs/program-pricing';
import { BARBER_PROGRAM } from '@/lib/programs/catalog';
import BarberEligibilityPage from '@/apps/marketing/app/programs/barber-apprenticeship/eligibility/page';
import BarberPaymentPlanner from '@/components/programs/beauty/BarberPaymentPlanner';
import { BeautyEnrollmentPromotion } from '@/components/promotions/BeautyEnrollmentPromotion';

vi.mock('@/components/marketing/HeroVideo', () => ({ default: () => null }));
beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
  ok: true,
  // Shape of the real pricing API response; the calculator only confirms
  // apprenticeship pricing when source is the programs table.
  json: async () => ({ program_slug: 'barber-apprenticeship', program_name: 'Barber Apprenticeship', tuition_cents: 498000, deposit_default_cents: 60000, source: 'programs' }),
})));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps both older price catalogs aligned with the standard deposit and exact balance', () => {
  expect(getProgramPricing('barber-apprenticeship')).toMatchObject({ fullPrice: 4980, depositAmount: 600 });
  expect(BARBER_PROGRAM.pricing).toMatchObject({ full_price: 4980, setup_fee_amount: 600, remaining_balance: 4380 });
});

// PR #3420 made the public calculator full-payment-only; Elizabeth's
// Dec 24, 2026 ruling reversed that — the $600 deposit + payment plan is
// restored for the beauty/barber programs (commit ffac90b75), so the
// public calculator again offers the down-payment planner alongside
// pay-in-full. (The deposit RULE is unchanged: only self-pay applicants
// are ever asked for a deposit; workforce-funded paths never are.)
it('shows eligibility visitors the full tuition with pay-in-full and the restored deposit planner', async () => {
  render(BarberEligibilityPage());
  const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
  expect(payInFull).toBeEnabled();
  expect(payInFull).toHaveTextContent('$4,980');
  expect(screen.getByText(/Published tuition: \$4,980/)).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'Down payment calculator' })).toBeInTheDocument();
  expect(screen.getByText('Transfer Hours Calculator')).toBeInTheDocument();
  expect(screen.queryByText(/weekly payment is fixed/i)).not.toBeInTheDocument();
});

it('keeps the older planner on the full tuition and accepts coupon input without advertising an expired special', async () => {
  render(<BarberPaymentPlanner />);
  const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
  expect(payInFull).toHaveTextContent('$4,980');
  expect(screen.getByRole('spinbutton', { name: 'Down payment calculator' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /Coupon or promotion code/i })).toBeInTheDocument();
  expect(screen.queryByText(/October enrollment special/i)).not.toBeInTheDocument();
});

it('does not advertise expired public codes while keeping admissions-issued codes available', () => {
  const { container } = render(<BeautyEnrollmentPromotion programSlug="barber-apprenticeship" />);
  expect(container).not.toHaveTextContent(/OCT300|PAYFULL600/);
  expect(screen.getByText(/Enter a code provided by admissions/i)).toBeInTheDocument();
});

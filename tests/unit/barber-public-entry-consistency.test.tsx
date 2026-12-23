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

// Since PR #3420 the public calculator offers one full PayPal payment of
// the published tuition; the deposit choice and weekly terms live in the
// enrollment flow itself (the enroll page's deposit calculator and the
// funding gate above the calculator on this page), where the applicant's
// funding path is known — deposits are only asked of self-pay applicants.
// The two contract suites public-installment-selection and
// program-payment-application-handoff-contract pin that public behavior.
it('shows eligibility visitors the full tuition as one PayPal payment, with no public deposit planner', async () => {
  render(BarberEligibilityPage());
  const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
  expect(payInFull).toBeEnabled();
  expect(payInFull).toHaveTextContent('$4,980');
  expect(screen.getByText(/Published tuition: \$4,980/)).toBeInTheDocument();
  expect(screen.queryByRole('spinbutton', { name: 'Down payment calculator' })).not.toBeInTheDocument();
  expect(screen.getByText('Transfer Hours Calculator')).toBeInTheDocument();
  expect(screen.queryByText(/weekly payment is fixed/i)).not.toBeInTheDocument();
});

it('keeps the older planner on the full tuition and accepts coupon input without advertising an expired special', async () => {
  render(<BarberPaymentPlanner />);
  const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
  expect(payInFull).toHaveTextContent('$4,980');
  expect(screen.queryByRole('spinbutton', { name: 'Down payment calculator' })).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /Coupon or promotion code/i })).toBeInTheDocument();
  expect(screen.queryByText(/October enrollment special/i)).not.toBeInTheDocument();
});

it('does not advertise expired public codes while keeping admissions-issued codes available', () => {
  const { container } = render(<BeautyEnrollmentPromotion programSlug="barber-apprenticeship" />);
  expect(container).not.toHaveTextContent(/OCT300|PAYFULL600/);
  expect(screen.getByText(/Enter a code provided by admissions/i)).toBeInTheDocument();
});

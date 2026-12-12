'use client';

import PaymentPlanCalculator from '@/components/programs/PaymentPlanCalculator';
import { BARBER_PRICING } from '@/lib/programs/pricing';

/** Legacy entry point shares standard deposits and server-validated coupons. */
export default function BarberPaymentPlanner() {
  return <PaymentPlanCalculator programSlug="barber-apprenticeship" initialPricing={{ tuitionCents: BARBER_PRICING.fullPrice * 100, programName: 'Barber Apprenticeship' }} />;
}

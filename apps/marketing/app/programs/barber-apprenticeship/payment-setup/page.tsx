import Link from 'next/link';
import PaymentPlanCalculator from '@/components/programs/PaymentPlanCalculator';
import { BARBER_PRICING } from '@/lib/programs/pricing';

export default function PaymentSetupPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-6 text-3xl font-black">Barber Apprenticeship full-payment checkout</h1>
        <PaymentPlanCalculator programSlug="barber-apprenticeship" initialPaymentMode="full" initialPricing={{ tuitionCents: BARBER_PRICING.fullPrice * 100, programName: 'Barber Apprenticeship' }} />
        <Link
          href="/programs/barber-apprenticeship"
          className="mt-6 inline-block font-bold underline"
        >
          Back to Barber Apprenticeship
        </Link>
      </div>
    </main>
  );
}

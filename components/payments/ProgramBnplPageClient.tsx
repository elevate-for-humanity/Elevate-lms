'use client';

import Link from 'next/link';

export interface ProgramBnplPageClientProps {
  programName: string;
  programLabel: string;
  amountCents: number;
  amountDollars: number;
  checkoutEndpoint: string;
  applyHref: string;
  successPath: string;
  paymentPlanHref: string;
  payInFullHref: string;
}

export function ProgramBnplPageClient({
  programName,
  programLabel,
  amountDollars,
  applyHref,
  payInFullHref,
}: ProgramBnplPageClientProps) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 text-center">
      <p className="text-xs font-black uppercase tracking-widest text-brand-red-700">{programLabel}</p>
      <h1 className="mt-2 text-3xl font-black text-slate-950">Pay {programName} in full</h1>
      <p className="mt-4 text-slate-700">
        BNPL, deposits, installments, and invoice checkout are unavailable. Pay the full tuition of
        ${amountDollars.toLocaleString()} through PayPal.
      </p>
      <Link href={payInFullHref} className="mt-6 rounded-xl bg-brand-blue-700 px-6 py-3 font-bold text-white">
        Continue to full payment
      </Link>
      <Link href={applyHref} className="mt-4 text-sm font-semibold text-slate-600 underline">
        Return to application
      </Link>
    </main>
  );
}

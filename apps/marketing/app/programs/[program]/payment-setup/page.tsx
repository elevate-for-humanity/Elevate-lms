'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { paymentSetupTarget } from '@/lib/enrollment/payment-setup-target';

/**
 * Legacy payment-setup URL retained only as a compatibility redirect.
 * Active program enrollment uses Elevate billing with QuickBooks invoice checkout.
 * The query string is preserved so a submitted application's reference (and
 * the applicant's payer identity) reaches the enroll payment step.
 */
export default function BeautyPaymentSetupPage() {
  const params = useParams<{ program: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(paymentSetupTarget(params.program, window.location.search));
  }, [params.program, router]);

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <Loader2 className="mx-auto h-8 w-8 animate-spin" />
        <p className="mt-3 text-sm text-slate-600">Opening secure enrollment…</p>
      </div>
    </div>
  );
}

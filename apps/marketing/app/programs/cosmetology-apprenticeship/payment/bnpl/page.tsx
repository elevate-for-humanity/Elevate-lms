export const dynamic = 'force-dynamic';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { BnplPageClient } from './BnplPageClient';
import { Loader2 } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Full Payment — Cosmetology Apprenticeship',
  description: 'Complete Cosmetology Apprenticeship enrollment with full payment through PayPal.',
  robots: { index: false, follow: false },
};

export default function BnplPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-slate-400" />
        </div>
      }
    >
      <BnplPageClient />
    </Suspense>
  );
}

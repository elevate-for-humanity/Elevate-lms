import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Funding Is Handled For You',
  robots: { index: false, follow: false },
};

/**
 * Retired as a student form (owner directive, Dec 14, 2026). Students are
 * never asked to request a funding review, pick a funding source for
 * confirmation, or submit funding paperwork. Funding arrangements are made
 * between Elevate and the funding agency as a back-office matter, and no
 * funding state is ever written from a student submission here. This page
 * remains only so previously shared links explain that nothing is required
 * from the student.
 */
export default function ConfirmFundingPage() {
  return (
    <main className="min-h-screen bg-white p-6">
      <div className="max-w-2xl mx-auto">
        <Breadcrumbs items={[{ label: 'Onboarding', href: '/onboarding/learner' }, { label: 'Funding' }]} />
        <Link href="/onboarding/learner" className="text-sm text-brand-blue-600 flex items-center gap-1 mt-4 mb-4">
          <ArrowLeft className="w-4 h-4" /> Back to Onboarding
        </Link>

        <h1 className="text-2xl font-bold text-slate-900 mb-2">Nothing is required from you</h1>
        <p className="text-sm text-slate-600 mb-6 leading-relaxed">
          Funding for your training is arranged directly between {PLATFORM_DEFAULTS.orgName} and
          the funding agency. You do not need to submit funding paperwork, request a funding
          review, or confirm a funding source, and your enrollment and course access never wait
          on funding.
        </p>

        <div className="mb-6 bg-brand-green-50 border border-brand-green-200 rounded-xl p-4 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-brand-green-800 flex-none mt-0.5" />
          <p className="text-sm text-brand-green-900 leading-relaxed">
            If our team ever needs anything about your funding, we will contact you directly.
            Questions in the meantime: call {PLATFORM_DEFAULTS.mainPhone}.
          </p>
        </div>

        <Link
          href="/onboarding/learner"
          className="inline-flex px-5 py-2.5 bg-brand-blue-600 text-white rounded-lg text-sm font-bold hover:bg-brand-blue-700"
        >
          Continue to Onboarding
        </Link>
      </div>
    </main>
  );
}

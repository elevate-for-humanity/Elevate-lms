import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Image from 'next/image';
import Link from 'next/link';
import {
  INVICTA_USER_AGREEMENT_SECTIONS,
  INVICTA_USER_AGREEMENT_VERSION,
} from '@/lib/invicta/user-agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

export const metadata: Metadata = {
  title: 'Invicta User Agreement',
  // Legal documents stay reachable from the signup and purchase flows
  // but must never headline a brand search — out of the index.
  robots: { index: false, follow: true },
  description:
    'The user agreement for Invicta, the autonomous coding studio by Elevate for Humanity: subscriptions, recurring billing, credits, the free trial, and the fault-based refund policy.',
};

export default function InvictaUserAgreementPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[{ label: 'Legal', href: '/legal' }, { label: 'Invicta User Agreement' }]}
        />
      </div>
      <div className="max-w-4xl mx-auto px-4">
        <div className="bg-white rounded-xl shadow-sm p-8 md:p-12">
          <div className="mb-5 flex items-center gap-4">
            <span className="inline-flex rounded-xl bg-black p-1.5">
              <Image
                src="/images/invicta/phoenix-mark.png"
                alt="Invicta — the golden phoenix"
                width={793}
                height={892}
                className="h-12 w-auto"
              />
            </span>
            <div className="inline-block px-3 py-1 bg-black text-amber-400 text-sm font-bold uppercase tracking-widest rounded-full">
              Invicta
            </div>
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">Invicta User Agreement</h1>
          <p className="text-slate-500 mb-8">
            Version {INVICTA_USER_AGREEMENT_VERSION} | Elevate for Humanity
          </p>
          <p className="text-slate-700 mb-8">
            This is the agreement you accept before an Invicta purchase, subscription, or free
            trial starts. Your acceptance is recorded with this version. The{' '}
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline">
              Invicta Refund Policy
            </Link>{' '}
            is part of this agreement.
          </p>
          {INVICTA_USER_AGREEMENT_SECTIONS.map((section) => (
            <section key={section.heading} className="mb-8">
              <h2 className="text-xl font-bold text-slate-900 mb-3">{section.heading}</h2>
              {section.body.map((paragraph, index) => (
                <p key={index} className="text-slate-700 mb-4">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

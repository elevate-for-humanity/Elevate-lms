import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import {
  INVICTA_USER_AGREEMENT_SECTIONS,
  INVICTA_USER_AGREEMENT_VERSION,
} from '@/lib/invicta/user-agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

export const metadata: Metadata = {
  title: 'Invicta User Agreement',
  description:
    'The user agreement for Invicta, the autonomous coding studio by Elevate for Humanity: subscriptions, recurring billing, credits, the free trial, and the non-refundable policy.',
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
          <div className="inline-block px-3 py-1 bg-brand-blue-100 text-brand-blue-700 text-sm font-medium rounded-full mb-4">
            Invicta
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

import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Image from 'next/image';
import Link from 'next/link';
import {
  INVICTA_ADDENDUM_SECTIONS,
  INVICTA_ADDENDUM_VERSION,
} from '@/lib/invicta/addendum';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';

export const metadata: Metadata = {
  title: 'Invicta User Agreement Addendum — Grades, Credit Ceilings, and Automatic Upgrades',
  // Legal documents stay reachable from the signup and purchase flows
  // but must never headline a brand search — out of the index.
  robots: { index: false, follow: true },
  description:
    'The addendum to the Invicta User Agreement: the three grades of site (Basic, Premium, Enterprise Grade), credit ceilings and automatic upgrades, business use requiring Enterprise Grade, and the lost-work disclaimer.',
};

export default function InvictaTermsAddendumPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[{ label: 'Legal', href: '/legal' }, { label: 'Invicta User Agreement Addendum' }]}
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
          <h1 className="text-3xl font-bold text-slate-900 mb-2">
            Invicta User Agreement Addendum
          </h1>
          <p className="text-slate-500 mb-8">
            Version {INVICTA_ADDENDUM_VERSION} | Elevate for Humanity
          </p>
          <p className="text-slate-700 mb-8">
            This addendum is part of the{' '}
            <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline">
              Invicta User Agreement
            </Link>{' '}
            and is accepted the same way — before an Invicta purchase, subscription, or free
            trial starts — with your acceptance recorded with this version. It defines the
            three grades of site, each grade&apos;s credit ceiling and the automatic upgrade
            that follows when a ceiling is crossed, the rule that business use requires
            Enterprise Grade, and the lost-work disclaimer for sites below Enterprise Grade.
          </p>
          {INVICTA_ADDENDUM_SECTIONS.map((section) => (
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
